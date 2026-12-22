"use strict";

// MAX sends to a private user ID, not a group or channel ID.
function createMaxTransport({ token, fetchImpl = globalThis.fetch } = {}) {
  const credential = String(token || "").trim();
  if (!credential || /[\s\x00-\x1f\x7f]/.test(credential)) throw new Error("Invalid MAX bot token");

  async function send({ chatId, text, buttons = [] }) {
    if (!/^[1-9]\d{0,19}$/.test(String(chatId))) throw new Error("Invalid private user ID");
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new Error("Invalid message");
    let response, result;
    try {
      const url = new URL("https://platform-api2.max.ru/messages");
      url.searchParams.set("user_id", String(chatId));
      response = await fetchImpl(url.href, {
        method: "POST",
        headers: { Authorization: credential, "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          disable_link_preview: true,
          ...(buttons.length
            ? {
                attachments: [
                  {
                    type: "inline_keyboard",
                    payload: { buttons: buttons.map((button) => [{ type: "link", ...button }]) }
                  }
                ]
              }
            : {})
        }),
        signal: AbortSignal.timeout(10000),
        redirect: "error"
      });
      result = await response.json();
    } catch {
      return { status: "unknown", reason: "transport_error" };
    }
    const mid = result?.message?.body?.mid;
    if (response.ok && typeof mid === "string" && mid) return { status: "sent", messageId: mid };
    if (response.status === 429) {
      const seconds = Number(response.headers?.get("retry-after"));
      return {
        status: "retry",
        retryAfter: Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60,
        reason: "rate_limit"
      };
    }
    if ([400, 401, 403, 404].includes(response.status)) return { status: "failed", reason: "max_" + response.status };
    return { status: "unknown", reason: "max_unconfirmed" };
  }

  return { send };
}

module.exports = { createMaxTransport };
