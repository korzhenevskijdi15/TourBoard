"use strict";

const { organizationIdForMember } = require("../services/organization-membership");

// Уведомления: счётчик колокольчика, уведомления организации, журнал доставки писем и настройки уведомлений Создателя.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const { NOT_HANDLED } = require("./not-handled");

function createNotificationsRoutes(context) {
  return async function handleNotificationsRoute(req, res, u, db) {
    const { body, orgSettingsFor, pgStore, recordSystemEvent, requireUser, send, write } = context;
    if (req.method === "GET" && u.pathname === "/api/notifications/unread-count") {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        let count = 0;
        if (user.role === "creator") {
          const result = await pgStore.pool.query(
            "SELECT COUNT(*)::int AS count FROM notification_deliveries WHERE status='unknown'"
          );
          count = Number(result.rows[0]?.count || 0);
        } else if (["admin", "manager"].includes(user.role)) {
          const organizationId = organizationIdForMember(user);
          const result = await pgStore.pool.query(
            "SELECT COUNT(*)::int AS count FROM organization_notifications WHERE organization_id=$1 AND read_at IS NULL AND ($2::text IS NULL OR notification_type NOT LIKE 'crm\\_%' OR COALESCE(payload->>'managerId','')='' OR payload->>'managerId'=$2)",
            [organizationId, user.role === "manager" ? user.id : null]
          );
          count = Number(result.rows[0]?.count || 0);
        } else return send(res, 403, { error: "Уведомления недоступны для этой роли" });
        return send(res, 200, { count });
      } catch (error) {
        console.error("Notification unread count error:", error.message);
        return send(res, 503, { error: "Не удалось получить количество непрочитанных уведомлений" });
      }
    }
    if (req.method === "GET" && u.pathname === "/api/organization/notifications") {
      const user = requireUser(req, res);
      if (!user) return;
      if (!["admin", "manager"].includes(user.role))
        return send(res, 403, { error: "Раздел доступен Администратору и Менеджеру" });
      const orgId = organizationIdForMember(user);
      // A manager sees CRM notifications of their own and unassigned deals only.
      try {
        const result = await pgStore.pool.query(
          "SELECT id,notification_type,title,body,payload,created_at,read_at FROM organization_notifications WHERE organization_id=$1 AND ($2::text IS NULL OR notification_type NOT LIKE 'crm\\_%' OR COALESCE(payload->>'managerId','')='' OR payload->>'managerId'=$2) ORDER BY created_at DESC LIMIT 30",
          [orgId, user.role === "manager" ? user.id : null]
        );
        return send(res, 200, result.rows);
      } catch (error) {
        console.error("Organization notifications error:", error.message);
        return send(res, 503, { error: "Не удалось загрузить уведомления организации" });
      }
    }
    const orgNotificationReadMatch = u.pathname.match(/^\/api\/organization\/notifications\/([^/]+)\/read$/);
    if (req.method === "POST" && orgNotificationReadMatch) {
      const user = requireUser(req, res);
      if (!user) return;
      if (!["admin", "manager"].includes(user.role))
        return send(res, 403, { error: "Раздел доступен Администратору и Менеджеру" });
      const orgId = organizationIdForMember(user),
        id = decodeURIComponent(orgNotificationReadMatch[1]);
      try {
        const result = await pgStore.pool.query(
          "UPDATE organization_notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND organization_id=$2 RETURNING id",
          [id, orgId]
        );
        if (!result.rowCount) return send(res, 404, { error: "Уведомление не найдено" });
        return send(res, 200, { ok: true });
      } catch (error) {
        console.error("Organization notification read error:", error.message);
        return send(res, 503, { error: "Не удалось отметить уведомление прочитанным" });
      }
    }
    if (req.method === "GET" && u.pathname === "/api/notification-deliveries") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const dateFrom = u.searchParams.get("dateFrom") || "",
          dateTo = u.searchParams.get("dateTo") || "",
          organizationId = u.searchParams.get("organizationId");
        const validDate = (value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value);
        if (!validDate(dateFrom) || !validDate(dateTo))
          return send(res, 400, { error: "Укажите корректный период дат" });
        const conditions = [],
          params = [];
        if (dateFrom) {
          params.push(dateFrom);
          conditions.push("COALESCE(sent_at,updated_at,scheduled_for)::date >= $" + params.length + "::date");
        }
        if (dateTo) {
          params.push(dateTo);
          conditions.push("COALESCE(sent_at,updated_at,scheduled_for)::date <= $" + params.length + "::date");
        }
        if (organizationId === "__none__") conditions.push("organization_id IS NULL");
        else if (organizationId) {
          params.push(organizationId);
          conditions.push("organization_id=$" + params.length);
        }
        const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
        const [result, organizationResult] = await Promise.all([
          pgStore.pool.query(
            "SELECT id,organization_id,recipient,notification_type,scheduled_for,sent_at,updated_at,status,attempts,last_error,payload FROM notification_deliveries" +
              where +
              " ORDER BY COALESCE(sent_at,updated_at,scheduled_for) DESC,id DESC LIMIT 100",
            params
          ),
          pgStore.pool.query(
            "SELECT DISTINCT organization_id FROM notification_deliveries ORDER BY organization_id NULLS FIRST"
          )
        ]);
        const organizations = organizationResult.rows.map((row) => {
          if (!row.organization_id) return { id: "__none__", name: "Без организации" };
          const admin = db.users?.[row.organization_id],
            settings = admin ? orgSettingsFor(db, admin) : {};
          return { id: row.organization_id, name: settings.companyName || row.organization_id };
        });
        const items = result.rows.map((row) => {
          const admin = db.users?.[row.organization_id],
            settings = admin ? orgSettingsFor(db, admin) : {};
          return { ...row, organizationName: settings.companyName || row.organization_id || "Без организации" };
        });
        return send(res, 200, { items, organizations });
      } catch (error) {
        console.error("Notification history query error:", error.message);
        return send(res, 503, { error: "Не удалось загрузить историю уведомлений" });
      }
    }
    const deliveryResolveMatch = u.pathname.match(/^\/api\/notification-deliveries\/([^/]+)\/resolve$/);
    if (req.method === "POST" && deliveryResolveMatch) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const id = decodeURIComponent(deliveryResolveMatch[1]),
          input = await body(req);
        if (input.action === "confirm_sent") {
          const result = await pgStore.pool.query(
            "UPDATE notification_deliveries SET status='sent',sent_at=COALESCE(sent_at,NOW()),last_error=NULL,updated_at=NOW() WHERE id=$1 AND status='unknown' RETURNING id,organization_id,notification_type,recipient",
            [id]
          );
          if (!result.rowCount) return send(res, 409, { error: "Уведомление уже обработано или не найдено" });
          const item = result.rows[0];
          await recordSystemEvent(
            item.organization_id,
            "subscription_notification_manually_confirmed",
            "Создатель подтвердил отправку уведомления вручную",
            { deliveryId: id, notificationType: item.notification_type, recipient: item.recipient },
            "notification-manual-confirmed:" + id,
            user.id
          );
          return send(res, 200, { ok: true });
        }
        if (input.action === "retry") {
          const result = await pgStore.pool.query(
            "UPDATE notification_deliveries SET status='pending',last_error='Повтор подтверждён Создателем вручную; возможна повторная доставка',updated_at=NOW() WHERE id=$1 AND status='unknown' AND notification_type NOT IN ('trial_activation_no_login','trial_activation_no_collection') RETURNING id,organization_id,notification_type,recipient",
            [id]
          );
          if (!result.rowCount) return send(res, 409, { error: "Уведомление уже обработано или не найдено" });
          const item = result.rows[0];
          await recordSystemEvent(
            item.organization_id,
            "subscription_notification_manual_retry",
            "Создатель вручную разрешил повтор уведомления с неопределённым результатом; возможен дубль",
            { deliveryId: id, notificationType: item.notification_type, recipient: item.recipient },
            "notification-manual-retry:" + id,
            user.id
          );
          return send(res, 200, { ok: true });
        }
        return send(res, 400, { error: "Неизвестное действие" });
      } catch (error) {
        console.error("Resolve notification error:", error.message);
        return send(res, 500, { error: "Не удалось обработать уведомление" });
      }
    }
    if (req.method === "GET" && u.pathname === "/api/creator/notification-settings") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      const settings = user.settings || {},
        categories = settings.creatorNotifications || {};
      return send(res, 200, {
        email: settings.notificationEmail || "",
        paidPeriodEnded: categories.paidPeriodEnded !== false,
        paymentFailed: categories.paymentFailed !== false,
        newOrganization: categories.newOrganization !== false,
        newOrder: categories.newOrder !== false,
        paymentReceived: categories.paymentReceived !== false
      });
    }
    if (req.method === "POST" && u.pathname === "/api/creator/notification-settings") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const input = await body(req),
          email = String(input.email || "")
            .trim()
            .toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return send(res, 400, { error: "Укажите корректный email для уведомлений" });
        const stored = db.users?.[user.id];
        if (!stored) return send(res, 404, { error: "Учётная запись Создателя не найдена" });
        stored.settings = {
          ...(stored.settings || {}),
          notificationEmail: email,
          creatorNotifications: {
            paidPeriodEnded: input.paidPeriodEnded !== false,
            paymentFailed: input.paymentFailed !== false,
            newOrganization: input.newOrganization !== false,
            newOrder: input.newOrder !== false,
            paymentReceived: input.paymentReceived !== false
          }
        };
        write(db);
        return send(res, 200, { ok: true, email, ...stored.settings.creatorNotifications });
      } catch (error) {
        return send(res, 400, { error: error.message || "Не удалось сохранить настройки уведомлений" });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createNotificationsRoutes };
