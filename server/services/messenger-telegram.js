"use strict";

// Transport only. Do not log request URLs: the Telegram token is part of the URL.
function createTelegramTransport({ token, apiBase = "https://api.telegram.org", fetchImpl = globalThis.fetch } = {}) {
  if (!["https://api.telegram.org", "http://127.0.0.1:8081"].includes(apiBase)) {
    throw new Error("Invalid Telegram API base");
  }
  const credential = String(token || "").trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(credential)) throw new Error("Invalid Telegram bot token");

  async function send({ chatId, text, buttons = [] }) {
    if (!/^[1-9]\d{0,19}$/.test(String(chatId))) throw new Error("Invalid private chat ID");
    if (typeof text !== "string" || !text.trim() || text.length > 4096) throw new Error("Invalid message");
    let response, result;
    try {
      response = await fetchImpl(apiBase + "/bot" + credential + "/sendMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: String(chatId),
          text,
          link_preview_options: { is_disabled: true },
          ...(buttons.length ? { reply_markup: { inline_keyboard: buttons.map((button) => [button]) } } : {})
        }),
        signal: AbortSignal.timeout(10000),
        redirect: "error"
      });
      result = await response.json();
    } catch {
      return { status: "unknown", reason: "transport_error" };
    }
    if (response.ok && result?.ok === true && result.result?.message_id != null) {
      return { status: "sent", messageId: String(result.result.message_id) };
    }
    const code = Number(result?.error_code || response.status);
    if (code === 429) {
      const seconds = Number(result?.parameters?.retry_after);
      return {
        status: "retry",
        retryAfter: Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60,
        reason: "rate_limit"
      };
    }
    if ([400, 401, 403, 404].includes(code)) return { status: "failed", reason: "telegram_" + code };
    return { status: "unknown", reason: "telegram_unconfirmed" };
  }

  return { send };
}

module.exports = { createTelegramTransport };
