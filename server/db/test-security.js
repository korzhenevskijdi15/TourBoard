"use strict";

// Защита сервиса: ограничитель частоты, адрес клиента за nginx, защитные заголовки,
// доступ только для расширения TourBoard и блокировка подбора пароля на настоящем сервере.

const assert = require("node:assert/strict");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { clientIp, createRateLimiter } = require("../services/rate-limit");
const { startFakeSmtp } = require("./fake-smtp");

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

// Суточный лимит писем с подборками: на пробном периоде 30 писем в сутки на организацию.
async function runEmailQuotaScenario(server, smtp) {
  const { baseUrl } = server;
  const creator = session(baseUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: await server.creatorLogin(),
    password: server.creatorPassword
  });
  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Лимит писем",
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern"]
    })
  ).json;
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Quota Travel",
    username: "quota-admin",
    password: "quota-admin-password",
    adminName: "Quota Admin",
    email: "quota-admin@example.com",
    tariffId: (tariff.tariff || tariff).id,
    trialPeriod: true
  });
  const admin = session(baseUrl);
  await expectStatus(admin, "POST", "/api/auth/login", 200, {
    username: "quota-admin",
    password: "quota-admin-password"
  });
  const client = (
    await expectStatus(admin, "POST", "/api/clients", 201, { name: "Клиент", email: "tourist@example.com" })
  ).json;
  const collection = (
    await expectStatus(admin, "POST", "/api/collections", 201, { title: "Лимит", clientId: client.id, offers: [] })
  ).json;
  const email = { to: "tourist@example.com", subject: "Подборка", html: "<p>Туры</p>" };
  for (let i = 0; i < 30; i++)
    await expectStatus(admin, "POST", "/api/collections/" + collection.id + "/email", 200, email);
  const limited = await expectStatus(admin, "POST", "/api/collections/" + collection.id + "/email", 429, email);
  assert.equal(limited.json.code, "EMAIL_DAILY_LIMIT");
  const collectionMessages = smtp.messages.filter((m) => m.to.includes("tourist@example.com"));
  assert.equal(collectionMessages.length, 30);
  for (const message of collectionMessages) {
    assert.equal(message.from, "quota-admin=example.com@tourboard.online");
    assert.match(message.raw, /^From: "?Quota Travel"? <quota-admin=example\.com@tourboard\.online>$/m);
    assert.match(message.raw, /^Reply-To: quota-admin@example\.com$/m);
  }
}

// Вход Создателя с кодом на почту.
async function runCreatorCodeScenario(server, smtp) {
  const { baseUrl } = server;
  const username = await server.creatorLogin();
  const creator = session(baseUrl);
  const codeFrom = () => {
    const message = smtp.messages[smtp.messages.length - 1];
    assert.ok(message, "the login code email is sent");
    assert.deepEqual(message.to, [username]);
    return message.text.match(/\b(\d{6})\b/)[1];
  };

  const first = await expectStatus(creator, "POST", "/api/auth/login", 403, {
    username,
    password: server.creatorPassword
  });
  assert.equal(first.json.code, "LOGIN_CODE_REQUIRED");
  assert.ok(first.json.challenge);
  await expectStatus(creator, "GET", "/api/auth/me", 401);
  const code = codeFrom();
  const wrong = code === "000000" ? "111111" : "000000";
  await expectStatus(creator, "POST", "/api/auth/login/verify", 400, { challenge: first.json.challenge, code: wrong });
  await expectStatus(creator, "POST", "/api/auth/login/verify", 400, { challenge: "nope", code });
  await expectStatus(creator, "POST", "/api/auth/login/verify", 200, { challenge: first.json.challenge, code });
  const me = await expectStatus(creator, "GET", "/api/auth/me", 200);
  assert.equal(me.json.user.role, "creator");
  await expectStatus(creator, "POST", "/api/auth/login/verify", 400, { challenge: first.json.challenge, code });

  // После 5 неверных кодов вход нужно начинать заново.
  const second = await expectStatus(session(baseUrl), "POST", "/api/auth/login", 403, {
    username,
    password: server.creatorPassword
  });
  const secondCode = codeFrom();
  const bad = secondCode === "000000" ? "111111" : "000000";
  for (let i = 0; i < 4; i++)
    await expectStatus(creator, "POST", "/api/auth/login/verify", 400, { challenge: second.json.challenge, code: bad });
  const expired = await expectStatus(creator, "POST", "/api/auth/login/verify", 400, {
    challenge: second.json.challenge,
    code: bad
  });
  assert.equal(expired.json.code, "LOGIN_CODE_EXPIRED");
  await expectStatus(creator, "POST", "/api/auth/login/verify", 400, {
    challenge: second.json.challenge,
    code: secondCode
  });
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
  const quotaSmtp = await startFakeSmtp();
  const quotaServer = await startTestServer({ name: "security_quota", env: quotaSmtp.env() });
  try {
    await runEmailQuotaScenario(quotaServer, quotaSmtp);
  } catch (error) {
    if (quotaServer.output.length) console.error("Server output:\n" + quotaServer.output.join(""));
    throw error;
  } finally {
    await quotaServer.stop();
    await quotaSmtp.close();
  }
  const smtp = await startFakeSmtp();
  const codeServer = await startTestServer({ name: "security_code", env: { ...smtp.env(), CREATOR_LOGIN_CODE: "on" } });
  try {
    await runCreatorCodeScenario(codeServer, smtp);
  } catch (error) {
    if (codeServer.output.length) console.error("Server output:\n" + codeServer.output.join(""));
    throw error;
  } finally {
    await codeServer.stop();
    await smtp.close();
  }
  console.log(
    "Security tests passed: rate limiter, client address, headers, extension origin, login lockout, email daily limit, Creator login code."
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
