"use strict";

const ALLOWED_RENEWAL_PERIODS = Object.freeze([1, 3, 6, 12]);
function normalizeRenewalPeriod(value) {
  const period = Number(value);
  if (!ALLOWED_RENEWAL_PERIODS.includes(period)) throw new Error("Выберите период 1, 3, 6 или 12 месяцев");
  return period;
}
function renewalPrice(periodPrices, periodMonths) {
  const period = normalizeRenewalPeriod(periodMonths);
  const price = Number(periodPrices?.[String(period)] ?? 0);
  if (!Number.isFinite(price) || price <= 0)
    throw new Error("Для выбранного периода не задана положительная стоимость");
  return Number(price.toFixed(2));
}
function renewalIdempotencyKey(organizationId, nextChargeAt) {
  if (!organizationId || !nextChargeAt || Number.isNaN(new Date(nextChargeAt).getTime()))
    throw new Error("Для продления не хватает организации или даты");
  return "auto-renew:" + String(organizationId) + ":" + new Date(nextChargeAt).toISOString();
}
function priceChangeNotice(tariffName, periodMonths, previousPrice, currentPrice) {
  const period = normalizeRenewalPeriod(periodMonths),
    previous = Number(previousPrice),
    current = Number(currentPrice);
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === current) return null;
  return {
    title: "Изменилась стоимость автопродления",
    body:
      "Стоимость тарифа «" +
      String(tariffName || "Тариф") +
      "» за период " +
      period +
      " мес. изменилась: ранее " +
      previous.toFixed(2) +
      " ₽, теперь " +
      current.toFixed(2) +
      " ₽. Новая цена будет применена при следующем продлении.",
    payload: { periodMonths: period, previousPrice: previous, currentPrice: current }
  };
}

async function prepareDueRenewalOrders({
  pool,
  createOrderSnapshot,
  recordSystemEvent,
  now = () => Date.now(),
  randomBytes = require("node:crypto").randomBytes
}) {
  if (!pool || typeof createOrderSnapshot !== "function")
    throw new Error("Auto-renewal processor requires pool and createOrderSnapshot");
  const client = await pool.connect();
  let created = 0;
  try {
    await client.query("BEGIN");
    const due = await client.query(
      "SELECT ar.organization_id,ar.tariff_id,ar.period_months,ar.next_charge_at,t.name,t.monthly_price,t.period_prices,t.user_limit,t.available_templates,t.analytics_level,u.payload AS admin_payload,o.payload AS organization_payload FROM organization_auto_renewals ar JOIN tariffs t ON t.id=ar.tariff_id JOIN users u ON u.id=ar.organization_id AND u.role='admin' JOIN organizations o ON o.id=ar.organization_id WHERE ar.enabled=TRUE AND ar.status='active' AND ar.next_charge_at<=NOW() AND t.status='active' ORDER BY ar.next_charge_at LIMIT 20 FOR UPDATE OF ar SKIP LOCKED"
    );
    for (const item of due.rows) {
      const periodMonths = normalizeRenewalPeriod(item.period_months);
      const prices = item.period_prices || {};
      const amount = renewalPrice(prices, periodMonths);
      const scheduledFor = new Date(item.next_charge_at).toISOString();
      const idempotencyKey = renewalIdempotencyKey(item.organization_id, scheduledFor);
      const admin = item.admin_payload || {};
      const settings = (item.organization_payload || {}).settings || {};
      const buyerEmail = String(settings.email || admin.username || "")
        .trim()
        .toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) {
        await client.query(
          "UPDATE organization_auto_renewals SET status='paused',next_charge_at=NULL,updated_at=NOW() WHERE organization_id=$1",
          [item.organization_id]
        );
        const noticeId = randomBytes(12).toString("hex");
        await client.query(
          "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload,notification_key) VALUES($1,$2,'auto_renewal_billing_email_missing','Укажите Email для продления','Автопродление приостановлено: в настройках организации не указан корректный Email. Укажите Email и включите автопродление заново.',$3::jsonb,$4) ON CONFLICT(notification_key) DO NOTHING",
          [
            noticeId,
            item.organization_id,
            JSON.stringify({ tariffId: item.tariff_id }),
            "auto-renew-email-missing:" + item.organization_id + ":" + scheduledFor
          ]
        );
        continue;
      }
      const snapshot = createOrderSnapshot(
        {
          id: item.tariff_id,
          name: item.name,
          monthlyPrice: Number(item.monthly_price),
          periodPrices: prices,
          userLimit: item.user_limit,
          availableTemplates: item.available_templates || [],
          analyticsLevel: item.analytics_level
        },
        periodMonths,
        new Date(now()).toISOString()
      );
      const orderId = "order_" + randomBytes(12).toString("hex");
      const inserted = await client.query(
        "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id) VALUES($1,$2,$3,$4,$5,'auto_renew',$6,'pending',$7::jsonb,$8) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id",
        [
          orderId,
          idempotencyKey,
          buyerEmail,
          item.tariff_id,
          periodMonths,
          amount,
          JSON.stringify({
            ...snapshot,
            paymentType: "auto_renew",
            orderPurpose: "auto_renewal",
            organizationId: item.organization_id,
            scheduledFor
          }),
          item.organization_id
        ]
      );
      if (!inserted.rowCount) continue;
      await client.query(
        "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment) VALUES($1,$2,NULL,'pending','auto_renewal','Подготовлен заказ автопродления; ожидает подключения платёжного провайдера')",
        [randomBytes(12).toString("hex"), orderId]
      );
      await client.query(
        "UPDATE organization_auto_renewals SET status='awaiting_payment',next_charge_at=NULL,pending_order_id=$2,last_price=$3,updated_at=NOW() WHERE organization_id=$1",
        [item.organization_id, orderId, amount]
      );
      const notificationId = randomBytes(12).toString("hex");
      const body =
        "Подготовлен заказ на " +
        periodMonths +
        " мес. на сумму " +
        amount.toFixed(2) +
        " ₽. Заказ ожидает подключения онлайн-оплаты; списание не выполнялось.";
      await client.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload,notification_key) VALUES($1,$2,'auto_renewal_order_created','Подготовлен заказ продления тарифа',$3,$4::jsonb,$5) ON CONFLICT(notification_key) DO NOTHING",
        [
          notificationId,
          item.organization_id,
          body,
          JSON.stringify({ orderId, amount, periodMonths, scheduledFor }),
          "auto-renewal-order:" + orderId
        ]
      );
      if (recordSystemEvent)
        await recordSystemEvent(
          item.organization_id,
          "auto_renewal_order_created",
          "Подготовлен заказ автопродления на " + periodMonths + " мес.",
          { orderId, amount, periodMonths, scheduledFor },
          "auto-renewal-order-created:" + orderId
        );
      created++;
    }
    await client.query("COMMIT");
    return created;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
module.exports = {
  ALLOWED_RENEWAL_PERIODS,
  normalizeRenewalPeriod,
  renewalPrice,
  renewalIdempotencyKey,
  priceChangeNotice,
  prepareDueRenewalOrders
};
