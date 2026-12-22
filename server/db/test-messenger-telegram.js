"use strict";

const assert = require("node:assert/strict");
const { createTelegramTransport } = require("../services/messenger-telegram");
const { buildMessengerButtons } = require("../services/messenger-queue");
const { telegramConfig } = require("../routes/messengers");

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
  const proxy = createTelegramTransport({
    token,
    apiBase: "http://127.0.0.1:8081",
    fetchImpl: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:8081/bot123456:test_token/sendMessage");
      assert.equal(options.redirect, "error");
      assert.deepEqual(JSON.parse(options.body).reply_markup, { inline_keyboard: buttons.map((b) => [b]) });
      return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 9 } }) };
    }
  });
  assert.equal((await proxy.send({ ...input, buttons })).status, "sent");
  assert.throws(() => createTelegramTransport({ token, apiBase: "http://example.test" }));
  const env = {
    TELEGRAM_BOT_TOKEN: token,
    TELEGRAM_BOT_USERNAME: "test_bot",
    TELEGRAM_WEBHOOK_SECRET: "a".repeat(32)
  };
  assert.equal(telegramConfig(env).apiBase, "https://api.telegram.org");
  assert.equal(
    telegramConfig({ ...env, TELEGRAM_API_BASE_URL: "http://127.0.0.1:8081" }).apiBase,
    "http://127.0.0.1:8081"
  );
  assert.equal(telegramConfig({ ...env, TELEGRAM_API_BASE_URL: "http://example.test" }), null);
  console.log("Telegram transport tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
