"use strict";

const crypto = require("node:crypto");
const { NOT_HANDLED } = require("./not-handled");
const { issueLinkToken, consumeLinkToken, disconnect } = require("../services/messenger-connections");
const { messengerAllowed, messengerMode, accountSignalTypes } = require("../services/messenger-access");
const { getPreferences, savePreferences, validatePreferences } = require("../services/messenger-preferences");
const { createTelegramTransport } = require("../services/messenger-telegram");
const { createMaxTransport } = require("../services/messenger-max");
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
  const apiBase = String(env.TELEGRAM_API_BASE_URL || "https://api.telegram.org").trim();
  if (!["https://api.telegram.org", "http://127.0.0.1:8081"].includes(apiBase)) return null;
  return { token, username, secret, apiBase };
}

function maxConfig(env = process.env) {
  const token = String(env.MAX_BOT_TOKEN || "").trim();
  const username = String(env.MAX_BOT_USERNAME || "").trim();
  const secret = String(env.MAX_WEBHOOK_SECRET || "").trim();
  if (!token || /\s/.test(token)) return null;
  if (!/^[A-Za-z0-9_]{3,64}$/.test(username) || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return null;
  return { token, username, secret };
}

function maxStart(update) {
  if (update?.update_type !== "bot_started" || update.user?.is_bot !== false) return null;
  const id = update.user.user_id;
  if (typeof id === "number" && !Number.isSafeInteger(id)) return null;
  const chatId = String(id);
  if (!/^[1-9]\d{0,19}$/.test(chatId) || typeof update.payload !== "string") return null;
  return /^[A-Za-z0-9_-]{43}$/.test(update.payload) ? { chatId, token: update.payload } : null;
}

function createMessengerRoutes(context) {
  return async function handleMessengerRoute(req, res, u) {
    const { body, pgStore, read, requireUser, send } = context;
    const path = u.pathname;
    const match = /^\/api\/messengers\/(telegram|max)(?:\/(webhook|link|disconnect|test))?$/.exec(path);
    const provider = match?.[1];
    const action = match?.[2];
    const webhook = action === "webhook";
    if (!match && !["/api/messengers/preferences", "/api/creator/messengers"].includes(path)) return NOT_HANDLED;
    const configs = { telegram: telegramConfig(), max: maxConfig() };
    const config = configs[provider];
    const transport = provider === "max" ? createMaxTransport : createTelegramTransport;
    const providerName = provider === "max" ? "MAX" : "Telegram";
    if (webhook) {
      if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
      if (
        !config ||
        !validSecret(
          config.secret,
          req.headers[provider === "max" ? "x-max-bot-api-secret" : "x-telegram-bot-api-secret-token"]
        )
      ) {
        return send(res, 403, { error: "Forbidden" });
      }
      const start = (provider === "max" ? maxStart : telegramStart)(await body(req));
      if (!start) return send(res, 200, { ok: true });
      const linked = await consumeLinkToken(pgStore.pool, {
        ...start,
        provider,
        authorize: (userId, organizationId) => messengerAllowed(pgStore.pool, read, userId, organizationId, provider)
      });
      if (linked) {
        await transport(config).send({
          chatId: start.chatId,
          text: "TourBoard: " + providerName + " подключён. Управлять уведомлениями можно в личном кабинете."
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
            configured: !!configs[row.provider]
          }))
        });
      }
      if (req.method === "POST") {
        const input = await body(req);
        if (!["telegram", "max"].includes(input?.provider) || typeof input.enabled !== "boolean")
          return send(res, 400, { error: "Некорректные параметры интеграции" });
        if (input.enabled && !configs[input.provider])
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
    const args = { userId: user.id, organizationId, provider };
    if (path === "/api/messengers/preferences") {
      const state = read();
      const allowedTypes = accountSignalTypes(state, organizationId);
      const account = { ...args, role: user.role, allowedTypes };
      const mode = messengerMode(state, user, organizationId);
      const describe = (preferences) => ({
        ...preferences,
        availableSignalTypes: allowedTypes,
        collectionOnly: mode === "collection"
      });
      if (req.method === "GET") return send(res, 200, describe(await getPreferences(pgStore.pool, account)));
      if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
      let input;
      try {
        input = validatePreferences(await body(req), user.role, allowedTypes);
      } catch (error) {
        return send(res, 400, { error: error.message });
      }
      return send(res, 200, describe(await savePreferences(pgStore.pool, account, input)));
    }
    if (path.endsWith("/disconnect") && req.method === "POST") {
      await disconnect(pgStore.pool, args);
      return send(res, 200, { ok: true });
    }
    if (match && !action && req.method === "GET") {
      const current = await pgStore.pool.query(
        "SELECT enabled,connected_at FROM messenger_connections WHERE user_id=$1 AND organization_id=$2 AND provider=$3",
        [user.id, organizationId, provider]
      );
      return send(res, 200, {
        available: !!config && (await messengerAllowed(pgStore.pool, read, user.id, organizationId, provider)),
        connected: current.rowCount > 0,
        connectedAt: current.rows[0]?.connected_at || null
      });
    }
    if (!config || !(await messengerAllowed(pgStore.pool, read, user.id, organizationId, provider))) {
      return send(res, 403, { error: "Уведомления недоступны" });
    }
    if (path.endsWith("/link") && req.method === "POST") {
      const token = await issueLinkToken(pgStore.pool, args);
      return send(res, 200, {
        url: (provider === "max" ? "https://max.ru/" : "https://t.me/") + config.username + "?start=" + token
      });
    }
    if (path.endsWith("/test") && req.method === "POST") {
      // Rate-limit test messages atomically in PostgreSQL.
      const current = await pgStore.pool.query(
        `UPDATE messenger_connections SET last_test_at=NOW()
         WHERE user_id=$1 AND organization_id=$2 AND provider=$3 AND enabled
           AND (last_test_at IS NULL OR last_test_at<NOW()-INTERVAL '1 minute') RETURNING chat_id`,
        [user.id, organizationId, provider]
      );
      if (!current.rowCount)
        return send(res, 409, { error: "Подключите " + providerName + " или повторите через минуту" });
      const result = await transport(config).send({
        chatId: current.rows[0].chat_id,
        text: "TourBoard: тестовое уведомление."
      });
      return send(res, 200, { status: result.status });
    }
    return send(res, 405, { error: "Method not allowed" });
  };
}

module.exports = { createMessengerRoutes, validSecret, telegramStart, telegramConfig, maxStart, maxConfig };
