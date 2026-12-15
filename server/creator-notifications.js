"use strict";

const crypto = require("node:crypto");

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[char]
  );
}

const CRITICAL_EVENTS = new Set([
  "access_suspended",
  "paid_access_terminated",
  "paid_access_restored",
  "organization_deleted"
]);

const EVENT_LABELS = {
  paid_period_ended: "Окончание оплаченного периода",
  access_suspended: "Доступ организации приостановлен",
  payment_failed: "Неудачная оплата",
  paid_access_terminated: "Досрочное прекращение доступа",
  paid_access_restored: "Восстановление доступа",
  organization_deleted: "Удаление организации",
  new_organization: "Создана новая организация",
  new_order: "Создан новый заказ",
  payment_received: "Успешная оплата заказа"
};

function creatorNotificationPreferences(creator) {
  const settings = creator?.settings || {};
  const categories = settings.creatorNotifications || {};
  return {
    email: String(settings.notificationEmail || "")
      .trim()
      .toLowerCase(),
    paidPeriodEnded: categories.paidPeriodEnded !== false,
    paymentFailed: categories.paymentFailed !== false,
    newOrganization: categories.newOrganization !== false,
    newOrder: categories.newOrder !== false,
    paymentReceived: categories.paymentReceived !== false
  };
}

function creatorNotificationMessage(eventType, organizationName, details = {}) {
  const label = EVENT_LABELS[eventType] || "Событие организации";
  const name = String(organizationName || "Организация");
  const extra = [];
  if (details.reason) extra.push("Причина: " + details.reason);
  if (details.mode === "immediate") extra.push("Доступ приостановлен немедленно, без льготного периода.");
  else if (details.mode === "grace") extra.push("Начался трёхдневный льготный период.");
  if (details.expiresAt) extra.push("Дата окончания доступа: " + details.expiresAt);
  if (details.hasRemainingPaidTime === false) extra.push("Оплаченный период завершён; новый период не создан.");
  if (details.adminName) extra.push("Администратор: " + details.adminName);
  if (details.adminEmail) extra.push("Email администратора: " + details.adminEmail);
  if (details.tariffName) extra.push("Тариф: " + details.tariffName);
  if (details.accessType) extra.push("Тип доступа: " + (details.accessType === "trial" ? "тестовый" : "оплаченный"));
  if (details.source === "public_site") extra.push("Источник: самостоятельная регистрация на сайте");
  if (details.orderId) extra.push("Номер заказа: " + details.orderId);
  if (details.buyerEmail) extra.push("Email покупателя: " + details.buyerEmail);
  if (details.periodMonths) extra.push("Период: " + details.periodMonths + " мес.");
  if (details.amount !== undefined && details.amount !== null)
    extra.push(
      (eventType === "payment_received" ? "Сумма оплаты: " : "Сумма: ") +
        Number(details.amount).toLocaleString("ru-RU") +
        " ₽"
    );
  if (details.paidAt)
    extra.push(
      "Дата и время оплаты: " + new Date(details.paidAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })
    );
  const text = label + "\nОрганизация: " + name + (extra.length ? "\n" + extra.join("\n") : "");
  return {
    subject: "TourBoard · " + label + ": " + name,
    text,
    html:
      '<div style="font-family:Arial,sans-serif;color:#20242a;line-height:1.5"><h2>' +
      escapeHtml(label) +
      "</h2><p><strong>Организация:</strong> " +
      escapeHtml(name) +
      "</p>" +
      (extra.length ? "<p>" + extra.map(escapeHtml).join("<br>") + "</p>" : "") +
      "<p>Это автоматическое уведомление личного кабинета Создателя TourBoard.</p></div>"
  };
}

