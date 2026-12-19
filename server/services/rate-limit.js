"use strict";

// Ограничение частоты запросов в памяти процесса: вход, публичные формы, счётчики просмотров.
// Каждый ограничитель считает события по ключу (IP, логин, подборка) в скользящем окне.

const MAX_KEYS = 20000;

function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  function prune(now) {
    for (const [key, list] of hits) if (!list.some((t) => now - t < windowMs)) hits.delete(key);
  }
  function recent(key, now) {
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  }
  return {
    // Сколько секунд ждать, если лимит по ключу уже исчерпан; 0 — можно.
    retryAfter(key, now = Date.now()) {
      const list = recent(key, now);
      if (list.length < max) return 0;
      return Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
    },
    // Учесть событие.
    hit(key, now = Date.now()) {
      const list = recent(key, now);
      list.push(now);
      hits.set(key, list);
      if (hits.size > MAX_KEYS) prune(now);
    },
    // Проверить и сразу учесть: true, если событие укладывается в лимит.
    take(key, now = Date.now()) {
      if (this.retryAfter(key, now)) return false;
      this.hit(key, now);
      return true;
    },
    reset(key) {
      hits.delete(key);
    }
  };
}

function isLoopback(address) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

// Адрес клиента. X-Forwarded-For учитывается, только если запрос пришёл от прокси на этой же машине (nginx),
// и берётся последний адрес в цепочке: его дописал сам nginx, а всё левее мог подставить клиент.
function clientIp(req) {
  const remote = String(req?.socket?.remoteAddress || "");
  if (!isLoopback(remote)) return remote;
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return forwarded.length ? forwarded[forwarded.length - 1] : remote;
}

module.exports = { createRateLimiter, clientIp };
