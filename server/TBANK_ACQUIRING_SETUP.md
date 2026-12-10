# T-Bank internet acquiring setup

TourBoard uses the T-Bank hosted payment form. Card data is entered on T-Bank's payment page; TourBoard stores only the order, provider payment ID, and payment URL.

## Server environment

Set these variables in the server's private environment (for this deployment, the server reads `server/.env`; never commit that file):

- `TBANK_TERMINAL_KEY` — terminal identifier.
- `TBANK_TERMINAL_PASSWORD` — terminal password. Keep secret.
- `TBANK_RECEIPT_TAXATION` and `TBANK_RECEIPT_TAX` — set these only when an online cash register is connected and T-Bank requires a receipt. Choose the taxation and VAT values confirmed for the merchant; TourBoard intentionally does not guess them. Receipt line is sent as a TourBoard service.
- `TBANK_API_URL` — API endpoint. The safe default is `https://rest-api-test.tinkoff.ru/v2/Init` for a regular test-environment terminal; the VPS IP must be allowlisted by T-Bank. For a terminal whose key has the `DEMO` suffix use `https://securepay.tinkoff.ru/v2/Init`. For a live terminal use `https://securepay.tinkoff.ru/v2/Init`.
- `TBANK_NOTIFICATION_URL` — `https://tourboard.online/api/payments/tbank/notification` (this is also the default).
- `TBANK_SUCCESS_URL` — optional, defaults to `https://tourboard.online/payment-result`.
- `TBANK_FAIL_URL` — optional, defaults to `https://tourboard.online/payment-result`.

Restart the TourBoard service after changing environment variables.

## T-Bank terminal settings

Use **Готовая платёжная форма от Т-Банка** (bank-hosted payment form), not **Своя платёжная форма**. The latter requires PCI DSS certification if accepting card payments and storing/processing card data on merchant servers. TourBoard redirects customers to the PaymentURL returned by Init, so card data stays with T-Bank.

- Integration: universal / API.
- Notifications: HTTP(S).
- Notification URL: `https://tourboard.online/api/payments/tbank/notification`.
- Payment capture: one-stage / debit after payment. TourBoard sends `PayType=O` and activates access only after `CONFIRMED`.
- Success and error pages may remain the T-Bank defaults; Init sends TourBoard's payment-result URL for each order.

## Payment flow

1. TourBoard creates an internal pending order.
2. The server calls T-Bank `/v2/Init`, signs the request with the terminal password, and saves `PaymentId`, provider OrderId, and PaymentURL.
3. The browser redirects to PaymentURL.
4. T-Bank sends signed HTTP notification to the configured endpoint.
5. TourBoard verifies TerminalKey, signature, order identifiers, and amount. Only `Success=true` + `Status=CONFIRMED` marks the order paid and provisions access.
6. Repeated notifications are deduplicated by provider + PaymentId + status.

## Test environment

T-Bank requires the VPS public IP to be added to the test-environment allowlist before requests to `rest-api-test.tinkoff.ru` will work. Ask T-Bank support to allowlist the VPS IP and specify the test API host.

A test terminal with a `DEMO` suffix uses the production API host for the bank's test scenarios; a regular test-environment terminal uses `rest-api-test.tinkoff.ru`. Confirm which terminal type was issued before setting `TBANK_API_URL`.

## Before live payments

Confirm the online cash register / fiscal receipt settings with T-Bank and configure the required receipt fields and taxation values before accepting real payments. TourBoard currently does not guess the merchant's taxation regime or VAT rate.
