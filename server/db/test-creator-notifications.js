"use strict";

const assert = require("node:assert/strict");
const {
  CRITICAL_EVENTS,
  EVENT_LABELS,
  creatorNotificationPreferences,
  creatorNotificationMessage,
  createCreatorNotificationService
} = require("../creator-notifications");

function createPool() {
  const rows = new Map();
  return {
    rows,
    async query(sql, params = []) {
      if (sql.startsWith("INSERT INTO notification_deliveries")) {
        const [id, dedupeKey, organizationId, recipient, notificationType, payload] = params;
        if (![...rows.values()].some((row) => row.dedupe_key === dedupeKey)) {
          rows.set(id, {
            id,
            dedupe_key: dedupeKey,
            organization_id: organizationId,
            recipient,
            notification_type: notificationType,
            payload: JSON.parse(payload),
            status: "pending",
            attempts: 0
          });
        }
        return { rowCount: 1, rows: [] };
      }
      if (sql.startsWith("SELECT id FROM notification_deliveries")) {
        return {
          rows: [...rows.values()]
            .filter(
              (row) => row.notification_type.startsWith("creator_event_") && ["pending", "failed"].includes(row.status)
            )
            .map((row) => ({ id: row.id }))
        };
      }
      if (sql.includes("RETURNING id,organization_id,recipient,notification_type,payload")) {
        const row = rows.get(params[0]);
        if (!row || !["pending", "failed"].includes(row.status)) return { rowCount: 0, rows: [] };
        row.status = "sending";
        row.attempts++;
        return { rowCount: 1, rows: [row] };
      }
      if (sql.includes("SET status='sent'")) {
        const row = rows.get(params[0]);
        if (row) {
          row.status = "sent";
          row.recipient = params[1];
        }
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      if (sql.includes("SET status='cancelled'")) {
        const row = rows.get(params[0]);
        if (row) row.status = "cancelled";
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      if (sql.includes("SET status=$2")) {
        const row = rows.get(params[0]);
        if (row) row.status = params[1];
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    }
  };
}

async function main() {
  const creator = {
    role: "creator",
    settings: {
      notificationEmail: "owner@example.com",
      creatorNotifications: { paidPeriodEnded: false, paymentFailed: false }
    }
  };
  assert.deepEqual(creatorNotificationPreferences(creator), {
    email: "owner@example.com",
    paidPeriodEnded: false,
    paymentFailed: false,
    newOrganization: true,
    newOrder: true,
    paymentReceived: true
  });
  assert.deepEqual(
    [...CRITICAL_EVENTS].sort(),
    ["access_suspended", "organization_deleted", "paid_access_restored", "paid_access_terminated"].sort()
  );
  assert.deepEqual(
    Object.keys(EVENT_LABELS).sort(),
    [
      "access_suspended",
      "new_order",
      "new_organization",
      "organization_deleted",
      "paid_access_restored",
      "paid_access_terminated",
      "paid_period_ended",
      "payment_failed",
      "payment_received"
    ].sort()
  );
  assert.match(creatorNotificationMessage("organization_deleted", "Альфа").html, /Альфа/);
  assert.match(creatorNotificationMessage("organization_deleted", "<script>").html, /&lt;script&gt;/);
  assert.match(
    creatorNotificationMessage("paid_access_terminated", "Альфа", { reason: "Нарушение", mode: "immediate" }).text,
    /без льготного периода/
  );
  assert.match(
    creatorNotificationMessage("paid_access_terminated", "Альфа", {
      reason: "Исключительные обстоятельства",
      mode: "grace"
    }).text,
    /трёхдневный льготный период/
  );
  assert.match(
    creatorNotificationMessage("paid_access_restored", "Альфа", { hasRemainingPaidTime: false }).text,
    /новый период не создан/
  );
  const paymentMessage = creatorNotificationMessage("payment_received", "Заказ order-123", {
    orderId: "order-123",
    buyerEmail: "buyer@example.com",
    tariffName: "Старт 0.2",
    amount: 460,
    paidAt: "2026-12-11T08:49:19.000Z"
  });
  assert.match(paymentMessage.text, /buyer@example.com/);
  assert.match(paymentMessage.text, /Старт 0\.2/);
  assert.match(paymentMessage.text, /Сумма оплаты: 460/);
  assert.match(paymentMessage.text, /Дата и время оплаты:/);

  const pool = createPool(),
    sent = [],
    events = [];
  const service = createCreatorNotificationService({
    pool,
    read: () => ({ users: { creator } }),
    resetMailTransport: (channel) => {
      assert.equal(channel, "info");
      return {
        sendMail: async (message) => {
          sent.push(message);
        }
      };
    },
    mailFrom: (channel) => {
      assert.equal(channel, "info");
      return "TourBoard <info@tourboard.online>";
    },
    recordSystemEvent: async (...args) => events.push(args),
    logger: { error() {} }
  });
  const skippedExpiry = await service.enqueue("paid_period_ended", {
    organizationId: "org1",
    organizationName: "Альфа",
    eventKey: "expiry-1"
  });
  const skippedPayment = await service.enqueue("payment_failed", {
    organizationId: "org1",
    organizationName: "Альфа",
    eventKey: "payment-1"
  });
  assert.equal(skippedExpiry, false);
  assert.equal(skippedPayment, false);
  assert.equal(pool.rows.size, 0);

  const criticalEvents = [
    ["access_suspended", "suspend-1"],
    ["paid_access_terminated", "terminate-1"],
    ["paid_access_restored", "restore-1"],
    ["organization_deleted", "delete-1"],
    ["new_organization", "new-organization-1"],
    ["new_order", "new-order-1"],
    ["payment_received", "payment-received-1"]
  ];
  for (const [eventType, eventKey] of criticalEvents) {
    const details =
      eventType === "new_organization"
        ? { adminName: "Иван", adminEmail: "admin@example.com", tariffName: "Старт", accessType: "trial" }
        : eventType === "new_order"
          ? { orderId: "order-123", buyerEmail: "buyer@example.com", periodMonths: 1, amount: 1490 }
          : eventType === "payment_received"
            ? {
                orderId: "order-paid-123",
                buyerEmail: "buyer@example.com",
                tariffName: "Старт 0.2",
                amount: 460,
                paidAt: "2026-12-11T08:49:19.000Z"
              }
            : {};
    const queued = await service.enqueue(eventType, {
      organizationId: "org1",
      organizationName: "Альфа",
      details,
      eventKey
    });
    assert.equal(queued, true, eventType + " must bypass category preferences");
  }
  assert.equal(sent.length, 7);
  assert.ok(sent.every((message) => message.to === "owner@example.com"));
  assert.ok(sent.every((message) => message.from === "TourBoard <info@tourboard.online>"));
  assert.match(sent.find((message) => message.subject.includes("Удаление организации")).subject, /Альфа/);
  assert.equal([...pool.rows.values()].filter((row) => row.status === "sent").length, 7);
  assert.equal(events.length, 7);
  assert.match(sent.find((message) => message.subject.includes("Создана новая организация")).text, /Администратор/);
  assert.match(sent.find((message) => message.subject.includes("Создан новый заказ")).text, /Номер заказа/);
  const paidMessage = sent.find((message) => message.subject.includes("Успешная оплата заказа"));
  assert.ok(paidMessage);
  assert.match(paidMessage.text, /buyer@example.com/);
  assert.match(paidMessage.text, /Старт 0\.2/);
  assert.match(paidMessage.text, /460/);
  assert.match(paidMessage.text, /Дата и время оплаты/);

  creator.settings.creatorNotifications.paidPeriodEnded = true;
  creator.settings.creatorNotifications.paymentFailed = true;
  await service.enqueue("paid_period_ended", {
    organizationId: "org1",
    organizationName: "Альфа",
    eventKey: "expiry-2"
  });
  await service.enqueue("payment_failed", {
    organizationId: "org1",
    organizationName: "Альфа",
    details: { reason: "Платёж отклонён" },
    eventKey: "payment-2"
  });
  assert.equal(sent.length, 9);
  assert.match(sent.at(-1).text, /Неудачная оплата/);
  assert.equal([...pool.rows.values()].filter((row) => row.status === "sent").length, 9);
  creator.settings.creatorNotifications.newOrganization = false;
  creator.settings.creatorNotifications.newOrder = false;
  creator.settings.creatorNotifications.paymentReceived = false;
  assert.equal(
    await service.enqueue("new_organization", {
      organizationId: "org1",
      organizationName: "Бета",
      eventKey: "new-organization-disabled"
    }),
    false
  );
  assert.equal(
    await service.enqueue("new_order", {
      organizationName: "Заказ",
      details: { orderId: "order-disabled" },
      eventKey: "new-order-disabled"
    }),
    false
  );
  assert.equal(
    await service.enqueue("payment_received", {
      organizationName: "Заказ",
      details: { orderId: "order-paid-disabled" },
      eventKey: "payment-received-disabled"
    }),
    false
  );
  assert.equal(sent.length, 9);

  creator.settings.notificationEmail = "";
  const noRecipient = await service.enqueue("organization_deleted", {
    organizationId: "org1",
    organizationName: "Альфа",
    eventKey: "delete-no-email"
  });
  assert.equal(noRecipient, false);
  assert.equal(sent.length, 9);

  console.log("Creator notification tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
