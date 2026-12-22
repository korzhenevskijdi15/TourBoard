"use strict";

const assert = require("node:assert/strict");
const { createMaxTransport } = require("../services/messenger-max");
const { maxStart, maxConfig, createMessengerRoutes } = require("../routes/messengers");

async function main() {
  const token = "test-token";
  const payload = "a".repeat(43);
  const event = { update_type: "bot_started", user: { user_id: 123, is_bot: false }, payload };
  assert.deepEqual(maxStart(event), { chatId: "123", token: payload });
  assert.equal(maxStart({ ...event, update_type: "message_created" }), null);
  assert.equal(maxStart({ ...event, user: { user_id: 123, is_bot: true } }), null);
  assert.equal(maxStart({ ...event, payload: "bad" }), null);
  assert.equal(maxStart({ ...event, user: { user_id: Number.MAX_SAFE_INTEGER + 1, is_bot: false } }), null);
  assert.equal(maxConfig({}), null);
  assert.ok(maxConfig({ MAX_BOT_TOKEN: token, MAX_BOT_USERNAME: "test_bot", MAX_WEBHOOK_SECRET: "a".repeat(32) }));
  const transport = createMaxTransport({
    token,
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://platform-api2.max.ru/messages?user_id=123");
      assert.equal(options.headers.Authorization, token);
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), { text: "Test", disable_link_preview: true });
      return { ok: true, status: 200, json: async () => ({ message: { body: { mid: "mid.test" } } }) };
    }
  });
  assert.deepEqual(await transport.send({ chatId: "123", text: "Test" }), { status: "sent", messageId: "mid.test" });
  await assert.rejects(transport.send({ chatId: "-123", text: "Test" }));
  const buttons = [
    { text: "Открыть подборку", url: "https://example.test/c/tour" },
    { text: "Открыть карточку клиента", url: "https://example.test/crm#client/client" }
  ];
  const withButtons = createMaxTransport({
    token,
    fetchImpl: async (url, options) => {
      assert.deepEqual(JSON.parse(options.body), {
        text: "Test",
        disable_link_preview: true,
        attachments: [
          { type: "inline_keyboard", payload: { buttons: buttons.map((button) => [{ type: "link", ...button }]) } }
        ]
      });
      return { ok: true, status: 200, json: async () => ({ message: { body: { mid: "mid.buttons" } } }) };
    }
  });
  assert.deepEqual(await withButtons.send({ chatId: "123", text: "Test", buttons }), {
    status: "sent",
    messageId: "mid.buttons"
  });
  const failed = createMaxTransport({
    token,
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) })
  });
  assert.deepEqual(await failed.send({ chatId: "123", text: "Test" }), { status: "failed", reason: "max_403" });
  const limited = createMaxTransport({
    token,
    fetchImpl: async () => ({ ok: false, status: 429, headers: { get: () => "15" }, json: async () => ({}) })
  });
  assert.equal((await limited.send({ chatId: "123", text: "Test" })).retryAfter, 15);
  const route = createMessengerRoutes({
    send: (res, status, data) => ({ status, data }),
    body: async () => {
      throw Error("Unauthenticated body must not be read");
    }
  });
  const denied = await route(
    { method: "POST", headers: {} },
    {},
    new URL("https://example.test/api/messengers/max/webhook")
  );
  assert.equal(denied.status, 403);
  console.log("MAX messenger tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
