"use strict";

const { isPrimaryAdmin } = require("./organization-membership");

// Оплата и возвраты через Т-Банк: создание платежа, подтверждение заказа, возврат, уведомления банка.
// Перенесено из server.js без изменений логики.

const crypto = require("crypto");
const { addCalendarMonths } = require("../order-provisioning");
const {
  getPaymentState: getTbankPaymentState,
  initPayment: initTbankPayment,
  verifyToken: verifyTbankToken
} = require("../tbank-acquiring");
const { runtime } = require("./runtime");
const { issueAccountSetupToken, sendAccountSetupEmail } = require("./auth");
const { PUBLIC_URL } = require("./config");
const { read, write } = require("./data-store");
const { recordAccessEvent, recordSystemEvent, recordTariffAssignment } = require("./events");
const { defaultOrganization, personalKeys } = require("./organizations");

function tbankConfig() {
  const terminalKey = String(process.env.TBANK_TERMINAL_KEY || "").trim(),
    password = String(process.env.TBANK_TERMINAL_PASSWORD || "").trim();
  return {
    terminalKey,
    password,
    apiUrl: String(process.env.TBANK_API_URL || "https://rest-api-test.tinkoff.ru/v2/Init").trim(),
    receiptTaxation: String(process.env.TBANK_RECEIPT_TAXATION || "").trim(),
    receiptTax: String(process.env.TBANK_RECEIPT_TAX || "").trim(),
    receiptFfdVersion: String(process.env.TBANK_RECEIPT_FFD_VERSION || "1.2").trim(),
    receiptMeasurementUnit: String(process.env.TBANK_RECEIPT_MEASUREMENT_UNIT || "шт").trim(),
    notificationUrl: String(
      process.env.TBANK_NOTIFICATION_URL || PUBLIC_URL + "/api/payments/tbank/notification"
    ).trim(),
    successUrl: String(process.env.TBANK_SUCCESS_URL || PUBLIC_URL + "/payment-result").trim(),
    failUrl: String(process.env.TBANK_FAIL_URL || PUBLIC_URL + "/payment-result").trim()
  };
}
async function createTbankPaymentForOrder(orderId) {
  const client = await runtime.pgStore.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT id,buyer_email,amount,status,snapshot,organization_id,payment_provider,provider_payment_id,provider_order_id,payment_url,payment_attempt FROM orders WHERE id=$1 FOR UPDATE",
      [orderId]
    );
    if (!result.rowCount) throw Object.assign(new Error("Заказ не найден"), { statusCode: 404 });
    const order = result.rows[0];
    if (order.status !== "pending")
      throw Object.assign(
        new Error(
          order.status === "paid" ? "Заказ уже оплачен" : "Оплатить можно только заказ со статусом «Ожидает оплаты»"
        ),
        { statusCode: 409 }
      );
    if (order.payment_provider === "tbank" && order.payment_url && order.provider_payment_id) {
      await client.query("COMMIT");
      return { paymentUrl: order.payment_url, paymentId: String(order.provider_payment_id), reused: true };
    }
    const config = tbankConfig();
    if (!config.terminalKey || !config.password)
      throw Object.assign(new Error("Оплата ещё не активирована. Дождитесь настройки терминала Т-Банка."), {
        statusCode: 503
      });
    const attempt = Number(order.payment_attempt || 0) + 1,
      providerOrderId = String(order.id) + "-" + attempt;
    const snapshot = order.snapshot || {},
      description = "TourBoard: " + String(snapshot.tariffName || "тариф").slice(0, 100);
    const payment = await initTbankPayment({
      terminalKey: config.terminalKey,
      password: config.password,
      amount: Math.round(Number(order.amount) * 100),
      orderId: providerOrderId,
      email: order.buyer_email,
      description,
      notificationUrl: config.notificationUrl,
      successUrl: config.successUrl + "?orderId=" + encodeURIComponent(order.id),
      failUrl: config.failUrl + "?orderId=" + encodeURIComponent(order.id) + "&result=failed",
      apiUrl: config.apiUrl,
      receipt: config.receiptTaxation
        ? (() => {
            if (!config.receiptTax) throw new Error("Для подключённой онлайн-кассы укажите TBANK_RECEIPT_TAX");
            const amountKopecks = Math.round(Number(order.amount) * 100);
            const itemName = ("Доступ к сервису TourBoard — " + String(snapshot.tariffName || "тариф")).slice(0, 128);
            return {
              FfdVersion: config.receiptFfdVersion,
              Email: order.buyer_email.length <= 64 ? order.buyer_email : undefined,
              Taxation: config.receiptTaxation,
              Items: [
                {
                  Name: itemName,
                  Price: amountKopecks,
                  Quantity: 1,
                  Amount: amountKopecks,
                  MeasurementUnit: config.receiptMeasurementUnit,
                  PaymentMethod: "full_payment",
                  PaymentObject: "service",
                  Tax: config.receiptTax
                }
              ]
            };
          })()
        : undefined
    });
    await client.query(
      "UPDATE orders SET payment_provider='tbank',provider_payment_id=$2,provider_order_id=$3,payment_url=$4,payment_attempt=$5,updated_at=NOW() WHERE id=$1",
      [order.id, payment.paymentId, providerOrderId, payment.paymentUrl, attempt]
    );
    await client.query("COMMIT");
    return { paymentUrl: payment.paymentUrl, paymentId: payment.paymentId, reused: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function applyConfirmedTbankOrder(client, order) {
  const snapshot = order.snapshot || {},
    purpose = String(snapshot.orderPurpose || ""),
    buyerEmail = String(order.buyer_email || "")
      .trim()
      .toLowerCase(),
    periodMonths = Number(order.period_months) || 1;
  const state = read();
  state.users = state.users || {};
  state.organizations = state.organizations || {};
  let admin =
    purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade"
      ? state.users?.[order.organization_id || snapshot.organizationId]
      : Object.values(state.users).find((item) => String(item.username || "").toLowerCase() === buyerEmail);
  let isNewAccount = false;
  if (admin && !isPrimaryAdmin(admin)) throw new Error("Email заказа используется другой учётной записью");
  if (!admin) {
    if (purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade")
      throw new Error("Организация для заказа не найдена");
    const id = "admin_" + crypto.createHash("sha256").update(order.id).digest("hex").slice(0, 24);
    const existing = Object.values(state.users).find((item) => item.id === id);
    if (existing && String(existing.username || "").toLowerCase() !== buyerEmail)
      throw new Error("Не удалось безопасно создать учётную запись");
    admin = existing || {
      id,
      username: buyerEmail,
      role: "admin",
      managerId: null,
      adminId: null,
      organizationId: id,
      name: "Администратор",
      settings: { ...Object.fromEntries(personalKeys.map((key) => [key, ""])), name: "Администратор" },
      createdAt: new Date().toISOString()
    };
    if (!existing) {
      state.users[id] = admin;
      isNewAccount = true;
    }
  }
  const orgId = admin.id;
  let org = state.organizations[orgId];
  if (!org) {
    if (!isNewAccount) throw new Error("Для существующей учётной записи не найдена организация");
    const localPart =
      buyerEmail
        .split("@")[0]
        .replace(/[^a-zA-Z0-9а-яА-Я_-]/g, " ")
        .trim()
        .slice(0, 80) || "клиента";
    const settings = {
      ...defaultOrganization,
      companyName: "Организация " + localPart,
      logo: "",
      address: "",
      website: "",
      phone: "",
      email: buyerEmail,
      telegram: "",
      whatsapp: "",
      max: "",
      vk: "",
      welcomeText: ""
    };
    org = state.organizations[orgId] = {
      id: orgId,
      adminId: orgId,
      userLimit: null,
      tariffId: order.tariff_id,
      accessType: "paid",
      settings
    };
  }
  const processed = org.processedOrderResults || {};
  let accessStartsAt,
    accessExpiresAt,
    oldTariffId = org.tariffId || null,
    setupToken = null,
    setupEmail = "";
  if (processed[order.id]) {
    accessStartsAt = processed[order.id].accessStartsAt;
    accessExpiresAt = processed[order.id].accessExpiresAt;
  } else {
    const now = new Date(),
      expiry = new Date(org.accessExpiresAt || 0),
      hasFuturePaid = org.accessType === "paid" && Number.isFinite(expiry.getTime()) && expiry > now;
    if (purpose === "tariff_downgrade") {
      accessStartsAt = order.access_starts_at || snapshot.effectiveAt || org.accessExpiresAt;
      accessExpiresAt = order.access_expires_at || addCalendarMonths(accessStartsAt, periodMonths);
      await client.query(
        "INSERT INTO organization_tariff_changes(organization_id,previous_tariff_id,new_tariff_id,effective_at,actor_user_id) VALUES($1,$2,$3,$4,NULL) ON CONFLICT(organization_id) DO UPDATE SET previous_tariff_id=EXCLUDED.previous_tariff_id,new_tariff_id=EXCLUDED.new_tariff_id,effective_at=EXCLUDED.effective_at,actor_user_id=NULL,created_at=NOW()",
        [orgId, snapshot.previousTariffId || oldTariffId, order.tariff_id, snapshot.effectiveAt || accessStartsAt]
      );
    } else if (purpose === "tariff_upgrade") {
      accessStartsAt = order.access_starts_at || org.accessStartsAt || now.toISOString();
      accessExpiresAt = order.access_expires_at || org.accessExpiresAt || null;
      org.tariffId = order.tariff_id;
    } else {
      accessStartsAt = hasFuturePaid ? expiry.toISOString() : now.toISOString();
      accessExpiresAt = addCalendarMonths(accessStartsAt, periodMonths);
      if (!oldTariffId || oldTariffId === order.tariff_id || purpose === "auto_renewal") org.tariffId = order.tariff_id;
      else if (!purpose) throw new Error("Для действующей организации смена тарифа оформляется через личный кабинет");
    }
    if (purpose !== "tariff_downgrade") {
      org.accessType = "paid";
      org.accessExpiresAt = accessExpiresAt;
      org.accessStartsAt = accessStartsAt;
      org.accessSuspensionMode = null;
      org.accessSuspendedImmediatelyAt = null;
      org.processedOrderResults = {
        ...processed,
        [order.id]: { accessStartsAt, accessExpiresAt, tariffId: org.tariffId }
      };
    }
  }
  admin.organizationId = orgId;
  admin.adminId = null;
  if (isNewAccount) admin.username = buyerEmail;
  if (!admin.passwordHash) setupEmail = buyerEmail;
  write(state);
  await runtime.pendingDbWrite;
  if (!processed[order.id]) {
    if (purpose !== "tariff_downgrade") {
      if (oldTariffId !== org.tariffId)
        await recordTariffAssignment(
          orgId,
          oldTariffId,
          org.tariffId,
          null,
          purpose === "tariff_upgrade" ? "Оплата повышения тарифа через Т-Банк" : "Оплата заказа через Т-Банк",
          accessExpiresAt
        );
      await recordAccessEvent(
        orgId,
        purpose === "tariff_upgrade"
          ? "paid_tariff_upgraded"
          : purpose === "auto_renewal"
            ? "paid_access_renewed"
            : "paid_access_created",
        null,
        "Т-Банк подтвердил оплату заказа",
        { orderId: order.id, tariffId: org.tariffId, periodMonths, accessStartsAt, accessExpiresAt },
        "tbank-order-paid:" + order.id,
        "paid"
      );
    } else {
      await client.query(
        "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'tariff_downgrade_paid',$3,NULL,$4::jsonb,$5) ON CONFLICT(event_key) DO NOTHING",
        [
          crypto.randomBytes(12).toString("hex"),
          orgId,
          "Оплачен заказ на понижение тарифа через Т-Банк",
          JSON.stringify({
            orderId: order.id,
            previousTariffId: oldTariffId,
            newTariffId: order.tariff_id,
            effectiveAt: snapshot.effectiveAt,
            amount: Number(order.amount)
          }),
          "tbank-tariff-downgrade-paid:" + order.id
        ]
      );
    }
  }
  if (setupEmail) setupToken = await issueAccountSetupToken(client, order.id, admin.id);
  const paidUpdate = await client.query(
    "UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,NOW()),access_starts_at=$2,access_expires_at=$3,organization_id=$4,updated_at=NOW() WHERE id=$1 RETURNING paid_at",
    [order.id, accessStartsAt, accessExpiresAt, orgId]
  );
  const paidAt = paidUpdate.rows[0]?.paid_at || new Date().toISOString();
  await client.query(
    "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment,actor_user_id) VALUES($1,$2,'pending','paid','tbank_notification',$3,NULL)",
    [
      crypto.randomBytes(12).toString("hex"),
      order.id,
      purpose === "tariff_upgrade"
        ? "Т-Банк подтвердил доплату и применён новый тариф"
        : purpose === "tariff_downgrade"
          ? "Т-Банк подтвердил оплату понижения тарифа"
          : "Т-Банк подтвердил оплату заказа"
    ]
  );
  await client.query(
    "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'order_paid',$3,NULL,$4::jsonb,$5) ON CONFLICT(event_key) DO NOTHING",
    [
      crypto.randomBytes(12).toString("hex"),
      orgId,
      "Т-Банк подтвердил заказ «" + order.id + "»",
      JSON.stringify({
        orderId: order.id,
        buyerEmail,
        tariffId: order.tariff_id,
        amount: Number(order.amount),
        periodMonths,
        accessStartsAt,
        accessExpiresAt
      }),
      "tbank-order-paid-event:" + order.id
    ]
  );
  if (purpose === "auto_renewal")
    await client.query(
      "UPDATE organization_auto_renewals SET status='active',pending_order_id=NULL,next_charge_at=$2,updated_at=NOW() WHERE organization_id=$1",
      [orgId, accessExpiresAt]
    );
  return {
    organizationId: orgId,
    accessStartsAt,
    accessExpiresAt,
    setupToken,
    setupEmail,
    paymentNotice: {
      orderId: order.id,
      buyerEmail,
      tariffName: snapshot.tariffName || "Тариф",
      amount: Number(order.amount),
      paidAt
    }
  };
}
async function applyConfirmedTbankRefund(client, order, source = "tbank_notification", actorUserId = null) {
  if (order.refund_status === "refunded") {
    let hasOtherActiveAccess = false;
    if (order.organization_id) {
      const others = await client.query(
        "SELECT COUNT(*)::int AS count FROM orders WHERE organization_id=$1 AND id<>$2 AND status='paid' AND refund_status<>'refunded' AND access_starts_at<=NOW() AND access_expires_at>NOW()",
        [order.organization_id, order.id]
      );
      hasOtherActiveAccess = Number(others.rows[0]?.count || 0) > 0;
    }
    return { alreadyRefunded: true, organizationId: order.organization_id || null, hasOtherActiveAccess };
  }
  await client.query(
    "UPDATE orders SET refund_status='refunded',refund_amount=$2,refunded_at=COALESCE(refunded_at,NOW()),refund_error=NULL,updated_at=NOW() WHERE id=$1",
    [order.id, Number(order.amount)]
  );
  await client.query(
    "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment,actor_user_id) VALUES($1,$2,'paid','refunded',$3,$4,$5)",
    [crypto.randomBytes(12).toString("hex"), order.id, source, "Т-Банк подтвердил полный возврат средств", actorUserId]
  );
  let hasOtherActiveAccess = false;
  if (order.organization_id) {
    const others = await client.query(
      "SELECT COUNT(*)::int AS count FROM orders WHERE organization_id=$1 AND id<>$2 AND status='paid' AND refund_status<>'refunded' AND access_starts_at<=NOW() AND access_expires_at>NOW()",
      [order.organization_id, order.id]
    );
    hasOtherActiveAccess = Number(others.rows[0]?.count || 0) > 0;
  }
  return { organizationId: order.organization_id || null, hasOtherActiveAccess };
}
async function restoreOrganizationTariffAfterTbankRefund(order) {
  const snapshot = order?.snapshot || {};
  if (snapshot.orderPurpose !== "tariff_upgrade" || !order.organization_id || !snapshot.previousTariffId) return false;
  const state = read(),
    org = state.organizations?.[order.organization_id];
  if (!org || org.tariffId !== order.tariff_id) return false;
  const previousTariffId = String(snapshot.previousTariffId),
    refundedTariffId = org.tariffId;
  org.tariffId = previousTariffId;
  org.accessSuspensionMode = null;
  org.accessSuspendedImmediatelyAt = null;
  write(state);
  await runtime.pendingDbWrite;
  await recordTariffAssignment(
    order.organization_id,
    refundedTariffId,
    previousTariffId,
    null,
    "Возврат доплаты за повышение тарифа",
    org.accessExpiresAt || order.access_expires_at || null
  );
  await recordSystemEvent(
    order.organization_id,
    "tariff_upgrade_refunded",
    "После полного возврата восстановлен прежний тариф организации",
    { orderId: order.id, previousTariffId: refundedTariffId, restoredTariffId: previousTariffId },
    "tbank-tariff-upgrade-refunded:" + order.id
  );
  return true;
}
async function suspendOrganizationAfterTbankRefund(organizationId, hasOtherActiveAccess) {
  if (!organizationId || hasOtherActiveAccess) return;
  const state = read(),
    org = state.organizations?.[organizationId];
  if (org && org.accessSuspensionMode !== "immediate") {
    org.accessSuspensionMode = "immediate";
    org.accessSuspendedImmediatelyAt = new Date().toISOString();
    await write(state);
    await runtime.pendingDbWrite;
  }
}
async function refreshTbankRefundStatus(orderId) {
  const found = await runtime.pgStore.pool.query(
    "SELECT id,amount,status,organization_id,payment_provider,provider_payment_id,refund_status,snapshot,access_expires_at,tariff_id FROM orders WHERE id=$1",
    [orderId]
  );
  if (!found.rowCount) return null;
  const order = found.rows[0];
  if (order.payment_provider !== "tbank" || !order.provider_payment_id) return order;
  if (order.refund_status === "refunded") {
    const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(order).catch((error) => {
      console.error("Refunded tariff restoration error:", error.message);
      return false;
    });
    if (!tariffRestored && order.organization_id) {
      const others = await runtime.pgStore.pool.query(
        "SELECT COUNT(*)::int AS count FROM orders WHERE organization_id=$1 AND id<>$2 AND status='paid' AND refund_status<>'refunded' AND access_starts_at<=NOW() AND access_expires_at>NOW()",
        [order.organization_id, order.id]
      );
      await suspendOrganizationAfterTbankRefund(order.organization_id, Number(others.rows[0]?.count || 0) > 0).catch(
        (error) => console.error("Refund access reconciliation error:", error.message)
      );
    }
    return order;
  }
  if (!["processing", "unknown"].includes(order.refund_status)) return order;
  let providerStatus = null;
  try {
    const config = tbankConfig();
    const state = await getTbankPaymentState({
      terminalKey: config.terminalKey,
      password: config.password,
      paymentId: order.provider_payment_id,
      apiUrl: config.apiUrl
    });
    providerStatus = state.status || "UNKNOWN";
    if (
      state.amount != null &&
      Number(state.amount) > 0 &&
      Number(state.amount) !== Math.round(Number(order.amount) * 100)
    )
      throw new Error(
        "Сумма GetState от Т-Банка: " +
          String(state.amount) +
          "; сумма заказа в БД: " +
          String(order.amount) +
          " ₽; ожидалось: " +
          Math.round(Number(order.amount) * 100) +
          " коп."
      );
    if (state.status === "REFUNDED") {
      const client = await runtime.pgStore.pool.connect();
      let result;
      try {
        await client.query("BEGIN");
        const locked = await client.query(
          "SELECT id,amount,status,organization_id,refund_status,snapshot,tariff_id,access_expires_at FROM orders WHERE id=$1 FOR UPDATE",
          [orderId]
        );
        if (!locked.rowCount) throw new Error("Заказ не найден");
        const current = locked.rows[0];
        result = await applyConfirmedTbankRefund(client, current, "tbank_get_state", null);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
      const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(order);
      if (!tariffRestored)
        await suspendOrganizationAfterTbankRefund(result.organizationId, result.hasOtherActiveAccess);
    } else if (state.status === "REFUNDING") {
      await runtime.pgStore.pool.query(
        "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId]
      );
    } else if (state.status === "CANCEL_CHECKING" || state.status === "REVERSING") {
      await runtime.pgStore.pool.query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Т-Банк ещё проверяет результат возврата (" + state.status + ")."]
      );
    } else if (state.status === "CONFIRMED") {
      await runtime.pgStore.pool.query(
        "UPDATE orders SET refund_status='failed',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Т-Банк сообщает CONFIRMED: полный возврат пока не подтверждён."]
      );
    } else {
      await runtime.pgStore.pool.query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Неожиданный статус Т-Банка при проверке возврата: " + providerStatus + "."]
      );
    }
  } catch (error) {
    const message = String(error.message || "Не удалось получить статус Т-Банка").slice(0, 500);
    console.error("T-Bank refund status refresh error:", message);
    await runtime.pgStore.pool
      .query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Ошибка проверки Т-Банка: " + message]
      )
      .catch((dbError) => console.error("Could not persist T-Bank refund check error:", dbError.message));
  }
  const latest = await runtime.pgStore.pool.query(
    "SELECT id,amount,status,organization_id,payment_provider,provider_payment_id,refund_status,refund_amount,refunded_at,refund_error FROM orders WHERE id=$1",
    [orderId]
  );
  return { ...(latest.rows[0] || order), provider_status: providerStatus };
}
async function processTbankNotification(notification) {
  const config = tbankConfig();
  if (!config.terminalKey || !config.password) throw new Error("T-Банк не настроен");
  if (String(notification.TerminalKey || "") !== config.terminalKey || !verifyTbankToken(notification, config.password))
    throw new Error("Invalid T-Bank notification signature");
  const status = String(notification.Status || ""),
    paymentId = String(notification.PaymentId || ""),
    providerOrderId = String(notification.OrderId || "");
  if (!paymentId || !providerOrderId) throw new Error("Missing T-Bank payment identifiers");
  const client = await runtime.pgStore.pool.connect();
  let setup = null;
  try {
    await client.query("BEGIN");
    const found = await client.query(
      "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id,access_starts_at,access_expires_at,payment_provider,provider_payment_id,provider_order_id,refund_status FROM orders WHERE payment_provider='tbank' AND (provider_order_id=$1 OR provider_payment_id=$2) FOR UPDATE",
      [providerOrderId, paymentId]
    );
    if (!found.rowCount) throw new Error("TourBoard order not found for T-Bank notification");
    const order = found.rows[0];
    if (String(order.provider_order_id) !== providerOrderId || String(order.provider_payment_id) !== paymentId)
      throw new Error("T-Bank payment identifiers do not match the order");
    if (Number(notification.Amount) !== Math.round(Number(order.amount) * 100))
      throw new Error("T-Bank payment amount does not match the order");
    const eventKey = paymentId + ":" + status;
    const inserted = await client.query(
      "INSERT INTO payment_webhook_events(id,provider,external_event_id,event_type,order_id,processing_status,payload) VALUES($1,'tbank',$2,$3,$4,'pending',$5::jsonb) ON CONFLICT(provider,external_event_id) DO NOTHING RETURNING id",
      [crypto.randomBytes(12).toString("hex"), eventKey, status, order.id, JSON.stringify(notification)]
    );
    if (!inserted.rowCount) {
      await client.query("COMMIT");
      return { duplicate: true };
    }
    let refundFinalization = null;
    if (status === "CONFIRMED" && notification.Success === true && String(notification.ErrorCode) === "0") {
      if (order.status === "pending") setup = await applyConfirmedTbankOrder(client, order);
      else if (order.status !== "paid") throw new Error("Order is not payable in its current state");
    } else if (status === "REFUNDING" && notification.Success === true && String(notification.ErrorCode) === "0") {
      if (order.status !== "paid") throw new Error("Refund notification received for an order that is not paid");
      if (order.refund_status !== "refunded")
        await client.query(
          "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1",
          [order.id]
        );
    } else if (status === "REFUNDED" && notification.Success === true && String(notification.ErrorCode) === "0") {
      if (order.status !== "paid") throw new Error("Refund confirmation received for an order that is not paid");
      refundFinalization = await applyConfirmedTbankRefund(client, order, "tbank_notification", null);
    } else if (status === "PARTIAL_REFUNDED") {
      await client.query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status<>'refunded'",
        [order.id, "Т-Банк сообщил о частичном возврате. TourBoard поддерживает только полный возврат."]
      );
    } else if (["REJECTED", "CANCELED", "CANCELLED", "REVERSED", "DEADLINE_EXPIRED"].includes(status)) {
      await client.query("UPDATE orders SET payment_url=NULL,updated_at=NOW() WHERE id=$1 AND status='pending'", [
        order.id
      ]);
    }
    await client.query(
      "UPDATE payment_webhook_events SET processing_status='processed',processed_at=NOW() WHERE provider='tbank' AND external_event_id=$1",
      [eventKey]
    );
    await client.query("COMMIT");
    if (refundFinalization) {
      const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(order).catch((error) => {
        console.error("Refunded tariff restoration error:", error.message);
        return false;
      });
      if (!tariffRestored)
        await suspendOrganizationAfterTbankRefund(
          refundFinalization.organizationId,
          refundFinalization.hasOtherActiveAccess
        ).catch((error) => console.error("Refund access suspension persistence error:", error.message));
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (setup?.setupToken) {
    try {
      await sendAccountSetupEmail(setup.setupEmail, setup.setupToken);
    } catch (error) {
      console.error("T-Bank account setup email error:", error.message);
    }
  }
  if (setup?.paymentNotice) {
    try {
      await runtime.creatorNotifications?.enqueue("payment_received", {
        organizationName: "Заказ " + setup.paymentNotice.orderId,
        details: setup.paymentNotice,
        eventKey: "payment-received:" + setup.paymentNotice.orderId
      });
    } catch (error) {
      console.error("Creator successful payment notification error:", error.message);
    }
  }
  return { ok: true };
}

module.exports = {
  tbankConfig,
  createTbankPaymentForOrder,
  applyConfirmedTbankOrder,
  applyConfirmedTbankRefund,
  restoreOrganizationTariffAfterTbankRefund,
  suspendOrganizationAfterTbankRefund,
  refreshTbankRefundStatus,
  processTbankNotification
};
