"use strict";

const {
  organizationIdForMember,
  isOrganizationEmployee,
  isPrimaryAdmin
} = require("../services/organization-membership");

// Подборки: список, создание, редактирование, архив, ссылки, отправка по Email, заявка на бронирование.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { crmAccessState } = require("../crm/access");
const { recordCollectionSent } = require("../crm/collection-sent");
const { collectionMailbox } = require("../mail");
const { collectionDelivery } = require("../services/organization-mail");
const { bookingEmailPrice } = require("../services/booking-price");

const { NOT_HANDLED } = require("./not-handled");
const { clientIp, createRateLimiter } = require("../services/rate-limit");

// Заявка «Забронировать» открыта без входа и отправляет письмо организации, поэтому частота ограничена:
// с одного IP и по одной подборке.
const HOUR = 60 * 60 * 1000;
const bookingRequestsByIp = createRateLimiter({ windowMs: HOUR, max: 10 });
const bookingRequestsByCollection = createRateLimiter({ windowMs: HOUR, max: 30 });
// Письма с подборками уходят с почты сервиса на любой адрес, поэтому их число в сутки ограничено
// на организацию: на пробном периоде меньше, чтобы сервис нельзя было использовать для рассылок.
const DAY = 24 * HOUR;
const EMAILS_PER_DAY = { trial: 30, default: 300 };
const MAX_EMAIL_IMAGES = 40;
const collectionEmailsByOrganization = {
  trial: createRateLimiter({ windowMs: DAY, max: EMAILS_PER_DAY.trial }),
  default: createRateLimiter({ windowMs: DAY, max: EMAILS_PER_DAY.default })
};
const { emailLayout, paragraph, sectionLabel, infoRows } = require("../email-layout");

const SERVER_DIR = path.join(__dirname, "..");
const PREVIEW_ORGANIZATION_KEYS = [
  "companyName",
  "logo",
  "address",
  "website",
  "phone",
  "email",
  "telegram",
  "whatsapp",
  "max",
  "vk",
  "welcomeText"
];
const PREVIEW_PERSONAL_KEYS = [
  "name",
  "phone",
  "email",
  "telegram",
  "whatsapp",
  "max",
  "vk",
  "managerPhoto",
  "welcomeText"
];

