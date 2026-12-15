"use strict";

// Smoke test: starts the real server.js against a fresh PostgreSQL database and checks
// that the public pages, static files and the main API routes still answer as before.
// The server runs from a temporary copy of server/, so a local data.json is never touched.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { Client } = require("pg");

const SERVER_DIR = path.resolve(__dirname, "..");
const BASE_URL = process.env.DATABASE_URL;
if (!BASE_URL) {
  console.error("DATABASE_URL is required for the smoke test");
  process.exit(1);
}

const CREATOR_PASSWORD = "smoke-creator-" + crypto.randomBytes(6).toString("hex");
const ADMIN_USERNAME = "smoke-admin";
const ADMIN_PASSWORD = "smoke-admin-" + crypto.randomBytes(6).toString("hex");

function databaseUrl(name) {
  const url = new URL(BASE_URL);
  url.pathname = "/" + name;
  return url.toString();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function copyServer(target) {
  fs.cpSync(SERVER_DIR, target, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(SERVER_DIR, source);
      return !/^(node_modules|data\.json|\.env)(\/|$)/.test(relative);
    }
  });
  fs.symlinkSync(path.join(SERVER_DIR, "node_modules"), path.join(target, "node_modules"), "dir");
}

async function createDatabase(name) {
  const admin = new Client({ connectionString: BASE_URL });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  const client = new Client({ connectionString: databaseUrl(name) });
  await client.connect();
  try {
    await client.query(fs.readFileSync(path.join(SERVER_DIR, "db", "schema.sql"), "utf8"));
    await client.query("INSERT INTO app_state(id,payload) VALUES('legacy','{}'::jsonb)");
  } finally {
    await client.end();
  }
}

