"use strict";

const { isPrimaryAdmin } = require("./services/organization-membership");

const crypto = require("node:crypto");
const { DEFAULT_TIME_ZONE, normalizeTimeZone, localDateTimeToISOString } = require("./time-zone");
const { PUBLIC_URL } = require("./services/config");
const { emailLayout, paragraph, highlight, button, strong } = require("./email-layout");

function escapeMail(value) {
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

function subscriptionNotice(
  type,
  organizationName,
  expiresAt,
  requestedTimeZone = DEFAULT_TIME_ZONE,
  accessType = "paid"
) {
  const timeZone = normalizeTimeZone(requestedTimeZone);
  const date = new Date(expiresAt).toLocaleDateString("ru-RU", { timeZone });
  const accessLabel =
    accessType === "free" ? "бесплатный доступ" : accessType === "trial" ? "пробный период" : "оплаченный период";
  const subjects = {
    trial_started: "Пробный период TourBoard начался",
    7: "До окончания доступа к TourBoard осталось 7 дней",
    3: "До окончания доступа к TourBoard осталось 3 дня",
    1: "Завтра заканчивается доступ к TourBoard",
    today: "Сегодня заканчивается доступ к TourBoard",
    expired: "Доступ к TourBoard ограничен",
    terminated:
      accessType === "free"
        ? "Бесплатный доступ к TourBoard досрочно прекращён"
        : "Оплаченный доступ к TourBoard досрочно прекращён",
    terminated_immediate: "Доступ к TourBoard немедленно приостановлен",
    restored: "Доступ к TourBoard восстановлен",
    restored_expired: "Досрочная блокировка снята — требуется продление доступа"
  };
  const intros = {
    trial_started:
      "Для вашей организации начался бесплатный пробный период на 7 календарных дней. В течение этого времени доступны возможности выбранного тарифа.",
    7: "Через 7 дней закончится оплаченный период использования TourBoard.",
    3: "Через 3 дня закончится оплаченный период использования TourBoard.",
    1: "Завтра закончится оплаченный период использования TourBoard.",
    today: "Сегодня заканчивается оплаченный период использования TourBoard.",
    expired: "Срок доступа завершился. Для вашей организации включён трёхдневный льготный период.",
    terminated:
      accessType === "free"
        ? "Создатель TourBoard досрочно прекратил бесплатный доступ вашей организации. Начался трёхдневный льготный период."
        : "Создатель TourBoard досрочно прекратил оплаченный доступ вашей организации. Начался трёхдневный льготный период.",
    terminated_immediate:
      "Создатель TourBoard немедленно приостановил доступ вашей организации. Льготный период не предоставляется.",
    restored: "Создатель TourBoard восстановил оставшуюся часть оплаченного периода вашей организации.",
    restored_expired:
      "Создатель TourBoard снял досрочную блокировку, но оплаченный период уже завершился. Для полного доступа необходимо продление."
  };
  const subject = subjects[type];
  const intro = ["terminated", "terminated_immediate", "restored", "restored_expired"].includes(type)
    ? intros[type]
    : {
        7: "Через 7 дней закончится " + accessLabel + " для вашей организации.",
        3: "Через 3 дня закончится " + accessLabel + " для вашей организации.",
        1: "Завтра закончится " + accessLabel + " для вашей организации.",
        today: "Сегодня заканчивается " + accessLabel + " для вашей организации.",
        expired:
          accessType === "free"
            ? "Срок бесплатного доступа завершился. Для вашей организации включён трёхдневный льготный период."
            : accessType === "trial"
              ? "Пробный период завершился. Для вашей организации включён трёхдневный льготный период."
              : "Оплаченный период завершился. Для вашей организации включён трёхдневный льготный период."
      }[type] ||
      intros[type] ||
      "Скоро закончится " + accessLabel + " для вашей организации.";
  const chips = {
    trial_started: ["Пробный период · 7 дней", "green"],
    7: ["Осталось 7 дней", "purple"],
    3: ["Осталось 3 дня", "amber"],
    1: ["Остался 1 день", "amber"],
    today: ["Последний день", "red"],
    expired: ["Льготный период · 3 дня", "red"],
    terminated: ["Льготный период · 3 дня", "red"],
    terminated_immediate: ["Доступ приостановлен", "red"],
    restored: ["Доступ восстановлен", "green"],
    restored_expired: ["Требуется продление", "amber"]
  };
  const [chipText, chipKind] = chips[type] || [];
  const html = emailLayout({
    title: subject,
    preheader: intro,
    chipText,
    chipKind,
    body:
      paragraph("Для организации " + strong(organizationName || "вашей организации") + ".", { margin: "0 0 8px" }) +
      paragraph(escapeMail(intro)) +
      highlight({ label: "Дата окончания доступа", value: date, note: "Часовой пояс организации: " + timeZone }) +
      paragraph(
        "После окончания срока кабинет будет доступен в режиме просмотра: существующие подборки и публичные страницы продолжат работать, а создание и изменение данных будет временно недоступно.",
        { size: 15 }
      ) +
      paragraph("Для продления обратитесь к ответственному представителю TourBoard.", { size: 15, margin: "0" }) +
      button("Открыть личный кабинет", PUBLIC_URL + "/login")
  });
  const text =
    subjects[type] +
    "\n\n" +
    intro +
    "\nОрганизация: " +
    (organizationName || "") +
    "\nДата окончания: " +
    date +
    " (часовой пояс организации: " +
    timeZone +
    ").\nПосле окончания льготного периода кабинет будет доступен в режиме просмотра.";
  return { subject, html, text };
}

function subscriptionNoticeTime(expiresAt, daysBefore, requestedTimeZone = DEFAULT_TIME_ZONE) {
  const timeZone = normalizeTimeZone(requestedTimeZone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(expiresAt));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const reminderDate = new Date(
    Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) - daysBefore)
  );
  const dateValue = reminderDate.toISOString().slice(0, 10);
  return new Date(localDateTimeToISOString(dateValue, 9, 0, 0, 0, timeZone));
}

