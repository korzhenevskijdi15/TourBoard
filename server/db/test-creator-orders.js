"use strict";
const { compactSource } = require("./source-text");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
function main() {
  const root = path.join(__dirname, "..");
  const server = compactSource(path.join(root, "server.js"));
  const page = fs.readFileSync(path.join(root, "public/cabinet.html"), "utf8");
  assert.doesNotThrow(() => new vm.Script(server), "Server script must remain valid JavaScript");
  const client = compactSource(path.join(root, "public/cabinet.js"));
  const style = fs.readFileSync(path.join(root, "public/expressive-cabinet.css"), "utf8");
  assert.doesNotThrow(() => new vm.Script(client), "Cabinet script must remain valid JavaScript");
  assert.match(server, /u\.pathname===["\']\/api\/creator\/orders["\']/);
  assert.match(server, /user\.role!==["\']creator["\']/);
  assert.match(server, /FROM orders/);
  assert.match(server, /FROM order_status_history/);
  assert.match(server, /INSERT INTO order_status_history/);
  assert.match(server, /creator_manual/);
  assert.match(
    server,
    /DELETE FROM organization_tariff_changes WHERE organization_id=\$1 RETURNING previous_tariff_id,new_tariff_id,effective_at"\s*,\s*\[orgId\]/
  );
  assert.match(server, /if\(!isValidEmail\(email\)\)/);
  assert.match(server, /paidPeriodMonths:periodMonths/);
  assert.match(server, /accessStartsAt,paidPeriodMonths/);
  assert.match(server, /period=Number\(org\.paidPeriodMonths\|\|input\.periodMonths\)/);
  assert.match(server, /subtractCalendarMonths\(paidExpiresAt,period\)/);
  assert.match(client, /Исходный оплаченный период/);
  assert.match(client, /name="periodMonths" required/);
  assert.match(page, /id="organizationCreatePeriodField"/);
  assert.match(page, /id="newUserPeriodField"/);
  assert.match(server, /setInterval\(\(\)=>applyDueTariffChanges/);
  assert.match(server, /account_setup_tokens/);
  assert.match(server, /buyer_email/);
  assert.match(server, /snapshot->>\'tariffName\'/);
  assert.match(server, /ORDER BY created_at DESC,id DESC/);
  assert.match(page, /id="creatorOrdersTab"/);
  assert.match(page, /id="creatorOrdersPanel"/);
  assert.match(page, /id="creatorOrderDetailPanel"/);
  assert.match(page, /id="notificationsBell"/);
  assert.doesNotMatch(page, /id="notificationReviewTab"/);
  assert.match(page, /id="creatorOrderSearch"/);
  assert.match(page, /id="creatorOrderStatus"/);
  assert.match(client, /fetch\(["\']\/api\/creator\/orders\?/);
  assert.match(client, /Ожидает оплаты/);
  assert.match(client, /Условия заказа на момент оформления/);
  assert.match(client, /loadCreatorOrderDetail/);
  assert.match(client, /item\.refund_status==="refunded"\?"refunded":item\.status/);
  assert.match(client, /target\.hidden=true;target\.replaceChildren\(\)/);
  assert.match(client, /data-order-confirm/);
  assert.match(client, /data-order-resend-setup/);
  assert.match(client, /История статусов/);
  assert.match(style, /creator-order-status-refunded/);
  assert.match(client, /refunded:"Возвращён"/);
  assert.match(server, /restoreOrganizationTariffAfterTbankRefund/);
  assert.match(server, /snapshot\.previousTariffId/);
  assert.match(server, /payment-received:/);
  assert.match(server, /paymentNotice:\{orderId:order\.id,buyerEmail,tariffName:snapshot\.tariffName/);
  assert.match(page, /id="creatorNotifyPaymentReceived"/);
  assert.match(client, /creatorNotifyPaymentReceived/);
  assert.ok(server.includes("refund$"), "The creator refund route must be registered");
  assert.match(server, /cancelTbankPayment/);
  assert.match(server, /refund_status='refunded'/);
  assert.match(server, /tbank_refund/);
  assert.match(client, /data-order-refund/);
  assert.match(client, /Полный возврат средств/);
  assert.match(page, /id="creatorOrdersPanel"/);
  console.log(
    "Creator orders tests passed: creator-only order APIs, manual confirmation, full T-Bank refund controls, one-time account setup, searchable order list, and cabinet script syntax."
  );
}
main();
