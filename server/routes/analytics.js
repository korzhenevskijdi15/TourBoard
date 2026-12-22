"use strict";

// Аналитика подборок: пиксель открытия письма, короткие ссылки /s/, статистика и события просмотра.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const { NOT_HANDLED } = require("./not-handled");
const { clientIp, createRateLimiter } = require("../services/rate-limit");
const { orgIdFor } = require("../services/organizations");

const viewsByIpAndCollection = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });
function isInternalViewer(user, collection, db, collectionOrganizationId) {
  if (!user) return false;
  if (user.role === "creator") return true;
  if (!["admin", "manager"].includes(user.role)) return false;
  const organizationId = orgIdFor(user.role === "admin" ? user : db.users?.[user.adminId] || user);
  return organizationId === collectionOrganizationId(db, collection);
}

// События статистики приходят без входа. Каждое событие сохраняет базу целиком, поэтому с одного IP
// по одной ссылке учитывается не больше 30 событий за 10 минут: остальные пропускаются молча,
// клиент этого не замечает, а накрутка и нагрузка на сервер ограничены.
const analyticsEventsByIpAndShare = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });
function analyticsEventCounted(req, share) {
  return analyticsEventsByIpAndShare.take(clientIp(req) + "|" + share.id);
}

function createAnalyticsRoutes(context) {
  return async function handleAnalyticsRoute(req, res, u, db) {
    const {
      PUBLIC_URL,
      body,
      collectionOrganizationId,
      collectionOwnerAllowed,
      currentUser,
      findAnalyticsShare,
      organizationTariff,
      recordAnalyticsEvent,
      requireUser,
      send,
      waitForDatabaseWrite,
      write
    } = context;
    if (req.method === "GET" && u.pathname.startsWith("/t/p/")) {
      const token = decodeURIComponent(u.pathname.slice(5).replace(".gif", "")),
        share = findAnalyticsShare(db, token);
      if (!share) {
        res.writeHead(404, { "Cache-Control": "no-store" });
        return res.end();
      }
      if (analyticsEventCounted(req, share)) {
        recordAnalyticsEvent(db, share, "email_open");
        write(db);
        if (!(await waitForDatabaseWrite(res))) return;
      }
      const gif = Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64");
      res.writeHead(200, {
        "Content-Type": "image/gif",
        "Content-Length": gif.length,
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache"
      });
      return res.end(gif);
    }
    if (req.method === "GET" && u.pathname.startsWith("/s/")) {
      const token = decodeURIComponent(u.pathname.slice(3)),
        share = findAnalyticsShare(db, token);
      if (!share || !db.collections?.[share.collectionId]) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("Ссылка не найдена или устарела");
      }
      const counted = analyticsEventCounted(req, share);
      if (counted) recordAnalyticsEvent(db, share, "share_click", { viewerUserId: currentUser(req)?.id || null });
      const booking = u.searchParams.get("booking") === "1",
        offerIndex = Number(u.searchParams.get("offerIndex"));
      if (booking && Number.isInteger(offerIndex) && offerIndex >= 0) {
        const collection = db.collections[share.collectionId];
        if (!collection.offers || offerIndex >= collection.offers.length) {
          if (counted) {
            write(db);
            if (!(await waitForDatabaseWrite(res))) return;
          }
          res.writeHead(302, {
            Location: PUBLIC_URL + "/c/" + encodeURIComponent(share.collectionId) + "?tb=" + encodeURIComponent(token),
            "Cache-Control": "no-store"
          });
          return res.end();
        }
        if (counted) {
          recordAnalyticsEvent(db, share, "booking_click", { offerIndex });
          write(db);
          if (!(await waitForDatabaseWrite(res))) return;
        }
        res.writeHead(302, {
          Location:
            PUBLIC_URL +
            "/booking?collectionId=" +
            encodeURIComponent(share.collectionId) +
            "&offerIndex=" +
            offerIndex +
            "&tb=" +
            encodeURIComponent(token),
          "Cache-Control": "no-store",
          "Referrer-Policy": "strict-origin-when-cross-origin"
        });
        return res.end();
      }
      if (counted) {
        write(db);
        if (!(await waitForDatabaseWrite(res))) return;
      }
      res.writeHead(302, {
        Location: PUBLIC_URL + "/c/" + encodeURIComponent(share.collectionId) + "?tb=" + encodeURIComponent(token),
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin"
      });
      return res.end();
    }
    if (req.method === "GET" && /^\/api\/analytics\/collection\/[^/]+$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      const collectionId = decodeURIComponent(u.pathname.split("/").pop()),
        collection = db.collections?.[collectionId];
      if (!collection) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, collection, db))
        return send(res, 403, { error: "Нет доступа к статистике этой подборки" });
      const shares = Object.values(db.analyticsShares || {}).filter((x) => x.collectionId === collectionId),
        shareIds = new Set(shares.map((x) => x.id));
      const events = (db.analyticsEvents || []).filter(
        (x) =>
          x.collectionId === collectionId &&
          (shareIds.has(x.shareId) || (x.type === "page_view" && !x.shareId && x.source === "direct"))
      );
      const count = (type) => events.filter((x) => x.type === type).length;
      const viewedShares = new Set(
        events.filter((x) => x.type === "page_view" && shareIds.has(x.shareId)).map((x) => x.shareId)
      );
      const sourceNames = {
        telegram: "Telegram",
        whatsapp: "WhatsApp",
        max: "MAX",
        vk: "VK",
        email: "Email",
        direct: "Прямая ссылка"
      };
      const sources = Object.entries(sourceNames)
        .map(([key, label]) => ({
          source: key,
          label,
          links: shares.filter((x) => x.source === key).length,
          clicks: events.filter((x) => x.type === "share_click" && x.source === key).length,
          views: events.filter((x) => x.type === "page_view" && x.source === key).length,
          emailSent: events.filter((x) => x.type === "email_sent" && x.source === key).length
        }))
        .filter((x) => x.links || x.clicks || x.views || x.emailSent);
      const offerClicks = {};
      for (const event of events.filter((x) => x.type === "booking_click")) {
        const key = Number.isInteger(event.offerIndex) ? String(event.offerIndex) : "unknown";
        offerClicks[key] = (offerClicks[key] || 0) + 1;
      }
      const offers = Object.entries(offerClicks)
        .map(([key, clicks]) => ({
          offerIndex: key === "unknown" ? null : Number(key),
          title:
            key === "unknown"
              ? "Предложение (номер не записан)"
              : String(
                  collection.offers?.[Number(key)]?.hotel ||
                    collection.offers?.[Number(key)]?.name ||
                    "Предложение " + (Number(key) + 1)
                ),
          clicks
        }))
        .sort((a, b) => b.clicks - a.clicks);
      const days = {};
      for (const event of events) {
        if (!["page_view", "share_click", "booking_click"].includes(event.type)) continue;
        const day = String(event.createdAt || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
        days[day] = days[day] || { date: day, views: 0, shareClicks: 0, bookingClicks: 0 };
        if (event.type === "page_view") days[day].views++;
        if (event.type === "share_click") days[day].shareClicks++;
        if (event.type === "booking_click") days[day].bookingClicks++;
      }
      const daily = Object.values(days)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-30);
      const organizationAdminId = collectionOrganizationId(db, collection),
        tariff = organizationAdminId ? organizationTariff(db, organizationAdminId) : null,
        analyticsLevel = tariff?.analyticsLevel || "advanced",
        basicAnalytics = analyticsLevel === "basic";
      return send(res, 200, {
        analyticsLevel,
        collection: {
          id: collection.id,
          title: collection.title,
          createdAt: collection.createdAt,
          updatedAt: collection.updatedAt,
          offerCount: (collection.offers || []).length
        },
        summary: {
          links: basicAnalytics ? undefined : shares.length,
          emailSent: count("email_sent"),
          shareClicks: count("share_click"),
          views: count("page_view"),
          uniqueShareViews: viewedShares.size,
          emailOpens: count("email_open"),
          bookingClicks: basicAnalytics ? undefined : count("booking_click"),
          contactClicks: count("contact_click"),
          objectClicks: basicAnalytics ? undefined : count("object_link_click"),
          outboundClicks: basicAnalytics ? undefined : count("outbound_click")
        },
        sources: basicAnalytics ? [] : sources,
        offers: basicAnalytics ? [] : offers,
        daily: basicAnalytics
          ? daily.map(({ date, views, shareClicks }) => ({ date, views, shareClicks, bookingClicks: 0 }))
          : daily,
        generatedAt: new Date().toISOString()
      });
    }
    if (req.method === "POST" && u.pathname === "/api/analytics/view") {
      try {
        const input = await body(req),
          token = String(input.token || ""),
          share = findAnalyticsShare(db, token),
          collectionId = String(input.collectionId || "");
        const collection = db.collections?.[collectionId];
        if (!collection || (token && (!share || share.collectionId !== collectionId)))
          return send(res, 404, { error: "Подборка или отслеживаемая ссылка не найдена" });
        const viewer = currentUser(req);
        if (isInternalViewer(viewer, collection, db, collectionOrganizationId))
          return send(res, 200, { ok: true, counted: false });
        if (/bot|crawler|spider|preview|facebookexternalhit|slackbot/i.test(req.headers["user-agent"] || ""))
          return send(res, 200, { ok: true, counted: false });
        if (!viewsByIpAndCollection.take(clientIp(req) + "|" + collectionId))
          return send(res, 200, { ok: true, counted: false });
        // Прямой просмотр не создаёт фиктивную отправку и не привязывается к сделке CRM.
        const target = share || {
          id: null,
          collectionId,
          clientId: collection.clientId || null,
          managerId: collection.managerId || null,
          organizationId: collectionOrganizationId(db, collection),
          source: "direct"
        };
        recordAnalyticsEvent(db, target, "page_view", { viewerUserId: viewer?.id || null });
        write(db);
        if (!(await waitForDatabaseWrite(res))) return;
        return send(res, 200, { ok: true, counted: true });
      } catch (e) {
        return send(res, 400, { error: "Не удалось записать событие" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/analytics/action") {
      try {
        const input = await body(req),
          token = String(input.token || ""),
          share = findAnalyticsShare(db, token),
          collectionId = String(input.collectionId || ""),
          action = String(input.action || "");
        if (!share || share.collectionId !== collectionId || !db.collections?.[collectionId])
          return send(res, 404, { error: "Отслеживаемая ссылка не найдена" });
        if (!["booking_click", "contact_click", "object_link_click", "outbound_click"].includes(action))
          return send(res, 400, { error: "Неизвестное событие" });
        if (!analyticsEventCounted(req, share)) return send(res, 200, { ok: true });
        recordAnalyticsEvent(db, share, action, { viewerUserId: currentUser(req)?.id || null });
        write(db);
        return send(res, 200, { ok: true });
      } catch (e) {
        return send(res, 400, { error: "Не удалось записать событие" });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createAnalyticsRoutes };