function createCreatorNotificationService({
  pool,
  read,
  resetMailTransport,
  mailFrom,
  recordSystemEvent,
  logger = console
}) {
  if (!pool || typeof read !== "function" || typeof resetMailTransport !== "function") {
    throw new Error("Creator notification service requires pool, read and resetMailTransport");
  }

  function currentCreator() {
    return Object.values(read().users || {}).find((user) => user.role === "creator") || null;
  }

  async function enqueue(
    eventType,
    { organizationId = null, organizationName = "Организация", details = {}, eventKey } = {}
  ) {
    if (!EVENT_LABELS[eventType]) throw new Error("Unknown creator notification event: " + eventType);
    if (!eventKey) throw new Error("Creator notification eventKey is required");
    const creator = currentCreator(),
      preferences = creatorNotificationPreferences(creator);
    if (!preferences.email) return false;
    if (!CRITICAL_EVENTS.has(eventType)) {
      if (eventType === "paid_period_ended" && !preferences.paidPeriodEnded) return false;
      if (eventType === "payment_failed" && !preferences.paymentFailed) return false;
      if (eventType === "new_organization" && !preferences.newOrganization) return false;
      if (eventType === "new_order" && !preferences.newOrder) return false;
      if (eventType === "payment_received" && !preferences.paymentReceived) return false;
    }
    const message = creatorNotificationMessage(eventType, organizationName, details);
    const id = crypto.randomBytes(12).toString("hex");
    await pool.query(
      "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for,payload) VALUES($1,$2,$3,$4,$5,NOW(),$6::jsonb) ON CONFLICT(dedupe_key) DO NOTHING",
      [
        id,
        "creator-event:" + eventKey,
        organizationId,
        preferences.email,
        "creator_event_" + eventType,
        JSON.stringify({ eventType, organizationName, details, ...message })
      ]
    );
    await deliverPending();
    return true;
  }

  async function deliverPending() {
    await pool.query(
      "UPDATE notification_deliveries SET status='unknown',last_error='Результат SMTP-отправки неизвестен после прерывания процесса; автоматический повтор запрещён',updated_at=NOW() WHERE notification_type LIKE 'creator_event_%' AND status='sending' AND updated_at<NOW()-INTERVAL '30 minutes'"
    );
    const due = await pool.query(
      "SELECT id FROM notification_deliveries WHERE notification_type LIKE 'creator_event_%' AND scheduled_for<=NOW() AND status IN ('pending','failed') ORDER BY scheduled_for LIMIT 50"
    );
    for (const row of due.rows) {
      const claimed = await pool.query(
        "UPDATE notification_deliveries SET status='sending',attempts=attempts+1,updated_at=NOW() WHERE id=$1 AND status IN ('pending','failed') RETURNING id,organization_id,recipient,notification_type,payload",
        [row.id]
      );
      if (!claimed.rowCount) continue;
      const item = claimed.rows[0];
      let smtpAttempted = false;
      try {
        const creator = currentCreator(),
          preferences = creatorNotificationPreferences(creator);
        const eventType = String(item.notification_type).replace(/^creator_event_/, "");
        if (
          !preferences.email ||
          (!CRITICAL_EVENTS.has(eventType) &&
            ((eventType === "paid_period_ended" && !preferences.paidPeriodEnded) ||
              (eventType === "payment_failed" && !preferences.paymentFailed) ||
              (eventType === "new_organization" && !preferences.newOrganization) ||
              (eventType === "new_order" && !preferences.newOrder) ||
              (eventType === "payment_received" && !preferences.paymentReceived)))
        ) {
          await pool.query(
            "UPDATE notification_deliveries SET status='cancelled',last_error='Отменено: уведомления отключены или email не указан',updated_at=NOW() WHERE id=$1",
            [item.id]
          );
          continue;
        }
        const transport = resetMailTransport("info");
        smtpAttempted = true;
        await transport.sendMail({
          from:
            typeof mailFrom === "function"
              ? mailFrom("info")
              : process.env.SMTP_INFO_FROM || "TourBoard <info@tourboard.online>",
          to: preferences.email,
          subject: item.payload.subject,
          html: item.payload.html,
          text: item.payload.text
        });
        await pool.query(
          "UPDATE notification_deliveries SET status='sent',recipient=$2,sent_at=NOW(),last_error=NULL,updated_at=NOW() WHERE id=$1",
          [item.id, preferences.email]
        );
        if (recordSystemEvent)
          await recordSystemEvent(
            item.organization_id,
            "creator_notification_sent",
            "Создателю отправлено уведомление: " + EVENT_LABELS[eventType],
            { deliveryId: item.id, recipient: preferences.email, eventType },
            "creator-notification-sent:" + item.id
          );
      } catch (error) {
        const status = smtpAttempted ? "unknown" : "failed";
        const message = String(error.message || error).slice(0, 1000);
        await pool.query(
          "UPDATE notification_deliveries SET status=$2,last_error=$3,updated_at=NOW() WHERE id=$1 AND status='sending'",
          [item.id, status, message]
        );
        logger.error("Creator notification error:", item.notification_type, error.code || "", error.message);
      }
    }
  }

  return { enqueue, deliverPending };
}

module.exports = {
  CRITICAL_EVENTS,
  EVENT_LABELS,
  creatorNotificationPreferences,
  creatorNotificationMessage,
  createCreatorNotificationService
};
