"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { startFakeSmtp } = require("./fake-smtp");
const {
  provisionEncryptionKey,
  encryptionKey,
  encryptPassword,
  decryptPassword,
  createTransport,
  smtpFailure,
  validateConnection,
  collectionDelivery
} = require("../services/organization-mail");

const key = crypto.randomBytes(32);
const password = "synthetic-application-password";
const primaryEmail = "sender@example.test",
  contactEmail = "contact@example.test";
const pathname = "/api/organization/mail";
async function unitCases() {
  const cases = [
    [
      {
        code: "EMESSAGE",
        responseCode: 554,
        command: "DATA",
        response: "554 5.7.1 Message rejected under suspicion of SPAM private@example.test secret-content"
      },
      "spam",
      "SMTP 554"
    ],
    [
      { code: "EAUTH", responseCode: 535, command: "AUTH PLAIN encoded-secret", response: "535 secret-content" },
      "authentication",
      "SMTP 535"
    ],
    [
      { code: "EENVELOPE", responseCode: 550, command: "RCPT TO", response: "550 no such user private@example.test" },
      "recipient",
      "SMTP 550"
    ],
    [{ code: "EMESSAGE", responseCode: 552, command: "DATA", response: "552 Message too large" }, "size", "SMTP 552"],
    [
      { code: "EMESSAGE", responseCode: 451, command: "DATA", response: "451 temporary problem" },
      "temporary",
      "SMTP 451"
    ],
    [{ code: "ETIMEDOUT", command: "DATA" }, "connection", "ETIMEDOUT"],
    [
      { code: "EMESSAGE", responseCode: 554, command: "DATA", response: "554 confidential text" },
      "rejected",
      "SMTP 554"
    ],
    [{ code: "EMESSAGE", responseCode: 554, command: "DATA", response: "554 Spam limit exceeded" }, "limit", "SMTP 554"]
  ];
  for (const [input, category, detail] of cases) {
    const error = smtpFailure(input);
    assert.equal(error.diagnostic.category, category);
    assert.ok(error.message.includes(detail));
    assert.doesNotMatch(
      JSON.stringify({ message: error.message, ...error.diagnostic }),
      /private@example.test|secret-content|encoded-secret|confidential text/
    );
  }
  const unexpected = smtpFailure({
    code: "raw-secret",
    command: "raw-secret",
    responseCode: "raw-secret",
    response: "raw-secret"
  });
  assert.doesNotMatch(JSON.stringify({ message: unexpected.message, ...unexpected.diagnostic }), /raw-secret/);
  const values = { organization_id: "a", provider: "yandex", email: primaryEmail };
  const encrypted = encryptPassword(key, "a", "yandex", primaryEmail, password);
  assert.notEqual(encrypted, password);
  assert.notEqual(encrypted, encryptPassword(key, "a", "yandex", primaryEmail, password));
  assert.equal(decryptPassword(key, { ...values, encrypted_password: encrypted }), password);
  for (const mismatch of [{ organization_id: "b" }, { provider: "mail" }, { email: contactEmail }])
    assert.throws(
      () => decryptPassword(key, { ...values, encrypted_password: encrypted, ...mismatch }),
      /Не удалось открыть/
    );
  assert.throws(
    () => decryptPassword(crypto.randomBytes(32), { ...values, encrypted_password: encrypted }),
    /Не удалось открыть/
  );
  for (const provider of ["localhost", "__proto__", "constructor", "smtp.example.test"])
    assert.throws(() => validateConnection({ provider, email: primaryEmail, password }));
  assert.throws(() => validateConnection({ provider: "mail", email: "one@example.test,two@example.test", password }));
  const gmailInput = { provider: "gmail", email: primaryEmail, password: "abcd efgh ijkl mnop" };
  assert.equal(validateConnection(gmailInput).password, "abcdefghijklmnop");
  assert.throws(() => validateConnection({ ...gmailInput, password: "too-short" }), /16 символов/);
  assert.throws(() => validateConnection({ ...gmailInput, password: "abcd efgh ijkl mno!" }), /16 символов/);
  for (const [provider, host] of [
    ["yandex", "smtp.yandex.ru"],
    ["mail", "smtp.mail.ru"],
    ["gmail", "smtp.gmail.com"]
  ]) {
    const options = createTransport(provider, primaryEmail, password, { createTransport: (options) => options });
    assert.equal(options.host, host);
    assert.equal(options.port, 465);
    assert.equal(options.secure, true);
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.equal(options.tls.servername, host);
    assert.equal(options.disableFileAccess, true);
    assert.equal(options.disableUrlAccess, true);
  }
  await assert.rejects(
    () =>
      collectionDelivery(
        { query: async () => ({ rows: [{ ...values, enabled: true, encrypted_password: "invalid" }] }) },
        "a",
        {},
        "",
        () => {
          throw Error("unsafe fallback");
        }
      ),
    /Подключение почты временно недоступно|Не удалось открыть подключение почты/
  );
}
async function testKeyProvisioning(pool, temp) {
  const file = path.join(temp, "synthetic.env"),
    env = {};
  fs.writeFileSync(file, "SYNTHETIC_OPTION=yes\n", { mode: 0o600 });
  assert.equal(await provisionEncryptionKey(pool, file, env), true);
  assert.equal(encryptionKey(env).length, 32);
  const original = fs.readFileSync(file, "utf8");
  assert.match(original, /SYNTHETIC_OPTION=yes/);
  const restarted = {};
  assert.equal(await provisionEncryptionKey(pool, file, restarted), true);
  assert.equal(restarted.ORGANIZATION_MAIL_KEY, env.ORGANIZATION_MAIL_KEY);
  assert.equal(fs.readFileSync(file, "utf8"), original);
  const insecure = path.join(temp, "insecure.env");
  fs.writeFileSync(insecure, "SYNTHETIC_OPTION=yes\n", { mode: 0o644 });
  fs.chmodSync(insecure, 0o644);
  assert.equal(await provisionEncryptionKey(pool, insecure, {}), false);
  assert.ok(!fs.readFileSync(insecure, "utf8").includes("ORGANIZATION_MAIL_KEY"));
}
async function run() {
  await unitCases();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mail-test-"));
  const smtp = await startFakeSmtp();
  let server, sql;
  try {
    // Replace only the test process's connections to preset providers. No network
    // request reaches any real mailbox; both global and org transports reach fake SMTP.
    const preload = path.join(temp, "smtp-preload.js");
    fs.writeFileSync(
      preload,
      `
        const nm = require(${JSON.stringify(require.resolve("nodemailer"))});
        const create = nm.createTransport.bind(nm);
        nm.createTransport = function(options) {
          if (!["smtp.yandex.ru", "smtp.mail.ru", "smtp.gmail.com"].includes(options.host)) return create(options);
          if (options.auth.pass === "bad-password" || (options.host === "smtp.gmail.com" && options.auth.pass !== "abcdefghijklmnop")) return {
            sendMail: async () => { throw Object.assign(Error("sensitive-password-should-not-leak"), {code:"EAUTH"}); }
          };
          return create({...options, host:"127.0.0.1", port:${smtp.port}, secure:false, tls:undefined});
        };
      `
    );
    server = await startTestServer({
      name: "organization_mail",
      env: { ...smtp.env(), ORGANIZATION_MAIL_KEY: key.toString("hex"), NODE_OPTIONS: "--require " + preload }
    });
    sql = new Client({ connectionString: server.dbUrl });
    await sql.connect();
    const pool = new (require("pg").Pool)({ connectionString: server.dbUrl });
    try {
      await testKeyProvisioning(pool, temp);
    } finally {
      await pool.end();
    }
    const login = async (username, pass = password) => {
      const request = session(server.baseUrl);
      await expectStatus(request, "POST", "/api/auth/login", 200, { username, password: pass });
      return request;
    };
    const creator = await login(await server.creatorLogin(), server.creatorPassword);
    const tariff = (
      await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
        name: "Учебный тариф",
        userLimit: 5,
        analyticsLevel: "basic",
        periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
        availableTemplates: ["modern"],
        crmEnabled: true
      })
    ).json;
    const org = async (name, email) => {
      await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
        companyName: "Агентство " + name,
        username: "mail-" + name,
        password,
        adminName: "Администратор",
        email,
        tariffId: (tariff.tariff || tariff).id,
        trialPeriod: false,
        periodMonths: 1
      });
      const request = await login("mail-" + name);
      const id = (await expectStatus(request, "GET", "/api/auth/me", 200)).json.user.id;
      return { request, id };
    };
    const a = await org("a", contactEmail),
      b = await org("b", "other@example.test");
    await expectStatus(a.request, "POST", "/api/organization", 200, {
      companyName: "Агентство Север",
      email: contactEmail,
      emailCollectionBcc: true
    });
    const manager = (
      await expectStatus(a.request, "POST", "/api/managers", 201, {
        username: "mail-employee",
        password,
        name: "Сотрудник"
      })
    ).json.user;
    const employee = await login("mail-employee");
    await expectStatus(employee, "GET", pathname, 403);
    await expectStatus(employee, "POST", pathname, 403, {
      action: "connect",
      provider: "mail",
      email: primaryEmail,
      password
    });
    await expectStatus(a.request, "PATCH", "/api/managers/" + manager.id + "/role", 200, {
      role: "admin",
      expectedRole: "manager",
      confirmed: true
    });
    await expectStatus(employee, "POST", pathname, 403, {
      action: "connect",
      provider: "mail",
      email: primaryEmail,
      password
    });
    await expectStatus(employee, "DELETE", pathname, 403);
    await expectStatus(creator, "GET", pathname, 403);
    await expectStatus(session(server.baseUrl), "GET", pathname, 401);
    const status = async (actor) => (await expectStatus(actor, "GET", pathname, 200)).json;
    assert.equal((await status(a.request)).connected, false);
    const before = smtp.messages.length;
    const input = { action: "connect", provider: "yandex", email: primaryEmail, password };
    const connected = (await expectStatus(a.request, "POST", pathname, 200, input)).json;
    assert.equal(connected.enabled, true);
    assert.equal(connected.email, primaryEmail);
    assert.equal(smtp.messages.length, before + 1);
    assert.equal(smtp.messages.at(-1).from, primaryEmail);
    assert.deepEqual(smtp.messages.at(-1).to, [primaryEmail]);
    const row = (await sql.query("SELECT * FROM organization_mail_connections WHERE organization_id=$1", [a.id]))
      .rows[0];
    assert.equal(decryptPassword(key, row), password);
    assert.ok(!JSON.stringify(await status(a.request)).includes(row.encrypted_password));
    assert.ok(!JSON.stringify(await status(employee)).includes(password));
    assert.equal((await status(b.request)).connected, false);
    const account = (await expectStatus(a.request, "GET", "/api/organization", 200)).json;
    assert.equal(account.email, contactEmail, "connection must not change recovery/contact email");
    assert.ok(!JSON.stringify(account).includes(row.encrypted_password));
    const failed = await expectStatus(a.request, "POST", pathname, 502, { ...input, password: "bad-password" });
    assert.ok(!failed.text.includes("sensitive-password"));
    assert.equal((await status(a.request)).email, primaryEmail);
    assert.equal(
      (await sql.query("SELECT encrypted_password FROM organization_mail_connections WHERE organization_id=$1", [a.id]))
        .rows[0].encrypted_password,
      row.encrypted_password
    );
    await expectStatus(a.request, "POST", pathname, 200, { action: "check" });
    await expectStatus(a.request, "PATCH", "/api/managers/" + manager.id + "/role", 200, {
      role: "manager",
      expectedRole: "admin",
      confirmed: true
    });
    const client = (
      await expectStatus(employee, "POST", "/api/clients", [200, 201], {
        name: "Турист",
        email: "tourist@example.test"
      })
    ).json;
    const id = (
      await expectStatus(employee, "POST", "/api/collections", 201, {
        title: "Подборка",
        clientId: (client.client || client).id,
        template: "modern",
        offers: [{ hotel: "Отель", price: "10000" }]
      })
    ).json.id;
    const mailPath = "/api/collections/" + id + "/email";
    const letter = {
      to: "tourist@example.test",
      subject: "Подборка",
      html: "<p>Пример</p><a href='https://example.test/'>Забронировать</a>"
    };
    await expectStatus(b.request, "POST", mailPath, 403, letter);
    const index = smtp.messages.length;
    await expectStatus(employee, "POST", mailPath, 200, letter);
    assert.equal(smtp.messages.length, index + 2, "client and untracked organization copy");
    assert.equal(smtp.messages[index].from, primaryEmail);
    assert.deepEqual(smtp.messages[index].to, [letter.to]);
    assert.match(smtp.messages[index].text, /\/t\/p\//);
    assert.match(smtp.messages[index].text, /Reply-To: sender@example.test/i);
    assert.deepEqual(smtp.messages[index + 1].to, [contactEmail]);
    assert.doesNotMatch(smtp.messages[index + 1].text, /\/t\/p\//);
    const analytics = (
      await sql.query(
        "SELECT COUNT(*)::int AS count FROM analytics_events WHERE organization_id=$1 AND event_type='email_sent'",
        [a.id]
      )
    ).rows[0].count;
    assert.equal(analytics, 1);
    const self = (await expectStatus(employee, "POST", mailPath, 200, { ...letter, to: primaryEmail })).json;
    assert.equal(self.analyticsSkipped, true);
    await expectStatus(employee, "POST", mailPath, 400, { ...letter, to: "a@example.test,b@example.test" });
    const blockedRecipient = "blocked@example.test";
    const rejectedBefore = smtp.messages.length;
    smtp.rejectData.set(blockedRecipient, "554 5.7.1 Message rejected under suspicion of SPAM private@example.test");
    const spam = await expectStatus(employee, "POST", mailPath, 502, { ...letter, to: blockedRecipient });
    assert.equal(spam.json.diagnostic.category, "spam");
    assert.equal(spam.json.diagnostic.smtpStatus, 554);
    assert.equal(spam.json.diagnostic.stage, "DATA");
    assert.ok(spam.json.error.includes("SMTP 554"));
    assert.ok(!spam.text.includes("private@example.test"));
    assert.equal(smtp.messages.length, rejectedBefore);
    smtp.rejectData.delete(blockedRecipient);
    smtp.rejectRecipients.add(blockedRecipient);
    const badRecipient = await expectStatus(employee, "POST", mailPath, 502, { ...letter, to: blockedRecipient });
    assert.equal(badRecipient.json.diagnostic.category, "recipient");
    assert.equal(badRecipient.json.diagnostic.smtpStatus, 550);
    assert.equal(smtp.messages.length, rejectedBefore);
    smtp.rejectRecipients.delete(blockedRecipient);
    assert.equal(
      (
        await sql.query(
          "SELECT COUNT(*)::int AS count FROM analytics_events WHERE organization_id=$1 AND event_type='email_sent'",
          [a.id]
        )
      ).rows[0].count,
      analytics
    );
    const rejectedCount = smtp.messages.length;
    await sql.query("UPDATE organization_mail_connections SET encrypted_password=$2 WHERE organization_id=$1", [
      a.id,
      encryptPassword(key, a.id, "yandex", primaryEmail, "bad-password")
    ]);
    const rejected = await expectStatus(employee, "POST", mailPath, 502, letter);
    assert.ok(!rejected.text.includes("sensitive-password"));
    assert.equal(smtp.messages.length, rejectedCount);
    // Simulate key mismatch/corrupt encrypted data after connection; no global fallback.
    await sql.query("UPDATE organization_mail_connections SET encrypted_password='broken' WHERE organization_id=$1", [
      a.id
    ]);
    const count = smtp.messages.length;
    await expectStatus(employee, "POST", mailPath, 503, letter);
    assert.equal(smtp.messages.length, count);
    await sql.query("UPDATE organization_mail_connections SET encrypted_password=$2 WHERE organization_id=$1", [
      a.id,
      row.encrypted_password
    ]);
    await expectStatus(a.request, "POST", pathname, 200, { action: "mode", enabled: false });
    assert.equal((await status(a.request)).connected, true);
    await expectStatus(employee, "POST", mailPath, 200, letter);
    assert.equal(smtp.messages[count].from, "contact=example.test@tourboard.online");
    await expectStatus(a.request, "POST", pathname, 200, { action: "mode", enabled: true });
    await expectStatus(a.request, "POST", pathname, 200, {
      ...input,
      provider: "mail",
      email: "other-sender@example.test"
    });
    assert.equal((await status(a.request)).provider, "mail");
    const gmailEmail = "google-sender@example.test";
    const gmailInput = { action: "connect", provider: "gmail", email: gmailEmail, password: "abcd efgh ijkl mnop" };
    await expectStatus(a.request, "POST", pathname, 400, { ...gmailInput, password: "too-short" });
    assert.equal((await status(a.request)).provider, "mail");
    const gmailIndex = smtp.messages.length;
    const gmailState = (await expectStatus(a.request, "POST", pathname, 200, gmailInput)).json;
    assert.equal(gmailState.provider, "gmail");
    assert.equal(gmailState.email, gmailEmail);
    assert.deepEqual(smtp.messages[gmailIndex].to, [gmailEmail]);
    const gRow = (await sql.query("SELECT * FROM organization_mail_connections WHERE organization_id=$1", [a.id]))
      .rows[0];
    assert.equal(decryptPassword(key, gRow), "abcdefghijklmnop");
    await expectStatus(employee, "POST", mailPath, 200, letter);
    assert.equal(smtp.messages[gmailIndex + 1].from, gmailEmail);
    assert.deepEqual(smtp.messages[gmailIndex + 1].to, [letter.to]);
    assert.match(smtp.messages[gmailIndex + 1].text, /Reply-To: google-sender@example.test/i);
    assert.match(smtp.messages[gmailIndex + 1].text, /\/t\/p\//);
    assert.equal(smtp.messages[gmailIndex + 2].from, gmailEmail);
    assert.doesNotMatch(smtp.messages[gmailIndex + 2].text, /\/t\/p\//);

    await expectStatus(a.request, "DELETE", pathname, 200);
    assert.equal((await status(a.request)).connected, false);
    assert.equal(
      (
        await sql.query("SELECT COUNT(*)::int AS count FROM organization_mail_connections WHERE organization_id=$1", [
          a.id
        ])
      ).rows[0].count,
      0
    );
    await expectStatus(b.request, "POST", pathname, 200, { ...input, email: "foreign@example.test" });
    const lostKeyFile = path.join(temp, "lost-key.env");
    fs.writeFileSync(lostKeyFile, "SYNTHETIC_OPTION=yes\n", { mode: 0o600 });
    const otherPool = new (require("pg").Pool)({ connectionString: server.dbUrl });
    try {
      assert.equal(await provisionEncryptionKey(otherPool, lostKeyFile, {}), false);
      assert.ok(!fs.readFileSync(lostKeyFile, "utf8").includes("ORGANIZATION_MAIL_KEY"));
    } finally {
      await otherPool.end();
    }
    const archive = await expectStatus(creator, "GET", "/api/organizations/" + b.id + "/archive", 200);
    assert.match(archive.type, /application\/zip/);
    await expectStatus(creator, "DELETE", "/api/organizations/" + b.id, 200, {
      confirmed: true,
      organizationName: "Агентство b"
    });
    assert.equal(
      (
        await sql.query("SELECT COUNT(*)::int AS count FROM organization_mail_connections WHERE organization_id=$1", [
          b.id
        ])
      ).rows[0].count,
      0
    );
    assert.ok(!server.output.join("").includes(password));
    assert.ok(!server.output.join("").includes("sensitive-password"));
    assert.ok(!server.output.join("").includes("private@example.test"));
    assert.ok(!server.output.join("").includes("abcdefghijklmnop"));
    console.log(
      "Organization mail: protected credentials, role/tenant isolation, real API, SMTP routing, tracking, copies, failures and disconnect passed."
    );
  } finally {
    if (sql) await sql.end();
    if (server) await server.stop();
    await smtp.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
