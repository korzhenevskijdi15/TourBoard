"use strict";

// HTML-страницы сайта, кабинета, CRM и клиентской подборки.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const { NOT_HANDLED } = require("./not-handled");
const { collectionPreviewMeta } = require("../services/collection-preview");
const { exampleSeoForRequest } = require("../services/example-seo");
const { existingPublicExamples } = require("../public-examples");

function createPagesRoutes(context) {
  return async function handlePagesRoute(req, res, u, db) {
    const readPage = req.method === "GET" || req.method === "HEAD";
    const { PUBLIC_URL, collectionOwnerAllowed, currentUser, findAnalyticsShare, pgStore, send, sendPage } = context;
    const loadPublicTariffs = async () => {
      const result = await pgStore.pool.query(
        "SELECT id,name,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types FROM tariffs WHERE status='active' AND publish_on_site=TRUE ORDER BY user_limit,monthly_price,name"
      );
      return result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        monthlyPrice: Number(row.monthly_price) || 0,
        periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
        userLimit: row.user_limit,
        availableTemplates: row.available_templates || [],
        analyticsLevel: row.analytics_level,
        crmEnabled: row.crm_enabled === true,
        telegramEnabled: row.telegram_enabled === true,
        maxEnabled: row.max_enabled === true,
        messengerSignalTypes: row.messenger_signal_types
      }));
    };
    if (readPage && u.pathname === "/crm") {
      const user = currentUser(req);
      if (!user) return sendPage(res, "login.html");
      if (!["admin", "manager"].includes(user.role))
        return send(res, 403, { error: "CRM доступна Администратору и Менеджеру" });
      return sendPage(res, "crm.html");
    }
    if (readPage && (u.pathname === "/cabinet" || u.pathname === "/edit" || u.pathname.startsWith("/edit/"))) {
      const hasAdmin = Object.values(db.users || {}).some((x) => x.role === "admin"),
        user = currentUser(req);
      const editRoute = u.pathname.match(/^\/edit\/([^/]+)\/?$/);
      if (user && editRoute) {
        const item = db.collections?.[decodeURIComponent(editRoute[1])];
        if (!item) return send(res, 404, { error: "Подборка не найдена" });
        if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      }
      return sendPage(res, user ? "cabinet.html" : hasAdmin ? "login.html" : "setup.html");
    }
    if (readPage && u.pathname === "/") {
      try {
        return sendPage(res, "site.html", "/", { tariffs: await loadPublicTariffs() });
      } catch (error) {
        console.error("Home page tariff render error:", error.message);
        return sendPage(res, "site.html", "/", { tariffs: [] });
      }
    }
    if (readPage && u.pathname === "/privacy") return sendPage(res, "privacy.html", "/privacy");
    if (readPage && u.pathname === "/payment-terms") return sendPage(res, "payment-terms.html", "/payment-terms");
    if (readPage && u.pathname === "/tariffs") {
      try {
        return sendPage(res, "site.html", u.pathname, { tariffs: await loadPublicTariffs() });
      } catch (error) {
        console.error("Public tariff page render error:", error.message);
        return sendPage(res, "site.html", u.pathname, { tariffs: [] });
      }
    }
    if (
      readPage &&
      ["/features", "/extension", "/start", "/examples", "/faq", "/offer", "/crm-dlya-turagentstva"].includes(
        u.pathname
      )
    )
      return sendPage(
        res,
        "site.html",
        u.pathname,
        u.pathname === "/examples" ? { examples: existingPublicExamples(db.collections) } : {}
      );
    if (readPage && u.pathname === "/tariff-request") return sendPage(res, "tariff-request.html");
    if (readPage && u.pathname === "/trial-request") return sendPage(res, "trial-request.html");
    if (readPage && u.pathname === "/trial-reminders/stop") return sendPage(res, "trial-reminders-stop.html");
    if (readPage && u.pathname === "/payment-result") return sendPage(res, "payment-result.html");
    if (readPage && u.pathname === "/login") return sendPage(res, "login.html");
    if (readPage && u.pathname === "/password-recovery") return sendPage(res, "password-recovery.html");
    if (readPage && u.pathname === "/create-password") return sendPage(res, "create-password.html");
    if (readPage && u.pathname === "/setup")
      return sendPage(
        res,
        Object.values(db.users || {}).some((x) => x.role === "creator") ? "login.html" : "setup.html"
      );
    if (readPage && /^\/analytics\/[^/]+$/.test(u.pathname)) {
      const user = currentUser(req);
      if (!user) return sendPage(res, "login.html");
      const collectionId = decodeURIComponent(u.pathname.split("/").pop()),
        item = db.collections?.[collectionId];
      if (!item) return sendPage(res, "cabinet.html");
      if (!collectionOwnerAllowed(user, item, db)) {
        res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
        return res.end("Нет доступа к статистике этой подборки");
      }
      return sendPage(res, "analytics.html");
    }
    if (readPage && u.pathname === "/booking") return sendPage(res, "booking.html");
    if (readPage && u.pathname === "/social-templates") {
      const collectionId = u.searchParams.get("collectionId");
      if (collectionId) {
        const user = currentUser(req);
        if (!user) return sendPage(res, "login.html");
        const item = db.collections?.[collectionId];
        if (!item) return send(res, 404, { error: "Подборка не найдена" });
        if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      }
      return sendPage(res, "social-templates.html");
    }
    if (readPage && u.pathname.startsWith("/c/")) {
      const match = u.pathname.match(/^\/c\/([^/]+)\/?$/);
      // Collection IDs are generated as URL-safe identifiers. Decode only
      // well-formed paths; missing/malformed URLs keep the client error screen with HTTP 404.
      let collectionId = "";
      try {
        if (match) collectionId = decodeURIComponent(match[1]);
      } catch {}
      const collection = Object.hasOwn(db.collections || {}, collectionId) ? db.collections[collectionId] : null;
      // The editor's live preview, deleted/missing IDs and malformed routes do
      // not expose a link card. The editor preview stays 200; missing collections return 404.
      if (collectionId === "preview" && u.searchParams.get("preview") === "1")
        return sendPage(res, "client.html", u.pathname);
      if (!collection) return sendPage(res, "client.html", u.pathname, { status: 404 });
      if (u.searchParams.get("preview") === "1") return sendPage(res, "client.html", u.pathname);
      const token = u.searchParams.get("tb");
      const share = token ? findAnalyticsShare(db, token) : null;
      const collectionPreview = collectionPreviewMeta({
        collection,
        collectionId,
        publicUrl: PUBLIC_URL,
        shareToken: share?.collectionId === collectionId ? token : null,
        clientName: db.clients?.[collection.clientId]?.name
      });
      return sendPage(res, "client.html", u.pathname, {
        collectionPreview,
        exampleSeo: exampleSeoForRequest(u, collectionId, collection)
      });
    }
    return NOT_HANDLED;
  };
}

module.exports = { createPagesRoutes };
