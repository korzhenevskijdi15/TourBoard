"use strict";

// Test harness: runs the real server.js against a fresh PostgreSQL database.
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

function copyServer(serverDir, target) {
  fs.cpSync(serverDir, target, {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(serverDir, source);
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

// Starts the server on a free port with a new database. `env` adds environment variables.
// Options for tools such as scripts/screenshots.js:
// - serverDir: run another copy of server/ (for example an older version from a git worktree);
// - database: use this existing database and keep it on stop instead of creating a new one;
// - port and creatorPassword: fixed values instead of random ones.
async function startTestServer({
  env = {},
  name = "test",
  serverDir = SERVER_DIR,
  database = null,
  port: fixedPort = null,
  creatorPassword: fixedCreatorPassword = null
} = {}) {
  if (!BASE_URL) throw new Error("DATABASE_URL is required for server tests");
  const dbName = database || "tourboard_" + name + "_" + crypto.randomBytes(4).toString("hex");
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "tourboard-" + name + "-"));
  const port = fixedPort || (await freePort());
  const baseUrl = "http://127.0.0.1:" + port;
  const creatorPassword = fixedCreatorPassword || "test-creator-" + crypto.randomBytes(6).toString("hex");
  const output = [];
  let child = null;

  async function stop() {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    fs.rmSync(workDir, { recursive: true, force: true });
    if (!database) await dropDatabase(dbName);
  }

  if (!database) await createDatabase(dbName);
  try {
    copyServer(serverDir, workDir);
    child = spawn(process.execPath, ["server.js"], {
      cwd: workDir,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl(dbName),
        PORT: String(port),
        HOST: "127.0.0.1",
        PUBLIC_URL: baseUrl,
        NODE_ENV: "test",
        CREATOR_INITIAL_PASSWORD: creatorPassword,
        // Код входа Создателя на почту проверяется отдельно в test-security.js.
        CREATOR_LOGIN_CODE: "off",
        ...env
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => output.push(String(chunk)));
    child.stderr.on("data", (chunk) => output.push(String(chunk)));
    await waitForServer(baseUrl, child, output);
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    baseUrl,
    dbUrl: databaseUrl(dbName),
    creatorPassword,
    output,
    isRunning: () => child.exitCode === null,
    stop,
    async creatorLogin() {
      const client = new Client({ connectionString: databaseUrl(dbName) });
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
  };
}

// A cookie-keeping HTTP client that sends the Origin header the CSRF check expects.
function session(baseUrl) {
  let cookie = "";
  return async function request(method, pathname, payload, extraHeaders = {}) {
    const headers = { ...extraHeaders, Origin: baseUrl };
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

async function expectStatus(request, method, pathname, expected, payload, extraHeaders) {
  const result = await request(method, pathname, payload, extraHeaders);
  const allowed = Array.isArray(expected) ? expected : [expected];
  assert.ok(
    allowed.includes(result.status),
    `${method} ${pathname}: expected ${allowed.join("/")}, got ${result.status} ${result.text.slice(0, 200)}`
  );
  return result;
}

module.exports = { startTestServer, session, expectStatus, createDatabase, dropDatabase, databaseUrl };
