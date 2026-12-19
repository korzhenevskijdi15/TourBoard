"use strict";

// Защита сервиса: ограничитель частоты, адрес клиента за nginx, защитные заголовки,
// доступ только для расширения TourBoard и блокировка подбора пароля на настоящем сервере.

const assert = require("node:assert/strict");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { clientIp, createRateLimiter } = require("../services/rate-limit");

function unitChecks() {
  const limiter = createRateLimiter({ windowMs: 1000, max: 2 });
  assert.equal(limiter.take("a", 0), true);
  assert.equal(limiter.take("a", 10), true);
  assert.equal(limiter.take("a", 20), false, "the third event in the window is refused");
  assert.equal(limiter.retryAfter("a", 20), 1);
  assert.equal(limiter.take("b", 20), true, "keys are counted separately");
  assert.equal(limiter.take("a", 1001), true, "the window slides");
  limiter.reset("a");
  assert.equal(limiter.retryAfter("a", 1002), 0);

  const direct = { socket: { remoteAddress: "203.0.113.5" }, headers: { "x-forwarded-for": "1.1.1.1" } };
  assert.equal(clientIp(direct), "203.0.113.5", "a direct client cannot pick its address through the header");
  const proxied = { socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "6.6.6.6, 198.51.100.7" } };
  assert.equal(clientIp(proxied), "198.51.100.7", "behind nginx the address nginx appended is used");
}

async function runScenario(server) {
  const { baseUrl } = server;

  const page = await fetch(baseUrl + "/");
  assert.equal(page.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.match(page.headers.get("strict-transport-security") || "", /max-age=\d+/);
  assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'self'/);
  const api = await fetch(baseUrl + "/api/auth/status");
  assert.equal(api.headers.get("x-content-type-options"), "nosniff", "API answers carry the headers too");

  const ours = await fetch(baseUrl + "/api/auth/me", {
    method: "OPTIONS",
    headers: { Origin: "chrome-extension://pnhhakielfikginbamegicaednabcbmi" }
  });
  assert.equal(ours.headers.get("access-control-allow-origin"), "chrome-extension://pnhhakielfikginbamegicaednabcbmi");
  const foreign = await fetch(baseUrl + "/api/auth/me", {
    method: "OPTIONS",
    headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" }
  });
  assert.equal(foreign.headers.get("access-control-allow-origin"), null, "other extensions get no CORS access");
  const foreignWrite = await fetch(baseUrl + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
    body: "{}"
  });
  assert.equal(foreignWrite.status, 403, "other extensions cannot send changing requests");

  // Подбор пароля: после 10 неудач по логину вход закрывается даже с верным паролем и с другого «IP».
  const username = await server.creatorLogin();
  const guest = session(baseUrl);
  for (let i = 0; i < 10; i++)
    await expectStatus(
      guest,
      "POST",
      "/api/auth/login",
      401,
      { username, password: "wrong-password-" + i },
      {
        "X-Forwarded-For": "192.0.2." + i
      }
    );
  const locked = await expectStatus(
    guest,
    "POST",
    "/api/auth/login",
    429,
    { username, password: server.creatorPassword },
    { "X-Forwarded-For": "192.0.2.200" }
  );
  assert.equal(locked.json.code, "LOGIN_RATE_LIMITED");
  // Другой логин с того же адреса не заблокирован.
  await expectStatus(guest, "POST", "/api/auth/login", 401, { username: "nobody-here", password: "x".repeat(12) });
}

async function main() {
  unitChecks();
  const server = await startTestServer({ name: "security" });
  try {
    await runScenario(server);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
  }
  console.log("Security tests passed: rate limiter, client address, headers, extension origin, login lockout.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