async function dropDatabase(name) {
  const admin = new Client({ connectionString: BASE_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

async function waitForServer(baseUrl, child, output) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("Server exited early:\n" + output.join(""));
    try {
      await fetch(baseUrl + "/api/auth/status");
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error("Server did not start in 30 s:\n" + output.join(""));
}

async function main() {
  const dbName = "tourboard_smoke_" + crypto.randomBytes(4).toString("hex");
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "tourboard-smoke-"));
  const port = await freePort();
  const baseUrl = "http://127.0.0.1:" + port;
  let child = null;
  const output = [];

  await createDatabase(dbName);
  try {
    copyServer(workDir);
    child = spawn(process.execPath, ["server.js"], {
      cwd: workDir,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl(dbName),
        PORT: String(port),
        HOST: "127.0.0.1",
        PUBLIC_URL: baseUrl,
        NODE_ENV: "test",
        CREATOR_INITIAL_PASSWORD: CREATOR_PASSWORD
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => output.push(String(chunk)));
    child.stderr.on("data", (chunk) => output.push(String(chunk)));
    await waitForServer(baseUrl, child, output);
    await runChecks(baseUrl, databaseUrl(dbName));
  } catch (error) {
    if (output.length) console.error("Server output:\n" + output.join(""));
    throw error;
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    fs.rmSync(workDir, { recursive: true, force: true });
    await dropDatabase(dbName);
  }
}

function session(baseUrl) {
  let cookie = "";
  return async function request(method, pathname, payload) {
    const headers = { Origin: baseUrl };
    if (cookie) headers.Cookie = cookie;
    if (payload !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(baseUrl + pathname, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
      redirect: "manual"
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: response.status, type: response.headers.get("content-type") || "", text, json };
  };
}

async function expectStatus(request, method, pathname, expected, payload) {
  const result = await request(method, pathname, payload);
  const allowed = Array.isArray(expected) ? expected : [expected];
  assert.ok(
    allowed.includes(result.status),
    `${method} ${pathname}: expected ${allowed.join("/")}, got ${result.status} ${result.text.slice(0, 200)}`
  );
  return result;
}

async function runChecks(baseUrl, dbUrl) {
  const guest = session(baseUrl);

  // Public pages answer with HTML.
  const pages = [
    "/",
    "/login",
    "/tariffs",
    "/tariff-request",
    "/trial-request",
    "/privacy",
    "/payment-terms",
    "/password-recovery",
    "/create-password",
    "/payment-result",
    "/booking",
    "/social-templates",
    "/setup"
  ];
  for (const page of pages) {
    const result = await expectStatus(guest, "GET", page, 200);
    assert.match(result.type, /text\/html/, page + " must be HTML");
  }
  // Pages behind login must not crash for a guest.
  for (const page of ["/cabinet", "/crm", "/edit"]) await expectStatus(guest, "GET", page, [200, 302, 303]);

  // Static files from server/public.
  for (const file of [
    "/style.css",
    "/site.css",
    "/crm.css",
    "/cabinet.js",
    "/client.js",
    "/crm.js",
    "/site.js",
    "/robots.txt"
  ]) {
    await expectStatus(guest, "GET", file, 200);
  }
  await expectStatus(guest, "GET", "/no-such-page-" + Date.now(), 404);
  await expectStatus(guest, "GET", "/../server.js", [403, 404]);

  // Public API.
  await expectStatus(guest, "GET", "/api/auth/status", 200);
  await expectStatus(guest, "GET", "/api/public/tariffs", 200);
  await expectStatus(guest, "GET", "/api/public/settings", 404);
  await expectStatus(guest, "GET", "/api/auth/me", 401);
  await expectStatus(guest, "GET", "/api/collections", 401);
  await expectStatus(guest, "POST", "/api/auth/login", 401, { username: "nobody", password: "wrong-password" });

  // Creator: sign in and open the main Creator screens.
  const creator = session(baseUrl);
  const creatorUsername = await creatorLogin(dbUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: creatorUsername,
    password: CREATOR_PASSWORD
  });
  const me = await expectStatus(creator, "GET", "/api/auth/me", 200);
  assert.equal(me.json.user.role, "creator");
  for (const route of [
    "/api/tariffs",
    "/api/organizations",
    "/api/creator/orders",
    "/api/creator/events",
    "/api/creator/notification-settings",
    "/api/notifications/unread-count",
    "/api/notification-deliveries",
    "/api/settings"
  ]) {
    await expectStatus(creator, "GET", route, 200);
  }

  // Creator creates an organization; its administrator works with collections and CRM.
  const tariffCreated = await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Агентство Smoke",
    userLimit: 5,
    analyticsLevel: "basic",
    periodPrices: { 1: 1000, 3: 2700, 6: 5000, 12: 9000 },
    availableTemplates: ["detailed", "modern"],
    crmEnabled: true
  });
  const tariff = tariffCreated.json.tariff || tariffCreated.json;
  assert.ok(tariff && tariff.id, "tariff is created");
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Smoke Travel",
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    adminName: "Smoke Admin",
    tariffId: tariff.id,
    trialPeriod: false,
    periodMonths: 1
  });

  const admin = session(baseUrl);
  await expectStatus(admin, "POST", "/api/auth/login", 200, { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
  for (const route of [
    "/api/auth/me",
    "/api/collections",
    "/api/settings",
    "/api/organization",
    "/api/managers",
    "/api/clients",
    "/api/crm/access",
    "/api/organization/notifications",
    "/api/notifications/unread-count",
    "/api/extension/branding"
  ]) {
    await expectStatus(admin, "GET", route, 200);
  }
  for (const page of ["/cabinet", "/crm"]) await expectStatus(admin, "GET", page, 200);

  const clientCreated = await expectStatus(admin, "POST", "/api/clients", [200, 201], {
    name: "Smoke Client",
    phone: "+7 900 000-00-00",
    email: "client@example.com"
  });
  const tourist = clientCreated.json.client || clientCreated.json;
  assert.ok(tourist && tourist.id, "client is created");

  const created = await expectStatus(admin, "POST", "/api/collections", [200, 201], {
    title: "Smoke collection",
    clientId: tourist.id,
    template: "modern",
    offers: [{ id: "offer_smoke", hotel: "Smoke Hotel", price: "100000", currency: "RUB" }]
  });
  const collection = created.json.collection || created.json;
  assert.ok(collection && collection.id, "collection is created");
  await expectStatus(admin, "GET", "/api/collections/" + encodeURIComponent(collection.id), 200);
  await expectStatus(guest, "GET", "/c/" + encodeURIComponent(collection.id), 200);
  await expectStatus(guest, "GET", "/api/public/settings?collectionId=" + encodeURIComponent(collection.id), 200);

  // Saving a collection opens a CRM deal for the client.
  const deals = await expectStatus(admin, "GET", "/api/crm/deals", 200);
  assert.ok(
    deals.json.items.some((deal) => deal.clientId === tourist.id),
    "a CRM deal is opened for the collection client"
  );
  await expectStatus(admin, "GET", "/api/crm/clients", 200);

  await expectStatus(admin, "POST", "/api/auth/logout", 200, {});
  await expectStatus(admin, "GET", "/api/auth/me", 401);
}

async function creatorLogin(dbUrl) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const result = await client.query(
      "SELECT payload->>'username' AS username FROM users WHERE role='creator' LIMIT 1"
    );
    assert.ok(result.rows[0], "the Creator account is provisioned on start");
    return result.rows[0].username;
  } finally {
    await client.end();
  }
}

main()
  .then(() =>
    console.log(
      "Smoke test passed: server starts, public pages, static files, Creator, administrator, collections and CRM routes answer."
    )
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
