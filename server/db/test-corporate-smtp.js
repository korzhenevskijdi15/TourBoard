"use strict";

const assert = require("node:assert/strict");
const net = require("node:net");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { startFakeSmtp } = require("./fake-smtp");
const {
  normalizeSmtpHost,
  normalizeCorporateSmtp,
  isPublicSmtpAddress,
  localAddressList,
  resolvePublicSmtpHost,
  createCorporateTransport
} = require("../services/corporate-smtp");
const { encryptPassword, decryptPassword } = require("../services/organization-mail");

const smtpHost = "smtp.agency.example";
const smtpUser = "demo-smtp-login";
const smtpPassword = "test SMTP passphrase ";
const email = "sender@agency.example";
const key = crypto.randomBytes(32);
const input = {
  action: "connect",
  provider: "custom",
  email,
  smtpHost,
  smtpPort: 465,
  smtpUser,
  password: smtpPassword
};
const API = "/api/organization/mail";
const ip4 = "8.8.8.8",
  ip6 = "2606:4700:4700::1111";
function lookupWith(...addresses) {
  return async () => addresses.map((address) => ({ address, family: net.isIP(address) }));
}

async function unitCases() {
  assert.equal(normalizeSmtpHost(" SMTP.Agency.Example "), smtpHost);
  for (const name of [
    "localhost",
    "smtp.local",
    "a.internal",
    "127.0.0.1",
    "127.1",
    "2130706433",
    "[::1]",
    "::ffff:127.0.0.1",
    "https://smtp.example.org",
    "smtp.example.org:465",
    "user@smtp.example.org",
    "smtp.example.org/path",
    "smtp.example.org.",
    "tourboard.online",
    "x.tourboard.online",
    "a.123",
    "a..example",
    "smtp.example.org\\@private"
  ])
    assert.throws(() => normalizeSmtpHost(name), /публичное DNS-имя/);
  assert.deepEqual(normalizeCorporateSmtp({ smtpHost, smtpPort: "587" }, email), {
    host: smtpHost,
    port: 587,
    user: email
  });
  for (const port of [25, 80, 2525, "465.0", "0x1d1", true, null])
    assert.throws(() => normalizeCorporateSmtp({ smtpHost, smtpPort: port }, email), /порт/);
  assert.throws(() => normalizeCorporateSmtp({ smtpHost, smtpPort: 465, smtpUser: "bad\nlogin" }, email), /логин/);
  const local = localAddressList({ eth0: [{ address: "8.8.4.4" }, { address: "2606:4700::1234" }] });
  assert.equal(isPublicSmtpAddress(ip4, local), true);
  assert.equal(isPublicSmtpAddress(ip6, local), true);
  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.1.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.0.0.9",
    "192.0.2.2",
    "192.168.1.4",
    "198.18.0.1",
    "198.51.100.10",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:7f00:1",
    "::ffff:8.8.8.8",
    "64:ff9b::a00:1",
    "fc00::1",
    "fe80::1",
    "fe80::1%eth0",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "3fff::1",
    "ff02::1",
    "8.8.4.4",
    "2606:4700::1234"
  ])
    assert.equal(isPublicSmtpAddress(address, local), false, address);
  for (const addresses of [["127.0.0.1"], [ip4, "10.0.0.1"], [ip6, "::ffff:127.0.0.1"], ["8.8.4.4"]])
    await assert.rejects(
      () => resolvePublicSmtpHost(smtpHost, { lookup: lookupWith(...addresses), local }),
      /Внутренние/
    );
  assert.equal(await resolvePublicSmtpHost(smtpHost, { lookup: lookupWith(ip6, ip4), local }), ip4);
  assert.equal(await resolvePublicSmtpHost(smtpHost, { lookup: lookupWith(ip6), local }), ip6);
  await assert.rejects(
    () => resolvePublicSmtpHost(smtpHost, { lookup: async () => [{ address: ip4, family: 6 }], local }),
    /Внутренние/
  );
  await assert.rejects(() => resolvePublicSmtpHost(smtpHost, { lookup: async () => [], local }), /найти SMTP/);
  const ctx = { lookup: lookupWith(ip4), local, nodemailer: { createTransport: (o) => o } };
  for (const port of [465, 587]) {
    const opts = await createCorporateTransport({ host: smtpHost, port, user: smtpUser }, smtpPassword, ctx);
    assert.equal(opts.host, ip4, "Network destination is the verified literal address");
    assert.equal(opts.servername, smtpHost);
    assert.equal(opts.port, port);
    assert.equal(opts.secure, port === 465);
    assert.equal(opts.requireTLS, port === 587);
    assert.equal(opts.opportunisticTLS, false);
    assert.equal(opts.ignoreTLS, false);
    assert.equal(opts.tls.rejectUnauthorized, true);
    assert.equal(opts.tls.minVersion, "TLSv1.2");
    assert.equal(opts.tls.servername, smtpHost);
    assert.equal(opts.tls.checkServerIdentity(ip4, { subjectaltname: "DNS:" + smtpHost }), undefined);
    assert.ok(opts.tls.checkServerIdentity(ip4, { subjectaltname: "DNS:wrong.example" }) instanceof Error);
    assert.equal(opts.auth.user, smtpUser);
    assert.equal(opts.auth.pass, smtpPassword);
  }
  let attempted = false;
  await assert.rejects(
    () =>
      createCorporateTransport({ host: smtpHost, port: 465, user: smtpUser }, smtpPassword, {
        lookup: lookupWith("127.0.0.1"),
        local,
        nodemailer: {
          createTransport() {
            attempted = true;
          }
        }
      }),
    /Внутренние/
  );
  assert.equal(attempted, false);
  const config = { host: smtpHost, port: 465, user: smtpUser };
  const encrypted = encryptPassword(key, "demo", "custom", email, smtpPassword, config);
  const row = {
    organization_id: "demo",
    provider: "custom",
    email,
    smtp_host: smtpHost,
    smtp_port: 465,
    smtp_user: smtpUser,
    encrypted_password: encrypted
  };
  assert.equal(decryptPassword(key, row), smtpPassword);
  for (const override of [
    { smtp_host: "other.example" },
    { smtp_port: 587 },
    { smtp_user: "other-login" },
    { email: "other@example.test" },
    { organization_id: "other" }
  ])
    assert.throws(() => decryptPassword(key, { ...row, ...override }), /Не удалось открыть/);
}

