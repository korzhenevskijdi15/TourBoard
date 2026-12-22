"use strict";

const crypto = require("node:crypto");
const { NOT_HANDLED } = require("./not-handled");
const { issueLinkToken, consumeLinkToken, disconnect } = require("../services/messenger-connections");
const { messengerAllowed } = require("../services/messenger-access");
const { getPreferences, savePreferences, validatePreferences } = require("../services/messenger-preferences");
const { createTelegramTransport } = require("../services/messenger-telegram");
const { organizationIdForCrm } = require("../crm/access");

function validSecret(expected, supplied) {
  if (typeof expected !== "string" || expected.length < 32 || typeof supplied !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function telegramStart(update) {
  const message = update?.message;
  if (message?.chat?.type !== "private" || message.from?.is_bot !== false) return null;
  const chatId = String(message.chat.id);
  if (!/^[1-9]\d{0,19}$/.test(chatId) || String(message.from.id) !== chatId) return null;
  const match = /^\/start ([A-Za-z0-9_-]{43})$/.exec(message.text || "");
  return match ? { chatId, token: match[1] } : null;
}

function telegramConfig(env = process.env) {
  const token = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const username = String(env.TELEGRAM_BOT_USERNAME || "").trim();
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || "").trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) return null;
  if (!/^[A-Za-z0-9_]{5,32}$/.test(username) || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return null;
  return { token, username, secret };
}

function createMessengerRoutes(context) {
  return async function handleMessengerRoute(req, res, u) {
    const { body, pgStore, read, requireUser, send } = context;
    const path = u.pathname;
    const webhook = path === "/api/messengers/telegram/webhook";
    if (
      !webhook &&
      ![
        "/api/messengers/telegram",
        "/api/messengers/telegram/link",
        "/api/messengers/telegram/disconnect",
        "/api/messengers/telegram/test",
        "/api/messengers/preferences",
        "/api/creator/messengers"
      ].includes(path)
    ) {
      return NOT_HANDLED;
    }
    const config = telegramConfig();
    if (webhook) {
      if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
      if (!config || !validSecret(config.secret, req.headers["x-telegram-bot-api-secret-token"])) {
        return send(res, 403, { error: "Forbidden" });
      }
      const start = telegramStart(await body(req));
      if (!start) return send(res, 200, { ok: true });
      const linked = await consumeLinkToken(pgStore.pool, {
        ...start,
        provider: "telegram",
        authorize: (userId, organizationId) => messengerAllowed(pgStore.pool, read, userId, organizationId, "telegram")
      });
      if (linked) {
        await createTelegramTransport(config).send({
          chatId: start.chatId,
          text: "TourBoard: Telegram подключён. Управлять уведомлениями можно в личном кабинете."
        });
      }
      return send(res, 200, { ok: true });
    }
    const user = requireUser(req, res);
    if (!user) return;
    if (path === "/api/creator/messengers") {
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      if (req.method === "GET") {
        const result = await pgStore.pool.query(
          `SELECT p.provider,p.enabled,
            (SELECT COUNT(*)::int FROM messenger_connections c WHERE c.provider=p.provider AND c.enabled) AS connected,
            (SELECT COUNT(*)::int FROM messenger_outbox o WHERE o.provider=p.provider AND o.status='sent' AND o.sent_at>=NOW()-INTERVAL '24 hours') AS sent,
            (SELECT COUNT(*)::int FROM messenger_outbox o WHERE o.provider=p.provider AND o.status IN ('failed','unknown') AND o.created_at>=NOW()-INTERVAL '24 hours') AS errors
           FROM messenger_platform_settings p ORDER BY p.provider`
        );
        return send(res, 200, {
          providers: result.rows.map((row) => ({
            ...row,
            configured: row.provider === "telegram" && !!config
          }))
        });
      }
      if (req.method === "POST") {
        const input = await body(req);
        if (!["telegram", "max"].includes(input?.provider) || typeof input.enabled !== "boolean")
          return send(res, 400, { error: "Некорректные параметры интеграции" });
        if (input.enabled && (input.provider !== "telegram" || !config))
          return send(res, 409, { error: "Сначала настройте бота на сервере" });
        const client = await pgStore.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            "UPDATE messenger_platform_settings SET enabled=$2,updated_at=NOW() WHERE provider=$1 AND enabled<>$2",
            [input.provider, input.enabled]
          );
          if (!input.enabled) {
            await client.query("DELETE FROM messenger_link_tokens WHERE provider=$1", [input.provider]);
            await client.query(
              "UPDATE messenger_outbox SET status='cancelled',last_error='platform_disabled' WHERE provider=$1 AND status='pending'",
              [input.provider]
            );
          }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: "Method not allowed" });
    }
    const organizationId = organizationIdForCrm(user);
    if (!organizationId) return send(res, 403, { error: "Недоступно для этой роли" });
    const args = { userId: user.id, organizationId, provider: "telegram" };
    if (path === "/api/messengers/preferences") {
      const account = { ...args, role: user.role };
      if (req.method === "GET") return send(res, 200, await getPreferences(pgStore.pool, account));
      if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
      let input;
      try {
        input = validatePreferences(await body(req), user.role);
      } catch (error) {
        return send(res, 400, { error: error.message });
      }
      return send(res, 200, await savePreferences(pgStore.pool, account, input));
    }
    if (path.endsWith("/disconnect") && req.method === "POST") {
      await disconnect(pgStore.pool, args);
      return send(res, 200, { ok: true });
    }
    if (path === "/api/messengers/telegram" && req.method === "GET") {
      const current = await pgStore.pool.query(
        "SELECT enabled,connected_at FROM messenger_connections WHERE user_id=$1 AND organization_id=$2 AND provider='telegram'",
        [user.id, organizationId]
      );
      return send(res, 200, {
        available: !!config && (await messengerAllowed(pgStore.pool, read, user.id, organizationId, "telegram")),
        connected: current.rowCount > 0,
        connectedAt: current.rows[0]?.connected_at || null
      });
    }
    if (!config || !(await messengerAllowed(pgStore.pool, read, user.id, organizationId, "telegram"))) {
      return send(res, 403, { error: "Уведомления недоступны" });
    }
    if (path.endsWith("/link") && req.method === "POST") {
      const token = await issueLinkToken(pgStore.pool, args);
      return send(res, 200, { url: "https://t.me/" + config.username + "?start=" + token });
    }
    if (path.endsWith("/test") && req.method === "POST") {
      // Rate-limit test messages atomically in PostgreSQL.
      const current = await pgStore.pool.query(
        `UPDATE messenger_connections SET last_test_at=NOW()
         WHERE user_id=$1 AND organization_id=$2 AND provider='telegram' AND enabled
           AND (last_test_at IS NULL OR last_test_at<NOW()-INTERVAL '1 minute') RETURNING chat_id`,
        [user.id, organizationId]
      );
      if (!current.rowCount) return send(res, 409, { error: "Подключите Telegram или повторите через минуту" });
      const result = await createTelegramTransport(config).send({
        chatId: current.rows[0].chat_id,
        text: "TourBoard: тестовое уведомление."
      });
      return send(res, 200, { status: result.status });
    }
    return send(res, 405, { error: "Method not allowed" });
  };
}

module.exports = { createMessengerRoutes, validSecret, telegramStart, telegramConfig };
