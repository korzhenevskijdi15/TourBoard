"use strict";

const assert = require("node:assert/strict");
const { validatePreferences, inQuietHours, SIGNAL_TYPES } = require("../services/messenger-preferences");
const { telegramStart, validSecret, telegramConfig } = require("../routes/messengers");
const { messengerAllowed } = require("../services/messenger-access");

async function main() {
  const preferences = {
    signalTypes: [...SIGNAL_TYPES],
    scope: "own",
    quietEnabled: true,
    quietStart: "22:00",
    quietEnd: "08:00",
    timeZone: "Europe/Moscow"
  };
  assert.deepEqual(validatePreferences(preferences, "manager"), preferences);
  assert.throws(() => validatePreferences({ ...preferences, scope: "organization" }, "manager"));
  assert.equal(validatePreferences({ ...preferences, scope: "organization" }, "admin").scope, "organization");
  assert.throws(() => validatePreferences({ ...preferences, timeZone: "invalid" }, "admin"));
  assert.throws(() => validatePreferences({ ...preferences, quietEnd: "22:00" }, "admin"));
  assert.throws(() => validatePreferences({ ...preferences, signalTypes: ["invalid"] }, "admin"));
  assert.equal(inQuietHours(preferences, new Date("2026-12-22T19:00:00Z")), true);
  assert.equal(inQuietHours(preferences, new Date("2026-12-23T04:59:00Z")), true);
  assert.equal(inQuietHours(preferences, new Date("2026-12-23T05:00:00Z")), false);
  assert.equal(inQuietHours({ ...preferences, quietEnabled: false }, new Date("2026-12-22T20:00:00Z")), false);
  assert.equal(
    inQuietHours({ ...preferences, quietStart: "09:00", quietEnd: "17:00" }, new Date("2026-12-22T09:00:00Z")),
    true
  );
  const secret = "a".repeat(32);
  assert.equal(validSecret(secret, secret), true);
  assert.equal(validSecret(secret, "b".repeat(32)), false);
  assert.equal(validSecret(secret, undefined), false);
  assert.equal(telegramConfig({}), null);
  const token = "x".repeat(43);
  const message = { chat: { type: "private", id: 123 }, from: { id: 123, is_bot: false }, text: "/start " + token };
  assert.deepEqual(telegramStart({ message }), { chatId: "123", token });
  assert.equal(telegramStart({ message: { ...message, chat: { type: "group", id: 123 } } }), null);
  assert.equal(telegramStart({ message: { ...message, from: { id: 999, is_bot: false } } }), null);
  const failPool = {
    query: async () => {
      throw Error("Unexpected query");
    }
  };
  assert.equal(await messengerAllowed(failPool, () => ({ users: {} }), "missing", "org", "telegram"), false);
  assert.equal(await messengerAllowed(failPool, () => ({}), "u", "org", "unknown"), false);
  console.log("Messenger preferences and security tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
