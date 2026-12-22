"use strict";

const assert = require("node:assert/strict");
const { createTelegramTransport } = require("../services/messenger-telegram");
const { buildMessengerButtons } = require("../services/messenger-queue");

async function main() {
  const token = "123456:test_token";
  let request;
  const make = (status, json) =>
    createTelegramTransport({
      token,
      fetchImpl: async (url, options) => {
        request = { url, options };
        return { ok: status === 200, status, json: async () => json };
      }
    });
  const input = { chatId: "12345", text: "Клиент открыл подборку" };
  assert.deepEqual(await make(200, { ok: true, result: { message_id: 7 } }).send(input), {
    status: "sent",
    messageId: "7"
  });
  assert.equal(request.url, "https://api.telegram.org/bot123456:test_token/sendMessage");
  assert.deepEqual(JSON.parse(request.options.body), {
    chat_id: "12345",
    text: input.text,
    link_preview_options: { is_disabled: true }
  });
  assert.equal(request.options.redirect, "error");
  const buttons = buildMessengerButtons("https://example.test", { client_id: "client/1", collection_id: "tour/1" });
  assert.deepEqual(buttons, [
    { text: "Открыть подборку", url: "https://example.test/c/tour%2F1" },
    { text: "Открыть карточку клиента", url: "https://example.test/crm#client/client%2F1" }
  ]);
  assert.deepEqual(buildMessengerButtons("https://example.test", {}), []);
  await make(200, { ok: true, result: { message_id: 8 } }).send({ ...input, buttons });
  assert.deepEqual(JSON.parse(request.options.body).reply_markup, { inline_keyboard: buttons.map((b) => [b]) });
  assert.deepEqual(await make(429, { error_code: 429, parameters: { retry_after: 12 } }).send(input), {
    status: "retry",
    retryAfter: 12,
    reason: "rate_limit"
  });
  assert.deepEqual(await make(403, { error_code: 403 }).send(input), {
    status: "failed",
    reason: "telegram_403"
  });
  assert.equal((await make(500, {}).send(input)).status, "unknown");
  const broken = createTelegramTransport({
    token,
    fetchImpl: async () => {
      throw new Error(token);
    }
  });
  assert.deepEqual(await broken.send(input), { status: "unknown", reason: "transport_error" });
  await assert.rejects(broken.send({ ...input, chatId: "-123" }));
  await assert.rejects(broken.send({ ...input, text: "" }));
  assert.throws(() => createTelegramTransport({ token: "" }));
  console.log("Telegram transport tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
