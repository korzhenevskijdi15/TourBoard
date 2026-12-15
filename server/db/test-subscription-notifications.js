"use strict";

const assert = require("node:assert/strict");
const { Pool } = require("pg");
const {
  subscriptionNotice,
  subscriptionNoticeTime,
  moscowDateKey,
  dateKey,
  dueSubscriptionReminder,
  createSubscriptionNotificationService
} = require("../subscription-notifications");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable test database");

  // Pure scheduling tests use fixed instants and do not depend on the CI machine timezone.
  const expiry = "2026-12-10T12:00:00.000Z";
  const sevenDaysAtNineMoscow = subscriptionNoticeTime(expiry, 7);
  assert.equal(sevenDaysAtNineMoscow.toISOString(), "2026-12-03T06:00:00.000Z");
  assert.equal(moscowDateKey("2026-12-03T05:59:59.000Z"), "2026-12-03");
  assert.equal(moscowDateKey("2026-12-02T21:30:00.000Z"), "2026-12-03");
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-03T05:59:59.000Z"), null);
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-03T06:00:00.000Z").type, "7");
  assert.equal(
    dueSubscriptionReminder(expiry, "2026-12-03T06:00:00.000Z", "Europe/Moscow", "trial"),
    null,
    "A seven-day trial sends its first-day message separately, not a duplicate seven-day reminder"
  );
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-07T06:00:00.000Z", "Europe/Moscow", "trial").type, "3");
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-09T06:00:00.000Z", "Europe/Moscow", "trial").type, "1");
  assert.equal(
    dueSubscriptionReminder(expiry, "2026-12-10T06:00:00.000Z", "Europe/Moscow", "trial"),
    null,
    "Trial access sends no additional reminder on the final day"
  );
  assert.match(
    subscriptionNotice("trial_started", "Демо", expiry, "Europe/Moscow", "trial").text,
    /начался бесплатный пробный период на 7 календарных дней/
  );

  assert.equal(dueSubscriptionReminder(expiry, "2026-12-03T06:30:00.000Z").type, "7");
  assert.equal(
    dueSubscriptionReminder(expiry, "2026-12-04T06:00:00.000Z"),
    null,
    "A missed reminder date must not be sent on a later Moscow calendar day"
  );
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-03T06:00:00.000Z", "Europe/Moscow", "free").type, "7");
  assert.equal(
    dueSubscriptionReminder(expiry, "2026-12-07T06:00:00.000Z", "Europe/Moscow", "free"),
    null,
    "Free access must not send a three-day reminder"
  );
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-09T06:00:00.000Z", "Europe/Moscow", "free").type, "1");
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-10T06:00:00.000Z", "Europe/Moscow", "free").type, "today");
  assert.match(subscriptionNotice("7", "Демо", expiry, "Europe/Moscow", "free").text, /бесплатный доступ/);
  assert.match(
    subscriptionNotice("terminated", "Демо", expiry, "Europe/Moscow", "free").text,
    /трёхдневный льготный период/
  );
  assert.match(subscriptionNotice("terminated_immediate", "Демо", expiry).text, /немедленно приостановил доступ/);
  assert.match(subscriptionNotice("restored", "Демо", expiry).text, /восстановил оставшуюся часть оплаченного периода/);
  assert.match(subscriptionNotice("restored_expired", "Демо", expiry).text, /оплаченный период уже завершился/);
  assert.match(
    subscriptionNotice("7", '<Компания & "партнёр">', expiry).html,
    /&lt;Компания &amp; &quot;партнёр&quot;&gt;/
  );
  const sevenDaysAtNineYekaterinburg = subscriptionNoticeTime(expiry, 7, "Asia/Yekaterinburg");
  assert.equal(sevenDaysAtNineYekaterinburg.toISOString(), "2026-12-03T04:00:00.000Z");
  assert.equal(dateKey("2026-12-02T21:30:00.000Z", "Asia/Yekaterinburg"), "2026-12-03");
  assert.equal(dateKey("2026-12-02T21:30:00.000Z", "Europe/Moscow"), "2026-12-03");
  assert.equal(dueSubscriptionReminder(expiry, "2026-12-03T04:00:00.000Z", "Asia/Yekaterinburg").type, "7");
  assert.ok(
    subscriptionNotice("7", "Организация", expiry, "Asia/Yekaterinburg").text.includes(
      "часовой пояс организации: Asia/Yekaterinburg"
    )
  );

  const pool = new Pool({ connectionString, max: 4 });
  const prefix = "ci-notification-" + process.pid + "-" + Date.now();
  const now = Date.now();
  const organizations = new Map();
  let sendCount = 0,
    sentMessages = [];
  const sentTransport = {
    sendMail: async (message) => {
      sendCount++;
      sentMessages.push(message);
      return { messageId: "mock-" + sendCount };
    }
  };
  let transportFactory = () => sentTransport;
  let generatedId = 0;
  const eventLog = [];
  const db = { users: {}, organizations: {} };
  const orgSettingsFor = (_db, user) => ({
    email: _db.organizations[user.id]?.settings?.email || "",
    companyName: "Тестовая организация",
    timeZone: _db.organizations[user.id]?.settings?.timeZone || "Europe/Moscow"
  });
  const service = createSubscriptionNotificationService({
    pool,
    read: () => db,
    orgSettingsFor,
    resetMailTransport: (channel) => {
      assert.equal(channel, "info");
      return transportFactory();
    },
    mailFrom: (channel) => {
      assert.equal(channel, "info");
      return "TourBoard <info@tourboard.online>";
    },
    recordSystemEvent: async (...args) => eventLog.push(args),
    now: () => now,
    randomBytes: (size) =>
      Buffer.from(
        String(++generatedId)
          .padStart(size * 2, "0")
          .slice(-size * 2),
        "hex"
      ),
    logger: { error() {} }
  });

  async function insertDelivery(
    id,
    orgId,
    status = "pending",
    scheduledAt = new Date(now - 60_000),
    expiresAt = new Date(now + 7 * 86400_000)
  ) {
    const recipient = "test-" + orgId + "@example.test";
    const payload = {
      expiresAt: expiresAt.toISOString(),
      subject: "Тестовое уведомление",
      html: "<p>Тест</p>",
      text: "Тест"
    };
    await pool.query(
      "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for,status,payload,updated_at) VALUES($1,$2,$3,$4,'subscription_7',$5,$6,$7::jsonb,NOW())",
      [id, prefix + ":" + id, orgId, recipient, scheduledAt, status, JSON.stringify(payload)]
    );
    db.users[orgId] = { id: orgId, role: "admin" };
    db.organizations[orgId] = {
      id: orgId,
      tariffId: "ci-tariff",
      accessExpiresAt: expiresAt.toISOString(),
      settings: { email: recipient }
    };
    organizations.set(orgId, recipient);
  }

  try {
    // Enqueue is idempotent for the same organization, expiry, reminder and recipient.
    const dedupeOrg = prefix + "-dedupe";
    db.users[dedupeOrg] = { id: dedupeOrg, role: "admin" };
    db.organizations[dedupeOrg] = {
      id: dedupeOrg,
      tariffId: "ci-tariff",
      accessExpiresAt: new Date(now + 7 * 86400_000).toISOString(),
      settings: { email: "dedupe@example.test" }
    };
    const dedupeExpiry = db.organizations[dedupeOrg].accessExpiresAt;
    await service.enqueue(
      dedupeOrg,
      db.organizations[dedupeOrg],
      { email: " DEDUPE@example.test ", companyName: "Демо" },
      "7",
      dedupeExpiry,
      new Date(now - 60_000)
    );
    await service.enqueue(
      dedupeOrg,
      db.organizations[dedupeOrg],
      { email: "dedupe@example.test", companyName: "Демо" },
      "7",
      dedupeExpiry,
      new Date(now - 60_000)
    );
    const deduped = await pool.query(
      "SELECT COUNT(*)::int AS count FROM notification_deliveries WHERE organization_id=$1",
      [dedupeOrg]
    );
    assert.equal(deduped.rows[0].count, 1, "The same reminder and recipient must be enqueued only once");
    await pool.query("UPDATE notification_deliveries SET status='cancelled' WHERE organization_id=$1", [dedupeOrg]);

    // A changed recipient invalidates pending work before it can reach SMTP.
    const staleOrg = prefix + "-stale";
    await service.enqueue(
      staleOrg,
      {},
      { email: "old@example.test", companyName: "Старая" },
      "7",
      new Date(now + 7 * 86400_000),
      new Date(now - 60_000)
    );
    db.users[staleOrg] = { id: staleOrg, role: "admin" };
    db.organizations[staleOrg] = {
      id: staleOrg,
      tariffId: "ci-tariff",
      accessExpiresAt: new Date(now + 7 * 86400_000).toISOString(),
      settings: { email: "new@example.test" }
    };
    await service.cancelStale(db);
    const staleStatus = await pool.query("SELECT status FROM notification_deliveries WHERE organization_id=$1", [
      staleOrg
    ]);
    assert.equal(staleStatus.rows[0].status, "cancelled");

    // A changed organization timezone invalidates reminders scheduled in the previous local timezone.
    const timezoneStaleOrg = prefix + "-timezone-stale",
      timezoneExpiry = new Date(now + 7 * 86400_000);
    await service.enqueue(
      timezoneStaleOrg,
      {},
      { email: "timezone@example.test", companyName: "Смена часового пояса", timeZone: "Asia/Yekaterinburg" },
      "7",
      timezoneExpiry,
      new Date(now - 60_000)
    );
    db.users[timezoneStaleOrg] = { id: timezoneStaleOrg, role: "admin" };
    db.organizations[timezoneStaleOrg] = {
      id: timezoneStaleOrg,
      tariffId: "ci-tariff",
      accessExpiresAt: timezoneExpiry.toISOString(),
      settings: { email: "timezone@example.test", timeZone: "Europe/Moscow" }
    };
    await service.cancelStale(db);
    const timezoneStaleStatus = await pool.query(
      "SELECT status FROM notification_deliveries WHERE organization_id=$1",
      [timezoneStaleOrg]
    );
    assert.equal(timezoneStaleStatus.rows[0].status, "cancelled");

    // Successful delivery uses only the injected mock transport.
    const successOrg = prefix + "-success";
    await insertDelivery(prefix + "-success-id", successOrg);
    await service.deliverPending();
    const success = await pool.query("SELECT status,attempts FROM notification_deliveries WHERE id=$1", [
      prefix + "-success-id"
    ]);
    assert.equal(success.rows[0].status, "sent");
    assert.equal(Number(success.rows[0].attempts), 1);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].to, organizations.get(successOrg));
    assert.equal(sentMessages[0].from, "TourBoard <info@tourboard.online>");

    // Two concurrent workers can observe the same due row, but only one can claim and send it.
    const concurrentOrg = prefix + "-concurrent";
    await insertDelivery(prefix + "-concurrent-id", concurrentOrg);
    const beforeConcurrent = sendCount;
    await Promise.all([service.deliverPending(), service.deliverPending()]);
    const concurrent = await pool.query("SELECT status,attempts FROM notification_deliveries WHERE id=$1", [
      prefix + "-concurrent-id"
    ]);
    assert.equal(concurrent.rows[0].status, "sent");
    assert.equal(Number(concurrent.rows[0].attempts), 1);
    assert.equal(sendCount - beforeConcurrent, 1, "Concurrent workers must not send the same delivery twice");

    // Once SMTP has been attempted, an error is ambiguous and must never auto-retry.
    const unknownOrg = prefix + "-unknown";
    await insertDelivery(prefix + "-unknown-id", unknownOrg);
    transportFactory = () => ({
      sendMail: async () => {
        sendCount++;
        throw new Error("mock SMTP connection lost");
      }
    });
    const beforeUnknown = sendCount;
    await service.deliverPending();
    const unknown = await pool.query("SELECT status,attempts FROM notification_deliveries WHERE id=$1", [
      prefix + "-unknown-id"
    ]);
    assert.equal(unknown.rows[0].status, "unknown");
    assert.equal(Number(unknown.rows[0].attempts), 1);
    await service.deliverPending();
    const unknownAgain = await pool.query("SELECT status,attempts FROM notification_deliveries WHERE id=$1", [
      prefix + "-unknown-id"
    ]);
    assert.equal(unknownAgain.rows[0].status, "unknown");
    assert.equal(Number(unknownAgain.rows[0].attempts), 1);
    assert.equal(sendCount - beforeUnknown, 1, "Unknown SMTP outcomes must not be retried automatically");

    // Failure before the SMTP call is safe to retry and is classified as failed.
    const failedOrg = prefix + "-failed";
    await insertDelivery(prefix + "-failed-id", failedOrg);
    transportFactory = () => {
      throw new Error("mock transport configuration error");
    };
    await service.deliverPending();
    const failed = await pool.query("SELECT status,attempts FROM notification_deliveries WHERE id=$1", [
      prefix + "-failed-id"
    ]);
    assert.equal(failed.rows[0].status, "failed");
    assert.equal(Number(failed.rows[0].attempts), 1);
    await pool.query("UPDATE notification_deliveries SET status='cancelled' WHERE id=$1", [prefix + "-failed-id"]);

    // An abandoned sending claim older than 30 minutes becomes unknown, not pending.
    const interruptedOrg = prefix + "-interrupted";
    await insertDelivery(prefix + "-interrupted-id", interruptedOrg, "sending");
    await pool.query("UPDATE notification_deliveries SET updated_at=NOW()-INTERVAL '31 minutes' WHERE id=$1", [
      prefix + "-interrupted-id"
    ]);
    transportFactory = () => sentTransport;
    const beforeInterrupted = sendCount;
    await service.deliverPending();
    const interrupted = await pool.query("SELECT status FROM notification_deliveries WHERE id=$1", [
      prefix + "-interrupted-id"
    ]);
    assert.equal(interrupted.rows[0].status, "unknown");
    assert.equal(sendCount, beforeInterrupted, "Interrupted SMTP claims must not be resent");

    console.log(
      "Subscription notification tests passed: Moscow scheduling, deduplication, stale cancellation, SMTP outcomes, concurrent claims and no retry of unknown deliveries."
    );
  } finally {
    await pool.query("DELETE FROM notification_deliveries WHERE organization_id LIKE $1", [prefix + "%"]);
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Subscription notification tests failed:", error);
  process.exitCode = 1;
});
