"use strict";

const ALLOWED_RENEWAL_PERIODS = Object.freeze([1, 3, 6, 12]);
function normalizeRenewalPeriod(value) {
  const period = Number(value);
  if (!ALLOWED_RENEWAL_PERIODS.includes(period)) throw new Error('Выберите период 1, 3, 6 или 12 месяцев');
  return period;
}
function renewalPrice(periodPrices, periodMonths) {
  const period = normalizeRenewalPeriod(periodMonths);
  const price = Number(periodPrices?.[String(period)] ?? 0);
  if (!Number.isFinite(price) || price <= 0) throw new Error('Для выбранного периода не задана положительная стоимость');
  return Number(price.toFixed(2));
}
function renewalIdempotencyKey(organizationId, nextChargeAt) {
  if (!organizationId || !nextChargeAt || Number.isNaN(new Date(nextChargeAt).getTime())) throw new Error('Для продления не хватает организации или даты');
  return 'auto-renew:' + String(organizationId) + ':' + new Date(nextChargeAt).toISOString();
}
function priceChangeNotice(tariffName, periodMonths, previousPrice, currentPrice) {
  const period = normalizeRenewalPeriod(periodMonths), previous = Number(previousPrice), current = Number(currentPrice);
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === current) return null;
  return {
    title: 'Изменилась стоимость автопродления',
    body: 'Стоимость тарифа «' + String(tariffName || 'Тариф') + '» за период ' + period + ' мес. изменилась: ранее ' + previous.toFixed(2) + ' ₽, теперь ' + current.toFixed(2) + ' ₽. Новая цена будет применена при следующем продлении.',
    payload: { periodMonths: period, previousPrice: previous, currentPrice: current }
  };
}
module.exports = { ALLOWED_RENEWAL_PERIODS, normalizeRenewalPeriod, renewalPrice, renewalIdempotencyKey, priceChangeNotice };
