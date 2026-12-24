/* Pure helpers for the unsaved payment preview. The server remains authoritative. */
(function () {
  "use strict";

  function parseRubles(value) {
    const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value ?? "").trim());
    if (!m) return null;
    const amount = Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0"));
    return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
  }

  function amountForInput(kopecks) {
    if (!Number.isSafeInteger(kopecks) || kopecks <= 0) return "";
    const remainder = kopecks % 100;
    return String(Math.floor(kopecks / 100)) + (remainder ? "." + String(remainder).padStart(2, "0") : "");
  }

  function integerOrNull(value) {
    return Number.isSafeInteger(value) ? value : null;
  }

  function paymentPreview(finance, direction, amount) {
    const operator = direction === "agency_to_operator" || direction === "operator_to_agency";
    const refund = direction === "agency_to_customer" || direction === "operator_to_agency";
    if (!["customer_to_agency", "agency_to_customer", "agency_to_operator", "operator_to_agency"].includes(direction))
      return { shortcut: null, forecast: null, error: null, operator, refund, closed: false };
    const closed = operator && finance?.operatorSettlement?.closed === true;
    const permitted = finance?.paymentPermissions?.[direction] === true;
    const flow = operator ? finance?.operator : finance?.customer;
    const balance = integerOrNull(flow?.balance);
    const paid = integerOrNull(flow?.netPaid);
    const shortcut = permitted && !refund && !closed && balance > 0 ? balance : null;
    const state = { shortcut, forecast: null, error: null, operator, refund, closed };
    if (!permitted || amount == null || !Number.isSafeInteger(amount) || amount <= 0 || paid == null) return state;
    if (refund && amount > paid) return { ...state, error: "Возврат превышает фактически полученную сумму." };
    // A payment into a closed operator settlement explicitly reopens it; the final calculation can change.
    if (closed) return state;
    const delta = refund ? -amount : amount;
    const nextPaid = paid + delta;
    const nextBalance = balance == null ? null : balance - delta;
    if (!Number.isSafeInteger(nextPaid) || (nextBalance != null && !Number.isSafeInteger(nextBalance)))
      return { ...state, error: "Слишком большая сумма платежа." };
    return { ...state, forecast: { netPaid: nextPaid, balance: nextBalance } };
  }

  const helpers = { parseRubles, amountForInput, paymentPreview };
  if (typeof module !== "undefined" && module.exports) module.exports = helpers;
  else window.TBCrmPaymentPreview = helpers;
})();