function dateKey(value, requestedTimeZone = DEFAULT_TIME_ZONE) {
  const timeZone = normalizeTimeZone(requestedTimeZone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function moscowDateKey(value) {
  return dateKey(value, DEFAULT_TIME_ZONE);
}

function dueSubscriptionReminder(
  expiresAt,
  now = Date.now(),
  requestedTimeZone = DEFAULT_TIME_ZONE,
  accessType = "paid"
) {
  const expiry = new Date(expiresAt);
  const nowTimestamp = new Date(now).getTime();
  if (!Number.isFinite(expiry.getTime()) || !Number.isFinite(nowTimestamp) || expiry.getTime() <= nowTimestamp)
    return null;
  const timeZone = normalizeTimeZone(requestedTimeZone),
    todayKey = dateKey(nowTimestamp, timeZone);
  const schedule =
    accessType === "free"
      ? [
          [7, "7"],
          [1, "1"],
          [0, "today"]
        ]
      : accessType === "trial"
        ? [
            [3, "3"],
            [1, "1"]
          ]
        : [
            [7, "7"],
            [3, "3"],
            [1, "1"],
            [0, "today"]
          ];
  return (
    schedule
      .map(([days, type]) => ({ type, dueAt: subscriptionNoticeTime(expiresAt, days, timeZone) }))
      .filter((item) => item.dueAt.getTime() <= nowTimestamp && dateKey(item.dueAt, timeZone) === todayKey)
      .sort((a, b) => b.dueAt - a.dueAt)[0] || null
  );
}

function createSubscriptionNotificationService({
  pool,
  read,
  orgSettingsFor,
  resetMailTransport,
  mailFrom,
  recordSystemEvent,
  now = () => Date.now(),
  randomBytes = crypto.randomBytes,
  logger = console
}) {
  if (!pool || typeof read !== "function" || typeof orgSettingsFor !== "function") {
    throw new Error("Subscription notification service requires pool, read and orgSettingsFor");
  }

  async function cancelStale(db = read()) {
    for (const admin of Object.values(db.users || {}).filter(isPrimaryAdmin)) {
      const org = db.organizations?.[admin.id];
      const expiresAt = org?.accessExpiresAt ? new Date(org.accessExpiresAt) : null;
      const expiryKey = expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt.toISOString() : null;
      const settings = orgSettingsFor(db, admin),
        email =
          String(settings.email || "")
            .trim()
            .toLowerCase() || null,
        timeZone = normalizeTimeZone(settings.timeZone || DEFAULT_TIME_ZONE),
        accessType = org?.accessType === "free" ? "free" : org?.accessType === "trial" ? "trial" : "paid";
      await pool.query(
        "UPDATE notification_deliveries SET status='cancelled',last_error='Отменено: срок доступа, часовой пояс или адрес получателя изменился',updated_at=NOW() WHERE organization_id=$1 AND (notification_type LIKE 'subscription_%' OR notification_type LIKE 'free_access_%') AND status IN ('pending','failed') AND (payload->>'expiresAt' IS DISTINCT FROM $2 OR LOWER(recipient) IS DISTINCT FROM $3 OR payload->>'timeZone' IS DISTINCT FROM $4 OR payload->>'accessType' IS DISTINCT FROM $5)",
        [admin.id, expiryKey, email, timeZone, accessType]
      );
    }
  }

  async function enqueue(orgId, org, settings, type, expiresAt, scheduledFor = expiresAt) {
    const email = String(settings.email || "")
      .trim()
      .toLowerCase();
    if (!email) return;
    const recipientKey = crypto.createHash("sha256").update(email).digest("hex").slice(0, 16);
    const timeZone = normalizeTimeZone(settings.timeZone || DEFAULT_TIME_ZONE);
    const accessType = org.accessType === "free" ? "free" : org.accessType === "trial" ? "trial" : "paid";
    const key =
      "access-notice:" +
      accessType +
      ":" +
      orgId +
      ":" +
      new Date(expiresAt).toISOString() +
      ":" +
      type +
      ":" +
      recipientKey;
    const id = randomBytes(12).toString("hex"),
      notice = subscriptionNotice(type, settings.companyName, expiresAt, timeZone, accessType);
    await pool.query(
      "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(dedupe_key) DO UPDATE SET recipient=EXCLUDED.recipient,scheduled_for=EXCLUDED.scheduled_for,payload=EXCLUDED.payload,status='pending',last_error=NULL,updated_at=NOW() WHERE notification_deliveries.status='cancelled'",
      [
        id,
        key,
        orgId,
        email,
        accessType === "free" ? "free_access_" + type : "subscription_" + type,
        new Date(scheduledFor).toISOString(),
        JSON.stringify({
          subject: notice.subject,
          html: notice.html,
          text: notice.text,
          expiresAt: new Date(expiresAt).toISOString(),
          organizationName: settings.companyName || "",
          timeZone,
          accessType
        })
      ]
    );
  }

  async function deliverPending() {
    await pool.query(
      "UPDATE notification_deliveries SET status='unknown',last_error='Результат SMTP-отправки неизвестен после прерывания процесса; автоматический повтор запрещён',updated_at=NOW() WHERE status='sending' AND updated_at<NOW()-INTERVAL '30 minutes'"
    );
    const due = await pool.query(
      "SELECT id FROM notification_deliveries WHERE (notification_type LIKE 'subscription_%' OR notification_type LIKE 'free_access_%') AND scheduled_for<=NOW() AND status IN ('pending','failed') ORDER BY scheduled_for LIMIT 50"
    );
    for (const row of due.rows) {
      const claimed = await pool.query(
        "UPDATE notification_deliveries SET status='sending',attempts=attempts+1,updated_at=NOW() WHERE id=$1 AND status IN ('pending','failed') RETURNING id,organization_id,recipient,notification_type,scheduled_for,payload",
        [row.id]
      );
      if (!claimed.rowCount) continue;
      const item = claimed.rows[0];
      let smtpAttempted = false;
      try {
        const db = read(),
          admin = db.users?.[item.organization_id],
          org = db.organizations?.[item.organization_id];
        const currentExpiry = org?.accessExpiresAt ? new Date(org.accessExpiresAt) : null;
        const payloadExpiry = new Date(item.payload?.expiresAt || "");
        const currentSettings = admin ? orgSettingsFor(db, admin) : {},
          currentEmail = String(currentSettings.email || "")
            .trim()
            .toLowerCase(),
          currentTimeZone = normalizeTimeZone(currentSettings.timeZone || DEFAULT_TIME_ZONE);
        const notificationType = String(item.notification_type || "");
        const type = notificationType.replace(/^(?:subscription_|free_access_)/, "");
        const accessType =
          item.payload?.accessType === "free" ? "free" : item.payload?.accessType === "trial" ? "trial" : "paid";
        const expired = !!(currentExpiry && !Number.isNaN(currentExpiry.getTime()) && currentExpiry.getTime() <= now());
        let invalid =
          !admin ||
          admin.role !== "admin" ||
          !currentExpiry ||
          Number.isNaN(currentExpiry.getTime()) ||
          (org?.accessType === "free" ? "free" : org?.accessType === "trial" ? "trial" : "paid") !== accessType ||
          Number.isNaN(payloadExpiry.getTime()) ||
          currentExpiry.getTime() !== payloadExpiry.getTime() ||
          currentEmail !==
            String(item.recipient || "")
              .trim()
              .toLowerCase() ||
          currentTimeZone !== normalizeTimeZone(item.payload?.timeZone || DEFAULT_TIME_ZONE);
        let skipReason = "Отменено: данные подписки изменились до отправки";
        if (!invalid && type === "expired" && !expired) {
          invalid = true;
          skipReason = "Пропущено: срок доступа ещё не истёк";
        }
        if (
          !invalid &&
          !["expired", "terminated", "terminated_immediate", "restored", "restored_expired"].includes(type) &&
          (expired ||
            dateKey(item.scheduled_for, item.payload?.timeZone || DEFAULT_TIME_ZONE) !==
              dateKey(now(), item.payload?.timeZone || DEFAULT_TIME_ZONE))
        ) {
          invalid = true;
          skipReason = "Пропущено: дата напоминания уже прошла или срок доступа истёк";
        }
        if (invalid) {
          const status = skipReason.startsWith("Пропущено") ? "skipped" : "cancelled";
          await pool.query(
            "UPDATE notification_deliveries SET status=$2,last_error=$3,updated_at=NOW() WHERE id=$1 AND status='sending'",
            [item.id, status, skipReason]
          );
          continue;
        }
        if (["terminated", "terminated_immediate"].includes(type) && !expired) {
          await pool.query(
            "UPDATE notification_deliveries SET status='cancelled',last_error='Отменено: досрочное прекращение доступа отменено до отправки',updated_at=NOW() WHERE id=$1",
            [item.id]
          );
          continue;
        }
        const transport = resetMailTransport("info"),
          from =
            typeof mailFrom === "function"
              ? mailFrom("info")
              : process.env.SMTP_INFO_FROM || "TourBoard <info@tourboard.online>";
        smtpAttempted = true;
        const info = await transport.sendMail({
          from,
          to: item.recipient,
          subject: item.payload.subject,
          html: item.payload.html,
          text: item.payload.text
        });
        await pool.query(
          "UPDATE notification_deliveries SET status='sent',sent_at=NOW(),last_error=NULL,updated_at=NOW() WHERE id=$1",
          [item.id]
        );
        if (recordSystemEvent)
          await recordSystemEvent(
            null,
            "subscription_notification_sent",
            "Отправлено уведомление об окончании доступа: " + item.notification_type,
            { deliveryId: item.id, recipient: item.recipient, messageId: info.messageId },
            "notification-sent:" + item.id
          );
      } catch (error) {
        const status = smtpAttempted ? "unknown" : "failed";
        const message = String(error.message || error).slice(0, 1000);
        const updated = await pool.query(
          "UPDATE notification_deliveries SET status=$2,last_error=$3,updated_at=NOW() WHERE id=$1 AND status='sending' RETURNING id",
          [item.id, status, message]
        );
        if (smtpAttempted && updated.rowCount && recordSystemEvent) {
          await recordSystemEvent(
            item.organization_id,
            "subscription_notification_delivery_unknown",
            "Не удалось достоверно определить результат SMTP-отправки; автоматический повтор отключён",
            {
              deliveryId: item.id,
              notificationType: item.notification_type,
              recipient: item.recipient,
              error: message
            },
            "notification-unknown:" + item.id
          );
        }
        logger.error("Subscription notification error:", item.notification_type, error.code || "", error.message);
      }
    }
  }

  async function runLifecycle({
    db = read(),
    recordAccessEvent,
    recordSystemEvent: recordEvent = recordSystemEvent
  } = {}) {
    const currentTime = now();
    await cancelStale(db);
    for (const admin of Object.values(db.users || {}).filter(isPrimaryAdmin)) {
      const org = db.organizations?.[admin.id];
      if (!org?.tariffId || !org.accessExpiresAt) continue;
      const expiry = new Date(org.accessExpiresAt).getTime();
      if (!Number.isFinite(expiry)) continue;
      const settings = orgSettingsFor(db, admin),
        timeZone = normalizeTimeZone(settings.timeZone || DEFAULT_TIME_ZONE),
        todayKey = dateKey(currentTime, timeZone),
        expiryKey = new Date(org.accessExpiresAt).toISOString(),
        accessType = org.accessType === "free" ? "free" : org.accessType === "trial" ? "trial" : "paid";
      if (currentTime >= expiry) {
        const key = "access-expired:" + admin.id + ":" + expiryKey;
        if (recordAccessEvent)
          await recordAccessEvent(
            admin.id,
            accessType + "_access_expired",
            null,
            accessType === "free"
              ? "Истёк срок бесплатного доступа"
              : accessType === "trial"
                ? "Истёк пробный период"
                : "Истёк оплаченный период",
            { tariffId: org.tariffId, expiresAt: org.accessExpiresAt },
            key,
            accessType
          );
        if (recordEvent && accessType !== "trial")
          await recordEvent(
            admin.id,
            accessType === "free" ? "organization_free_access_expired" : "organization_access_restricted",
            accessType === "free"
              ? "Завершился бесплатный доступ организации"
              : "Для организации включён режим ограниченного доступа",
            { tariffId: org.tariffId, expiresAt: org.accessExpiresAt, accessType },
            "organization-access-expired:" + admin.id + ":" + expiryKey
          );
        if (!(accessType === "free" && org.freeAccessTerminatedAt))
          await enqueue(admin.id, org, settings, "expired", org.accessExpiresAt);
      } else {
        const reminder = dueSubscriptionReminder(org.accessExpiresAt, currentTime, timeZone, accessType);
        if (reminder && dateKey(reminder.dueAt, timeZone) === todayKey) {
          await enqueue(admin.id, org, settings, reminder.type, org.accessExpiresAt, reminder.dueAt);
        }
      }
    }
    await deliverPending();
  }

  return { cancelStale, enqueue, deliverPending, runLifecycle };
}

module.exports = {
  escapeMail,
  subscriptionNotice,
  subscriptionNoticeTime,
  moscowDateKey,
  dateKey,
  dueSubscriptionReminder,
  createSubscriptionNotificationService
};