async function noPlaintextAuth() {
  const commands = [];
  const server = net.createServer((socket) => {
    socket.write("220 test SMTP\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      let i;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        commands.push(line.split(" ")[0].toUpperCase());
        if (line.startsWith("EHLO")) socket.write("250-test SMTP\r\n250 AUTH PLAIN\r\n");
        else if (line.startsWith("STARTTLS")) socket.write("454 TLS unavailable\r\n");
        else socket.write("550 Not permitted\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const transport = require("nodemailer").createTransport({
      host: "127.0.0.1",
      port: server.address().port,
      secure: false,
      requireTLS: true,
      ignoreTLS: false,
      opportunisticTLS: false,
      auth: { user: "synthetic-user", pass: "synthetic-password" },
      connectionTimeout: 2000,
      socketTimeout: 2000
    });
    await assert.rejects(() => transport.sendMail({ from: email, to: email, subject: "Test", text: "Test" }));
    assert.ok(commands.includes("STARTTLS"));
    assert.ok(!commands.includes("AUTH") && !commands.includes("DATA"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
async function integration() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "corporate-smtp-test-"));
  const smtp = await startFakeSmtp();
  let server, sql;
  try {
    const dnsFile = path.join(temp, "dns-mode");
    fs.writeFileSync(dnsFile, "public");
    const preload = path.join(temp, "smtp-preload.js");
    const transportTrace = path.join(temp, "transport-trace");
    fs.writeFileSync(
      preload,
      `
      const fs=require("node:fs"),dns=require("node:dns/promises"),nm=require(${JSON.stringify(require.resolve("nodemailer"))});
      const lookup=dns.lookup.bind(dns);
      require("node:os").networkInterfaces=()=>({lo:[{address:"127.0.0.1"},{address:"::1"}]});
      dns.lookup=async (host,opts)=>{
        if(host===${JSON.stringify(smtpHost)}) {
          const mode=fs.readFileSync(${JSON.stringify(dnsFile)},"utf8");
          return mode==="public"?[{address:"8.8.8.8",family:4}]:[{address:"8.8.8.8",family:4},{address:"127.0.0.1",family:4}];
        }
        if(host==="smtp.private.example") return [{address:"127.0.0.1",family:4}];
        return lookup(host,opts);
      };
      const create=nm.createTransport.bind(nm);
      nm.createTransport=options=>{
        if(options.host==="127.0.0.1" && options.port===${smtp.port}) return create(options);
        if(options.host!=="8.8.8.8" && !["smtp.yandex.ru","smtp.mail.ru","smtp.gmail.com"].includes(options.host)) throw Error("Unexpected network destination");
        if(options.host==="8.8.8.8"){
          require("node:assert/strict").equal(options.auth.pass,${JSON.stringify(smtpPassword)});
          require("node:assert/strict").equal(options.servername,${JSON.stringify(smtpHost)});
          require("node:assert/strict").equal(options.tls.rejectUnauthorized,true);
          fs.appendFileSync(${JSON.stringify(transportTrace)},JSON.stringify({host:options.host,port:options.port,secure:options.secure,requireTLS:options.requireTLS,user:options.auth.user})+"\\n");
        }
        return create({...options,host:"127.0.0.1",port:${smtp.port},secure:false,requireTLS:false,tls:undefined});
      };
    `
    );
    server = await startTestServer({
      name: "corporate_smtp",
      env: { ...smtp.env(), ORGANIZATION_MAIL_KEY: key.toString("hex"), NODE_OPTIONS: "--require " + preload }
    });
    sql = new Client({ connectionString: server.dbUrl });
    await sql.connect();
    const login = async (username, password) => {
      const s = session(server.baseUrl);
      await expectStatus(s, "POST", "/api/auth/login", 200, { username, password });
      return s;
    };
    const accountPassword = "synthetic-admin-password";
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
    const org = async (name) => {
      await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
        companyName: "Агентство " + name,
        username: "corp-" + name,
        password: accountPassword,
        adminName: "Администратор",
        email: name + "@agency.example",
        tariffId: (tariff.tariff || tariff).id,
        trialPeriod: false,
        periodMonths: 1
      });
      const request = await login("corp-" + name, accountPassword);
      return { request, id: (await expectStatus(request, "GET", "/api/auth/me", 200)).json.user.id };
    };
    const a = await org("one"),
      b = await org("two");
    const admin = a.request,
      other = b.request;
    await expectStatus(admin, "POST", "/api/organization", 200, {
      companyName: "Агентство Север",
      email: "contact@agency.example",
      emailCollectionBcc: true
    });
    const manager = (
      await expectStatus(admin, "POST", "/api/managers", 201, {
        username: "corp-manager",
        name: "Менеджер",
        password: accountPassword
      })
    ).json.user;
    const employee = await login("corp-manager", accountPassword);
    await expectStatus(employee, "POST", API, 403, input);
    const initial = smtp.messages.length;
    await expectStatus(admin, "POST", API, 400, { ...input, smtpHost: "smtp.private.example" });
    await expectStatus(admin, "POST", API, 400, { ...input, smtpPort: 25 });
    assert.equal(smtp.messages.length, initial);
    const result = (await expectStatus(admin, "POST", API, 200, input)).json;
    assert.equal(result.smtpHost, smtpHost);
    assert.equal(result.smtpPort, 465);
    assert.equal(result.smtpUser, smtpUser);
    assert.equal(result.provider, "custom");
    assert.equal(result.enabled, true);
    assert.ok(!JSON.stringify(result).includes(smtpPassword));
    assert.deepEqual(smtp.messages[initial].to, [email]);
    const row = (await sql.query("SELECT * FROM organization_mail_connections WHERE organization_id=$1", [a.id]))
      .rows[0];
    assert.equal(decryptPassword(key, row), smtpPassword);
    assert.notEqual(row.encrypted_password, smtpPassword);
    const get = async (r) => (await expectStatus(r, "GET", API, 200)).json;
    assert.equal((await get(other)).connected, false);
    await expectStatus(admin, "PATCH", "/api/managers/" + manager.id + "/role", 200, {
      role: "admin",
      expectedRole: "manager",
      confirmed: true
    });
    const delegated = await get(employee);
    assert.equal(delegated.email, email);
    assert.equal(delegated.smtpHost, undefined);
    assert.equal(delegated.smtpUser, undefined);
    await expectStatus(employee, "POST", API, 403, input);
    await expectStatus(admin, "PATCH", "/api/managers/" + manager.id + "/role", 200, {
      role: "manager",
      expectedRole: "admin",
      confirmed: true
    });
    const c = (
      await expectStatus(employee, "POST", "/api/clients", [200, 201], {
        name: "Клиент",
        email: "tourist@example.test"
      })
    ).json;
    const id = (
      await expectStatus(employee, "POST", "/api/collections", 201, {
        title: "Подборка",
        clientId: (c.client || c).id,
        template: "modern",
        offers: [{ hotel: "Отель", price: "10000" }]
      })
    ).json.id;
    const route = "/api/collections/" + id + "/email",
      letter = {
        to: "tourist@example.test",
        subject: "Подборка",
        html: "<p>Пример</p><a href='https://example.test/'>Забронировать</a>"
      };
    await expectStatus(other, "POST", route, 403, letter);
    const index = smtp.messages.length;
    await expectStatus(employee, "POST", route, 200, letter);
    assert.equal(smtp.messages.length, index + 2);
    assert.equal(smtp.messages[index].from, email);
    assert.deepEqual(smtp.messages[index].to, [letter.to]);
    assert.match(smtp.messages[index].text, /\/t\/p\//);
    assert.deepEqual(smtp.messages[index + 1].to, ["contact@agency.example"]);
    assert.doesNotMatch(smtp.messages[index + 1].text, /\/t\/p\//);
    // DNS changes after configuration must not open a private socket or silently use global SMTP.
    fs.writeFileSync(dnsFile, "mixed");
    const rebindingCount = smtp.messages.length;
    const rejected = await expectStatus(employee, "POST", route, 400, letter);
    assert.match(rejected.json.error, /Внутренние/);
    assert.equal(smtp.messages.length, rebindingCount);
    await expectStatus(admin, "POST", API, 400, { action: "check" });
    fs.writeFileSync(dnsFile, "public");
    await expectStatus(admin, "POST", API, 200, { ...input, smtpPort: 587, smtpUser: "" });
    const changed = await get(admin);
    assert.equal(changed.smtpPort, 587);
    assert.equal(changed.smtpUser, "");
    await expectStatus(employee, "POST", route, 200, letter);
    const trace = fs.readFileSync(transportTrace, "utf8").trim().split("\n").map(JSON.parse);
    assert.ok(trace.some((o) => o.port === 465 && o.secure === true && o.user === smtpUser));
    assert.ok(trace.some((o) => o.port === 587 && o.requireTLS === true && o.user === email));
    assert.ok(trace.every((o) => o.host === ip4));
    // Switching to a preset clears custom fields and old credentials, then can disconnect as before.
    await expectStatus(admin, "POST", API, 200, {
      action: "connect",
      provider: "yandex",
      email: "demo@agency.example",
      password: "synthetic-preset-password"
    });
    const presetRow = (await sql.query("SELECT * FROM organization_mail_connections WHERE organization_id=$1", [a.id]))
      .rows[0];
    assert.equal(presetRow.smtp_host, null);
    assert.equal(presetRow.smtp_port, null);
    assert.equal(presetRow.smtp_user, null);
    assert.equal(decryptPassword(key, presetRow), "synthetic-preset-password");
    await expectStatus(admin, "DELETE", API, 200);
    assert.equal((await get(admin)).connected, false);
    assert.ok(!server.output.join("").includes(smtpPassword));
    console.log(
      "Corporate SMTP: TLS modes, pinned public DNS, blocked local/mixed/rebound addresses, credential binding, roles, tracking, copies, and preset switching passed."
    );
  } finally {
    if (sql) await sql.end();
    if (server) await server.stop();
    await smtp.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
(async () => {
  await unitCases();
  await noPlaintextAuth();
  await integration();
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
