"use strict";
const ALLOWED_PERIODS = Object.freeze([1, 3, 6, 12]);
function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}
function subtractCalendarMonths(value, months) {
  const count = Number(months);
  if (!Number.isInteger(count) || !ALLOWED_PERIODS.includes(count))
    throw new Error("Период заказа должен составлять 1, 3, 6 или 12 месяцев");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Некорректная дата окончания доступа");
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - count);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString();
}
function periodPrice(tariff, months) {
  const period = Number(months);
  if (!ALLOWED_PERIODS.includes(period)) throw new Error("Неизвестный оплаченный период");
  const value = Number(tariff?.periodPrices?.[String(period)] ?? 0);
  if (!Number.isFinite(value) || value <= 0) throw new Error("Для тарифа не задана стоимость выбранного периода");
  return value;
}
function calculateUpgrade({ oldTariff, newTariff, periodMonths, startsAt, expiresAt, now = Date.now() }) {
  const start = new Date(startsAt).getTime(),
    end = new Date(expiresAt).getTime(),
    current = Number(now);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(current) || current >= end)
    throw new Error("Не удалось определить оставшийся оплаченный период");
  const oldPrice = periodPrice(oldTariff, periodMonths),
    newPrice = periodPrice(newTariff, periodMonths);
  if (newPrice <= oldPrice) throw new Error("Выбранный тариф не является более дорогим");
  const ratio = Math.max(0, Math.min(1, (end - Math.max(start, current)) / (end - start))),
    amount = Number(((newPrice - oldPrice) * ratio).toFixed(2));
  if (amount <= 0) throw new Error("Оставшегося срока недостаточно для расчёта доплаты");
  return {
    amount,
    oldPrice,
    newPrice,
    remainingRatio: ratio,
    periodMonths: Number(periodMonths),
    startsAt: new Date(start).toISOString(),
    expiresAt: new Date(end).toISOString()
  };
}
async function applyDueTariffChanges({ pool, read, write, recordTariffAssignment, recordSystemEvent }) {
  if (!pool) return 0;
  const due = await pool.query(
    "SELECT organization_id,previous_tariff_id,new_tariff_id,effective_at FROM organization_tariff_changes WHERE effective_at<=NOW() ORDER BY effective_at LIMIT 50"
  );
  let applied = 0;
  for (const item of due.rows) {
    const db = read(),
      org = db.organizations?.[item.organization_id];
    if (!org) {
      await pool.query("DELETE FROM organization_tariff_changes WHERE organization_id=$1", [item.organization_id]);
      continue;
    }
    const result = await pool.query(
      "DELETE FROM organization_tariff_changes WHERE organization_id=$1 AND new_tariff_id=$2 RETURNING organization_id",
      [item.organization_id, item.new_tariff_id]
    );
    if (!result.rowCount) continue;
    const oldId = org.tariffId || item.previous_tariff_id;
    org.tariffId = item.new_tariff_id;
    await recordTariffAssignment(
      item.organization_id,
      oldId,
      item.new_tariff_id,
      null,
      "Запланированное понижение тарифа",
      org.accessExpiresAt || item.effective_at
    );
    await write(db);
    await recordSystemEvent(
      item.organization_id,
      "tariff_downgrade_applied",
      "Запланированное понижение тарифа применено",
      { previousTariffId: oldId, newTariffId: item.new_tariff_id, effectiveAt: item.effective_at },
      "tariff-downgrade-applied:" + item.organization_id + ":" + new Date(item.effective_at).toISOString()
    );
    applied++;
  }
  return applied;
}
module.exports = {
  ALLOWED_PERIODS,
  isValidEmail,
  subtractCalendarMonths,
  periodPrice,
  calculateUpgrade,
  applyDueTariffChanges
};