function createCollectionsRoutes(context) {
  return async function handleCollectionsRoute(req, res, u, db) {
    const {
      PUBLIC_URL,
      analyticsTokenHash,
      body,
      collectionListStats,
      collectionOrganizationId,
      collectionOwnerAllowed,
      compactEmailHtmlStyles,
      currentUser,
      defaultOrganization,
      findAnalyticsShare,
      linkSavedCollectionToCrm,
      mailFrom,
      orgIdFor,
      orgSettingsFor,
      organizationTariff,
      organizationTemplates,
      pgStore,
      publicSettings,
      read,
      recordAnalyticsEvent,
      requireUser,
      resetMailTransport,
      safeCollectionList,
      send,
      validateCollectionClient,
      write
    } = context;
    // Настройки клиентской страницы текущего пользователя — для превью «Так увидит клиент» в кабинете.
    if (req.method === "GET" && u.pathname === "/api/preview/settings") {
      const user = requireUser(req, res);
      if (!user) return;
      if (!["admin", "manager"].includes(user.role)) return send(res, 403, { error: "Нет доступа" });
      const adminId = organizationIdForMember(user),
        admin = db.users?.[adminId],
        organization = admin ? orgSettingsFor(db, admin) : {},
        pick = (source, keys) => Object.fromEntries(keys.map((k) => [k, source?.[k] ?? ""]));
      // Для превью в настройках: из чего складываются настройки страницы, чтобы кабинет мог подставить
      // несохранённые значения из формы по тем же правилам.
      return send(res, 200, {
        ...publicSettings(db, { ownerId: user.id, adminId }),
        previewParts: {
          role: user.role,
          organization: {
            ...pick(organization, PREVIEW_ORGANIZATION_KEYS),
            allowManagerSocials: !!organization.allowManagerSocials,
            allowManagerWelcomeText: !!organization.allowManagerWelcomeText
          },
          personal: pick(db.users?.[user.id]?.settings, PREVIEW_PERSONAL_KEYS)
        }
      });
    }
    if (req.method === "GET" && u.pathname === "/api/public/settings") {
      const id = u.searchParams.get("collectionId"),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      return send(res, 200, publicSettings(db, item));
    }
    if (req.method === "POST" && /^\/api\/collections\/[^/]+\/shares$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const collectionId = decodeURIComponent(u.pathname.split("/")[3]),
          item = db.collections?.[collectionId];
        if (!item) return send(res, 404, { error: "Подборка не найдена" });
        if (!collectionOwnerAllowed(user, item, db))
          return send(res, 403, { error: "Нет прав на создание ссылки для этой подборки" });
        const client = db.clients?.[item.clientId];
        if (!client || client.adminId !== (item.adminId || user.adminId || user.id))
          return send(res, 400, { error: "У подборки должен быть привязанный клиент" });
        const input = await body(req),
          source = String(input.source || "");
        if (!["telegram", "whatsapp", "max", "vk", "email"].includes(source))
          return send(res, 400, { error: "Неизвестный канал отправки" });
        const token = crypto.randomBytes(24).toString("hex"),
          owner = db.users?.[item.ownerId],
          shareId = "share_" + crypto.randomBytes(12).toString("hex");
        const share = {
          id: shareId,
          tokenHash: analyticsTokenHash(token),
          collectionId,
          clientId: item.clientId,
          managerId: isOrganizationEmployee(owner) ? owner.id : item.managerId || null,
          ownerId: item.ownerId,
          actorUserId: user.id,
          adminId: item.adminId,
          organizationId: collectionOrganizationId(db, item),
          source,
          createdAt: new Date().toISOString()
        };
        db.analyticsShares = db.analyticsShares || {};
        db.analyticsShares[shareId] = share;
        recordAnalyticsEvent(db, share, "share_created");
        write(db);
        if (share.clientId && share.organizationId) {
          try {
            await context.pendingDbWrite;
            const shareAdmin = Object.values(db.users || {}).find(
              (x) => isPrimaryAdmin(x) && orgIdFor(x) === share.organizationId
            );
            const crmAccess = shareAdmin ? crmAccessState(read(), shareAdmin, { hasCrmData: true }) : null;
            if (crmAccess?.allowed && crmAccess.canWrite) {
              await recordCollectionSent(pgStore.pool, {
                organizationId: share.organizationId,
                clientId: share.clientId,
                shareId,
                collectionId,
                title: item.title,
                actorId: user.id,
                channel: source,
                managerId: isOrganizationEmployee(owner) ? owner.id : null
              });
            }
          } catch (crmError) {
            console.error("CRM collection link event error:", crmError.message);
          }
        }
        return send(res, 201, {
          id: shareId,
          source,
          trackingUrl: `${PUBLIC_URL}/s/${token}`,
          createdAt: share.createdAt
        });
      } catch (e) {
        return send(res, 400, { error: e.message || "Не удалось создать отслеживаемую ссылку" });
      }
    }
    if (req.method === "POST" && /^\/api\/collections\/[^/]+\/email$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const id = decodeURIComponent(u.pathname.split("/")[3]),
          item = db.collections?.[id];
        if (!item) return send(res, 404, { error: "Подборка не найдена" });
        if (!collectionOwnerAllowed(user, item, db))
          return send(res, 403, { error: "Нет прав на отправку этой подборки" });
        const input = await body(req),
          to = String(input.to || "").trim(),
          subject = String(input.subject || "")
            .trim()
            .slice(0, 200);
        let html = String(input.html || "");
        if (!collectionMailbox(to)) return send(res, 400, { error: "Укажите корректный Email получателя" });
        if (!subject) return send(res, 400, { error: "Укажите тему письма" });
        if (!html || html.length > 8000000)
          return send(res, 400, { error: "Письмо пустое или слишком большое (максимум 8 МБ)" });
        const quotaOrganizationId = organizationIdForMember(user) || user.id,
          quotaKind = db.organizations?.[quotaOrganizationId]?.accessType === "trial" ? "trial" : "default",
          emailQuota = collectionEmailsByOrganization[quotaKind],
          quotaWait = emailQuota.retryAfter(quotaOrganizationId);
        if (quotaWait)
          return send(
            res,
            429,
            {
              error:
                "Достигнут суточный лимит писем с подборками (" +
                EMAILS_PER_DAY[quotaKind] +
                "). Отправьте подборку ссылкой в мессенджер или попробуйте позже.",
              code: "EMAIL_DAILY_LIMIT"
            },
            { "Retry-After": String(quotaWait) }
          );
        const inlineImages = html.match(/\bsrc\s*=\s*["']\s*data:image\//gi) || [];
        if (inlineImages.length > MAX_EMAIL_IMAGES)
          return send(res, 400, { error: "В письме слишком много картинок (максимум " + MAX_EMAIL_IMAGES + ")" });
        // Compact the editor-generated computed CSS before transport.
        html = compactEmailHtmlStyles(html);
        html = html.replace(/>\s+</g, "><").replace(/<!--[\s\S]*?-->/g, "");
        // Host inline editor images as public HTTPS files instead of attaching
        // base64/MIME parts. This keeps the .eml small; recipients load images
        // from the application's HTTPS domain.
        const emailImageDir = path.join(SERVER_DIR, "public", "email-images");
        fs.mkdirSync(emailImageDir, { recursive: true });
        let imageIndex = 0;
        html = html.replace(
          /\bsrc\s*=\s*(["'])\s*data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\r\n]+)\s*\1/gi,
          (match, quote, type, data) => {
            const bytes = Buffer.from(data.replace(/\\s+/g, ""), "base64");
            if (!bytes.length || bytes.length > 5 * 1024 * 1024) return 'src="#"';
            const ext = type === "jpeg" ? "jpg" : type;
            const filename = `email-${Date.now()}-${crypto.randomBytes(12).toString("hex")}-${++imageIndex}.${ext}`;
            fs.writeFileSync(path.join(emailImageDir, filename), bytes, { flag: "wx" });
            return `src="${PUBLIC_URL}/email-images/${filename}"`;
          }
        );
        // Aggregator photos remain HTTPS URLs in the HTML, not email attachments.
        html = html
          .replace(
            /<\s*(script|iframe|object|embed|form|input|button|textarea|video|audio)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
            ""
          )
          .replace(/<\s*(script|iframe|object|embed|form|input|button|textarea|video|audio)[^>]*\/?\s*>/gi, "");
        html = html
          .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
          .replace(/(href|src)\s*=\s*(["'])\s*(javascript:|vbscript:)[\s\S]*?\2/gi, '$1="#"');
        const client = db.clients?.[item.clientId];
        if (!client) return send(res, 400, { error: "У подборки должен быть привязанный клиент" });
        const adminId = organizationIdForMember(user),
          admin = db.users?.[adminId],
          settings = admin ? orgSettingsFor(db, admin) : { ...defaultOrganization, ...(db.organization || {}) };
        const { transport, from, replyTo, connectedEmail } = await collectionDelivery(
          pgStore.pool,
          adminId,
          settings,
          mailFrom("offers"),
          () => resetMailTransport("offers")
        );
        const organizationEmail = collectionMailbox(settings.email) || "",
          sameEmail = (a, b) =>
            String(a || "")
              .trim()
              .toLowerCase() ===
            String(b || "")
              .trim()
              .toLowerCase();
        const organizationRecipient =
            (!!organizationEmail && sameEmail(to, organizationEmail)) ||
            (!!connectedEmail && sameEmail(to, connectedEmail)),
          sendOrganizationCopy = !!settings.emailCollectionBcc && !!organizationEmail && !organizationRecipient;
        const organizationCopyHtml = html;
        const token = organizationRecipient ? null : crypto.randomBytes(24).toString("hex"),
          trackingUrl = token ? PUBLIC_URL + "/s/" + token : null,
          owner = db.users?.[item.ownerId],
          shareId = token ? "share_" + crypto.randomBytes(12).toString("hex") : null;
        const pendingShare = token
          ? {
              id: shareId,
              tokenHash: analyticsTokenHash(token),
              collectionId: id,
              clientId: item.clientId,
              managerId: isOrganizationEmployee(owner) ? owner.id : item.managerId || null,
              ownerId: item.ownerId,
              actorUserId: user.id,
              adminId: item.adminId,
              organizationId: collectionOrganizationId(db, item),
              source: "email",
              createdAt: new Date().toISOString()
            }
          : null;
        if (token) {
          let bookingButtonIndex = 0;
          html = html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (match, attrs, inner) => {
            const label = inner
              .replace(/<[^>]*>/g, " ")
              .replace(/&nbsp;/gi, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (!/забронировать/i.test(label)) return match;
            const hrefMatch = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i),
              originalHref = hrefMatch ? hrefMatch[2] : "";
            const indexMatch = originalHref.match(/[?&]offerIndex=(\d+)/i),
              offerIndex = indexMatch ? Number(indexMatch[1]) : bookingButtonIndex;
            bookingButtonIndex = Math.max(bookingButtonIndex + 1, offerIndex + 1);
            const tracked = trackingUrl + "?booking=1&offerIndex=" + encodeURIComponent(offerIndex);
            if (hrefMatch) return "<a" + attrs.replace(hrefMatch[0], 'href="' + tracked + '"') + ">" + inner + "</a>";
            return '<a href="' + tracked + '"' + attrs + ">" + inner + "</a>";
          });
          html +=
            '<img src="' +
            PUBLIC_URL +
            "/t/p/" +
            token +
            '.gif" width="1" height="1" alt="" style="display:none!important;width:1px;height:1px;border:0">';
        }
        const plainFromHtml = (source) =>
          (/\bclass\s*=\s*["'][^"']*\b(?:tb-table-email|tb-modern-email|tb-editorial-email|tb-atlas-email|tb-route-email)\b[^"']*["']/i.test(
            source
          )
            ? source.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "").replace(/<wbr\b[^>]*>/gi, "")
            : source
          )
            .replace(/<\/\s*(p|div|tr|h[1-6])\s*>/gi, "\n")
            .replace(/<br\s*\/?\s*>/gi, "\n")
            .replace(/<[^>]+>/g, " ")
            .replace(/&nbsp;/g, " ")
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/\s{2,}/g, " ")
            .trim();
        const text = plainFromHtml(html);
        // Own-mail failures still consume an attempt, preventing repeated authentication or SMTP abuse.
        if (connectedEmail) {
          if (!emailQuota.take(quotaOrganizationId))
            return send(res, 429, { error: "Достигнут суточный лимит писем с подборками.", code: "EMAIL_DAILY_LIMIT" });
        }
        const info = await transport.sendMail({ from, to, subject, html, text, replyTo });
        if (!connectedEmail) emailQuota.hit(quotaOrganizationId);
        if (pendingShare) {
          db.analyticsShares = db.analyticsShares || {};
          db.analyticsShares[shareId] = pendingShare;
          recordAnalyticsEvent(db, pendingShare, "share_created");
          recordAnalyticsEvent(db, pendingShare, "email_sent");
          write(db);
          if (pendingShare.clientId && pendingShare.organizationId) {
            try {
              await context.pendingDbWrite;
              const crmData = await pgStore.pool.query(
                "SELECT EXISTS(SELECT 1 FROM crm_deals WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_tasks WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_client_profiles WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_payment_plans WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_payments WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_deal_collections WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_events WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_inbox WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_drafts WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_settings WHERE organization_id=$1) AS present",
                [pendingShare.organizationId]
              );
              const crmAccess = crmAccessState(read(), admin, { hasCrmData: crmData.rows[0]?.present === true });
              if (crmAccess.allowed && crmAccess.canWrite) {
                await recordCollectionSent(pgStore.pool, {
                  organizationId: pendingShare.organizationId,
                  clientId: pendingShare.clientId,
                  shareId,
                  collectionId: id,
                  title: item.title,
                  actorId: user.id,
                  recipient: to,
                  channel: "email",
                  managerId: isOrganizationEmployee(db.users?.[item.ownerId]) ? item.ownerId : null
                });
              }
            } catch (crmError) {
              console.error("CRM collection sent event error:", crmError.message);
            }
          }
        }
        let organizationCopySent = true;
        if (sendOrganizationCopy) {
          try {
            await transport.sendMail({
              from,
              to: organizationEmail,
              subject,
              html: organizationCopyHtml,
              text: plainFromHtml(organizationCopyHtml),
              replyTo
            });
          } catch (copyError) {
            organizationCopySent = false;
            console.error("Organization copy email error:", copyError.code || "", copyError.message);
          }
        }
        return send(res, 200, {
          ok: true,
          messageId: info.messageId,
          accepted: info.accepted,
          analyticsSkipped: organizationRecipient,
          organizationCopySent,
          warning: organizationCopySent
            ? undefined
            : "Письмо туристу отправлено, но копию организации отправить не удалось."
        });
      } catch (e) {
        if (e.organizationMail)
          return send(res, e.status, { error: e.message, ...(e.diagnostic ? { diagnostic: e.diagnostic } : {}) });
        console.error("Collection email error:", e.code || "", e.message);
        return send(res, 502, {
          error:
            e.code === "EAUTH"
              ? "SMTP не принял логин или пароль. Проверьте SMTP_OFFERS_USER и SMTP_OFFERS_PASS (или старые SMTP_USER и SMTP_PASS)."
              : e.code === "ETIMEDOUT" || e.code === "ECONNECTION"
                ? "Не удалось подключиться к SMTP-серверу. Проверьте SMTP_OFFERS_HOST, порт и TLS."
                : e.message || "Не удалось отправить письмо"
        });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/booking-request") {
      try {
        const input = await body(req),
          collectionId = String(input.collectionId || "")
            .trim()
            .slice(0, 100),
          offerIndex = Number(input.offerIndex),
          name = String(input.name || "")
            .trim()
            .slice(0, 150),
          phone = String(input.phone || "")
            .trim()
            .slice(0, 40),
          email = String(input.email || "")
            .trim()
            .slice(0, 150),
          privacyConsent = input.privacyConsent === true;
        if (!collectionId) return send(res, 400, { error: "Не указана подборка" });
        if (!Number.isInteger(offerIndex) || offerIndex < 0) return send(res, 400, { error: "Не выбран вариант" });
        if (name.length < 2) return send(res, 400, { error: "Укажите имя" });
        if (!phone && !email) return send(res, 400, { error: "Укажите телефон или Email для связи" });
        if (phone && phone.replace(/[^0-9]/g, "").length < 5)
          return send(res, 400, { error: "Укажите корректный телефон" });
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return send(res, 400, { error: "Укажите корректный Email" });
        if (!privacyConsent)
          return send(res, 400, {
            error: "Для отправки запроса необходимо подтвердить согласие с Политикой обработки персональных данных"
          });
        const item = db.collections?.[collectionId];
        if (!item) return send(res, 404, { error: "Подборка не найдена или ссылка устарела" });
        const ip = clientIp(req);
        if (bookingRequestsByIp.retryAfter(ip) || bookingRequestsByCollection.retryAfter(collectionId))
          return send(res, 429, {
            error: "Слишком много запросов. Попробуйте позже или свяжитесь с менеджером напрямую."
          });
        bookingRequestsByIp.hit(ip);
        bookingRequestsByCollection.hit(collectionId);
        const offer = item.offers?.[offerIndex];
        if (!offer) return send(res, 404, { error: "Выбранный вариант не найден" });
        const suppliedShareToken = String(input.token || input.shareToken || "").trim();
        const suppliedShare = suppliedShareToken ? findAnalyticsShare(db, suppliedShareToken) : null;
        if (suppliedShareToken && (!suppliedShare || suppliedShare.collectionId !== collectionId))
          return send(res, 404, { error: "Ссылка на подборку недействительна или устарела" });
        const adminId = item.adminId || item.organizationId || db.users?.[item.ownerId]?.adminId,
          admin = db.users?.[adminId];
        if (!admin || admin.role !== "admin")
          return send(res, 400, { error: "Не удалось определить организацию подборки" });
        const organization = orgSettingsFor(db, admin),
          to = String(organization.email || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
          return send(res, 400, { error: "У организации не указан корректный Email. Обратитесь к менеджеру" });
        const client = db.clients?.[item.clientId] || {},
          owner = db.users?.[item.ownerId];
        const manager = isOrganizationEmployee(owner)
          ? owner
          : owner?.role === "admin"
            ? owner
            : item.managerId
              ? Object.values(db.users || {}).find(
                  (x) =>
                    x.managerId === item.managerId &&
                    isOrganizationEmployee(x) &&
                    organizationIdForMember(x) === adminId
                )
              : admin;
        const managerName = manager ? manager.name || manager.username || "Администратор" : "Администратор";
        const val = (v) => String(v ?? "").trim() || "Не указано";
        const guestParts = [];
        if (offer.adults) guestParts.push(val(offer.adults) + " взрослых");
        const childCount = Number(offer.children || 0);
        if (childCount > 0) {
          const mod10 = childCount % 10,
            mod100 = childCount % 100;
          const childNoun =
            mod10 === 1 && mod100 !== 11
              ? "ребёнок"
              : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)
                ? "ребёнка"
                : "детей";
          const childAges = Array.isArray(offer.childAges)
            ? offer.childAges.map((x) => String(x ?? "").trim()).filter(Boolean)
            : [];
          guestParts.push(childCount + " " + childNoun + (childAges.length ? " (" + childAges.join(", ") + ")" : ""));
        }
        const guests = guestParts.join(" · ") || "Не указано";
        const booking = [
          ["Объект", val(offer.hotel || offer.name)],
          ["Адрес", val(offer.address || offer.location)],
          ["Дата заезда", val(offer.date)],
          ["Количество ночей", offer.nights ? val(offer.nights) + " ночей" : "Не указано"],
          ["Состав гостей", guests],
          ["Номер", val(offer.room)],
          ["Питание", val(offer.meal)],
          ["Цена", bookingEmailPrice(item, offer)]
        ];
        const consentId = "consent_" + crypto.randomBytes(12).toString("hex"),
          consentedAt = new Date().toISOString();
        const contactRows = [
          ["Имя", name],
          ["Телефон", phone || "Не указан"],
          ["Email", email || "Не указан"],
          ["Согласие на обработку персональных данных", "Подтверждено"],
          ["Дата и время согласия", consentedAt]
        ];
        const html = emailLayout({
          title: "Новый запрос на бронирование",
          preheader: "Подборка: " + val(item.title),
          chipText: "Новая заявка",
          chipKind: "green",
          footerNote: "Письмо сформировано автоматически сервисом TourBoard.",
          body:
            paragraph("Клиент оставил запрос со страницы обратной связи TourBoard.", { margin: "0" }) +
            sectionLabel("Подборка") +
            infoRows([
              ["Подборка", val(item.title)],
              ["Менеджер, который отправлял подборку", managerName]
            ]) +
            sectionLabel("Выбранный вариант и данные бронирования") +
            infoRows(booking) +
            sectionLabel("Клиент в сервисе TourBoard") +
            infoRows([
              ["Имя", val(client.name)],
              ["Телефон", val(client.phone)],
              ["Почта", val(client.email)]
            ]) +
            sectionLabel("Контактные данные и согласие из запроса") +
            infoRows(contactRows)
        });
        const plain =
          "Новый запрос на бронирование\n\nПодборка: " +
          val(item.title) +
          "\nМенеджер, который отправлял подборку: " +
          managerName +
          "\n\n" +
          booking.map(([k, v]) => k + ": " + v).join("\n") +
          "\n\nКлиент в сервисе TourBoard:\nИмя: " +
          val(client.name) +
          "\nТелефон: " +
          val(client.phone) +
          "\nПочта: " +
          val(client.email) +
          "\n\nКонтактные данные и согласие из запроса:\n" +
          contactRows.map(([k, v]) => k + ": " + v).join("\n");
        const requestId = String(input.requestId || req.headers["idempotency-key"] || crypto.randomUUID())
          .trim()
          .slice(0, 120);
        const requestDedupeKey = "booking-request:" + requestId;
        const existingInbox = await pgStore.pool.query(
          "SELECT id,status FROM crm_inbox WHERE organization_id=$1 AND request_id=$2",
          [adminId, requestId]
        );
        if (existingInbox.rowCount)
          return send(res, 200, {
            ok: true,
            duplicate: true,
            requestId,
            status: existingInbox.rows[0].status,
            message: "Запрос уже зарегистрирован"
          });
        await pgStore.pool.query(
          "INSERT INTO booking_consents(id,organization_id,request_id,collection_id,offer_index,client_name,phone,email,privacy_consent,policy_version,policy_url,consented_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$10,$11) ON CONFLICT(organization_id,request_id) WHERE request_id IS NOT NULL DO NOTHING",
          [
            consentId,
            adminId,
            requestId,
            collectionId,
            offerIndex,
            name,
            phone || null,
            email || null,
            "2.0",
            "https://tourboard.online/privacy",
            consentedAt
          ]
        );
        const requestPayload = {
          requestId,
          collectionId,
          offerIndex,
          client: { name, phone, email },
          existingClientId: item.clientId || null,
          managerId: isOrganizationEmployee(manager) ? manager.id : null,
          offer: { ...offer, selectedOfferIndex: offerIndex, copiedAt: consentedAt },
          consent: { id: consentId, consentedAt, policyVersion: "2.0", policyUrl: "https://tourboard.online/privacy" },
          collectionTitle: item.title || ""
        };
        try {
          const access = crmAccessState(read(), admin, { hasCrmData: true });
          const inboxStatus = access.allowed && access.canWrite ? "pending" : "deferred";
          const shareToken = requestPayload.shareToken,
            share = shareToken ? findAnalyticsShare(db, shareToken) : null;
          const inboxInsert = await pgStore.pool.query(
            "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,share_id,payload,status,attempts,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,0,CASE WHEN $7='pending' THEN NOW() ELSE NULL END) ON CONFLICT(organization_id,request_id) DO NOTHING RETURNING id",
            [
              "crm_inbox_" + crypto.randomBytes(12).toString("hex"),
              adminId,
              requestId,
              requestDedupeKey,
              share?.id || null,
              JSON.stringify(requestPayload),
              inboxStatus
            ]
          );
          if (!inboxInsert.rowCount)
            return send(res, 200, { ok: true, duplicate: true, requestId, message: "Запрос уже зарегистрирован" });
        } catch (inboxError) {
          console.error("CRM inbox persistence error:", inboxError.message);
        }

        const transport = resetMailTransport("offers"),
          from = mailFrom("offers");
        const info = await transport.sendMail({
          from,
          to,
          subject: "Запрос на бронирование — " + val(item.title).slice(0, 120),
          html,
          text: plain,
          replyTo: to
        });
        return send(res, 200, { ok: true, message: "Запрос отправлен", messageId: info.messageId });
      } catch (e) {
        // Форма открыта без входа: подробности о почтовом сервере остаются в журнале сервера.
        console.error("Booking request email error:", e.code || "", e.message);
        return send(res, 502, {
          error: "Не удалось отправить запрос. Попробуйте позже или свяжитесь с менеджером напрямую."
        });
      }
    }
    if (req.method === "GET" && u.pathname === "/api/collections") {
      const user = requireUser(req, res);
      if (!user) return;
      const organizationId = orgIdFor(user.role === "admin" ? user : db.users?.[user.adminId] || user);
      const archived = u.searchParams.get("status") === "archived";
      const items = Object.values(db.collections || {})
        .filter(
          (x) =>
            (archived ? !!x.archivedAt : !x.archivedAt) &&
            (user.role === "creator" ||
              (collectionOrganizationId(db, x) === organizationId && (user.role === "admin" || x.ownerId === user.id)))
        )
        .sort((a, b) =>
          String(b.archivedAt || b.updatedAt || b.createdAt).localeCompare(
            String(a.archivedAt || a.updatedAt || a.createdAt)
          )
        );
      const stats = collectionListStats(db),
        basicByOrganization = new Map(),
        hideBookingClicks = (item) => {
          const organizationAdminId = collectionOrganizationId(db, item);
          if (!organizationAdminId) return false;
          if (!basicByOrganization.has(organizationAdminId))
            basicByOrganization.set(
              organizationAdminId,
              organizationTariff(db, organizationAdminId)?.analyticsLevel === "basic"
            );
          return basicByOrganization.get(organizationAdminId);
        };
      return send(
        res,
        200,
        items.map((item) => safeCollectionList(item, db, { stats, hideBookingClicks }))
      );
    }
    // Добавить туры в конец существующей подборки (расширение): название, клиент и шаблон не меняются,
    // туры, которые уже есть в подборке, пропускаются. В CRM — только запись в истории сделки.
    if (req.method === "POST" && /^\/api\/collections\/[^/]+\/offers$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      if (!["admin", "manager"].includes(user.role))
        return send(res, 403, { error: "Добавлять туры могут Менеджер и Администратор" });
      const id = decodeURIComponent(u.pathname.split("/")[3] || ""),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      if (item.archivedAt) return send(res, 409, { error: "Подборка в архиве. Сначала восстановите её" });
      try {
        const input = await body(req),
          incoming = Array.isArray(input.offers) ? input.offers.filter((x) => x && typeof x === "object") : [];
        if (!incoming.length) return send(res, 400, { error: "Нет туров для добавления" });
        if (incoming.length > 50) return send(res, 400, { error: "За один раз можно добавить не больше 50 туров" });
        const keyOf = (offer) =>
          String(offer.fingerprint || "") ||
          ["hotel", "date", "room", "price"]
            .map((k) =>
              String(offer[k] || "")
                .trim()
                .toLowerCase()
            )
            .join("|");
        const existing = new Set((item.offers || []).map(keyOf)),
          added = [];
        for (const offer of incoming) {
          const key = keyOf(offer);
          if (existing.has(key)) continue;
          existing.add(key);
          added.push(offer);
        }
        if (added.length) {
          item.offers = [...(item.offers || []), ...added];
          item.updatedAt = new Date().toISOString();
          write(db);
        }
        const crm = added.length ? await linkSavedCollectionToCrm(user, item, { offersAdded: added.length }) : null;
        return send(res, 200, {
          id,
          url: `${PUBLIC_URL}/c/${id}`,
          title: item.title,
          added: added.length,
          skipped: incoming.length - added.length,
          total: item.offers.length,
          crm
        });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (req.method === "POST" && u.pathname.startsWith("/api/collections/") && u.pathname.endsWith("/restore")) {
      const user = requireUser(req, res);
      if (!user) return;
      const id = decodeURIComponent(u.pathname.split("/")[3] || ""),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      delete item.archivedAt;
      item.updatedAt = new Date().toISOString();
      write(db);
      return send(res, 200, { ok: true });
    }
    if (req.method === "DELETE" && u.pathname.startsWith("/api/collections/")) {
      const user = requireUser(req, res);
      if (!user) return;
      const id = decodeURIComponent(u.pathname.split("/").pop()),
        item = db.collections[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      delete db.collections[id];
      write(db);
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && u.pathname === "/api/collections") {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const input = await body(req),
          id = crypto.randomBytes(6).toString("hex"),
          allowedTemplates = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"];
        if (["admin", "manager"].includes(user.role) && !input.clientId)
          return send(res, 400, { error: "Выберите клиента для подборки" });
        const clientId = validateCollectionClient(db, user, input.clientId),
          organizationAdminId = organizationIdForMember(user),
          allowedByTariff = organizationTemplates(db, organizationAdminId),
          requestedTemplate = String(input.template || "modern");
        if (allowedByTariff && !allowedByTariff.has(requestedTemplate))
          return send(res, 403, { error: "Выбранный шаблон не входит в ваш тариф" });
        const item = {
          id,
          title: String(input.title || "Моя подборка").slice(0, 150),
          clientId,
          template: allowedTemplates.includes(requestedTemplate) ? requestedTemplate : "modern",
          offers: Array.isArray(input.offers) ? input.offers : [],
          ownerId: user.id,
          adminId: organizationIdForMember(user),
          organizationId: orgIdFor(user.role === "admin" ? user : db.users?.[user.adminId] || user),
          managerId: user.managerId || null,
          createdBy: user.id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        db.collections = db.collections || {};
        db.collections[id] = item;
        write(db);
        const crm = await linkSavedCollectionToCrm(user, item);
        return send(res, 201, { id, url: `${PUBLIC_URL}/c/${id}`, collection: item, crm });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (req.method === "GET" && u.pathname.startsWith("/api/collections/")) {
      const id = decodeURIComponent(u.pathname.split("/").pop()),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      const organizationId = collectionOrganizationId(db, item),
        admin = db.users?.[organizationId];
      const organization = admin?.role === "admin" ? orgSettingsFor(db, admin) : null;
      const allowedTemplates = organizationTemplates(db, organizationId);
      if (item.template === "tearoff") {
        item.template = "cards-scroll";
        write(db);
      }
      // Public links stay readable for everyone. Only the server can decide
      // whether this session has the same collection permissions as write routes.
      const viewer = currentUser(req);
      const canManageCollection =
        !!viewer && ["admin", "manager"].includes(viewer.role) && collectionOwnerAllowed(viewer, item, db);
      return send(res, 200, {
        ...item,
        canManageCollection,
        availableTemplates: allowedTemplates ? [...allowedTemplates] : null,
        organizationLogo: String(organization?.logo || "").trim() || "/logo/tourboard-logo.png"
      });
    }
    if (req.method === "PATCH" && u.pathname.startsWith("/api/collections/") && u.pathname !== "/api/collections/") {
      const user = requireUser(req, res);
      if (!user) return;
      if (!["admin", "manager"].includes(user.role))
        return send(res, 403, { error: "Изменять шаблон могут Менеджер и Администратор" });
      const id = decodeURIComponent(u.pathname.split("/").pop()),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      try {
        const input = await body(req),
          allowedTemplates = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"];
        if (!allowedTemplates.includes(input.template)) return send(res, 400, { error: "Неизвестный шаблон" });
        const organizationAdminId = organizationIdForMember(user),
          allowedByTariff = organizationTemplates(db, organizationAdminId);
        if (allowedByTariff && !allowedByTariff.has(input.template) && input.template !== item.template)
          return send(res, 403, { error: "Этот шаблон недоступен по тарифу организации" });
        item.template = input.template;
        item.updatedAt = new Date().toISOString();
        write(db);
        return send(res, 200, { ok: true, template: item.template, updatedAt: item.updatedAt });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    if (req.method === "POST" && u.pathname.startsWith("/api/collections/")) {
      const user = requireUser(req, res);
      if (!user) return;
      const id = decodeURIComponent(u.pathname.split("/").pop());
      try {
        const input = await body(req),
          item = db.collections?.[id];
        if (!item) return send(res, 404, { error: "Подборка не найдена" });
        if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
        delete item.archivedAt;
        item.title = String(input.title || item.title).slice(0, 150);
        if (Object.prototype.hasOwnProperty.call(input, "clientId")) {
          if (["admin", "manager"].includes(user.role) && !input.clientId)
            return send(res, 400, { error: "Выберите клиента для подборки" });
          item.clientId = validateCollectionClient(db, user, input.clientId);
        }
        const allowedTemplates = [
          "detailed",
          "simple",
          "cards-scroll",
          "modern",
          "travel",
          "journal",
          "premium",
          "route"
        ];
        if (allowedTemplates.includes(input.template)) {
          const organizationAdminId = organizationIdForMember(user),
            allowedByTariff = organizationTemplates(db, organizationAdminId);
          if (allowedByTariff && !allowedByTariff.has(input.template) && input.template !== item.template)
            return send(res, 403, { error: "Этот шаблон недоступен по тарифу организации" });
          item.template = input.template;
        }
        item.offers = Array.isArray(input.offers) ? input.offers : item.offers;
        item.updatedAt = new Date().toISOString();
        write(db);
        const crm = await linkSavedCollectionToCrm(user, item);
        return send(res, 200, { ...item, crm });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createCollectionsRoutes };
