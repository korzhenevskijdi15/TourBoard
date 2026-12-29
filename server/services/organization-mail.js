"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const { collectionMailbox, collectionMailHeaders } = require("../mail");
const { normalizeCorporateSmtp, createCorporateTransport } = require("./corporate-smtp");

const providers = Object.freeze({ yandex: "smtp.yandex.ru", mail: "smtp.mail.ru", gmail: "smtp.gmail.com" });
function providerHost(provider) {
  return typeof provider === "string" && Object.hasOwn(providers, provider) ? providers[provider] : null;
}
function encryptionKey(env = process.env) {
  const value = env.ORGANIZATION_MAIL_KEY || "";
  return /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, "hex") : null;
}
// Production deployments preserve server/.env. Provision the independent key
// there once, only if the existing file is private, not a symlink, and there
// are no credentials to lose. No key is created in test or env-only deployments.
async function provisionEncryptionKey(pool, envFile, env = process.env) {
  if (encryptionKey(env)) return true;
  if (env.ORGANIZATION_MAIL_KEY || env.NODE_ENV === "test") return false;
  const client = await pool.connect();
  let fd;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('tourboard-organization-mail-key'))");
    fd = fs.openSync(envFile, fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) return false;
    const source = fs.readFileSync(fd, "utf8");
    const configured = source.match(/^\s*ORGANIZATION_MAIL_KEY\s*=\s*(.*?)\s*$/m);
    if (configured) {
      const value = configured[1].replace(/^(["'])(.*)\1$/, "$2");
      if (!/^[a-f0-9]{64}$/i.test(value)) return false;
      env.ORGANIZATION_MAIL_KEY = value;
      return true;
    }
    const result = await client.query("SELECT EXISTS(SELECT 1 FROM organization_mail_connections) AS present");
    if (result.rows[0].present) return false;
    const value = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(fd, "\nORGANIZATION_MAIL_KEY=" + value + "\n", "utf8");
    fs.fsyncSync(fd);
    env.ORGANIZATION_MAIL_KEY = value;
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    await client.query("SELECT pg_advisory_unlock(hashtext('tourboard-organization-mail-key'))").catch(() => {});
    client.release();
  }
}
function mailError(message, status = 400) {
  return Object.assign(new Error(message), { status, organizationMail: true });
}
function keyOrThrow() {
  const key = encryptionKey();
  if (!key) throw mailError("Подключение почты временно недоступно. Обратитесь в поддержку TourBoard.", 503);
  return key;
}
function aad(orgId, provider, email, smtp) {
  // Keep the exact legacy format for all three existing providers.
  const data = ["organization-mail-v1", orgId, provider, email];
  if (provider === "custom") data.push(smtp.host, smtp.port, smtp.user);
  return Buffer.from(JSON.stringify(data));
}
function smtpForRow(row) {
  return row.provider === "custom" ? { host: row.smtp_host, port: row.smtp_port, user: row.smtp_user } : null;
}
function encryptPassword(key, orgId, provider, email, password, smtp = null) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(orgId, provider, email, smtp));
  const data = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((x) => x.toString("base64")).join(".");
}
function decryptPassword(key, row) {
  try {
    const [iv, tag, data] = row.encrypted_password.split(".").map((x) => Buffer.from(x, "base64"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad(row.organization_id, row.provider, row.email, smtpForRow(row)));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw mailError("Не удалось открыть подключение почты. Обратитесь к основному администратору.", 503);
  }
}
function validateConnection(input) {
  const provider = input.provider;
  const email = collectionMailbox(input.email);
  if (!providerHost(provider) && provider !== "custom")
    throw mailError("Выберите Яндекс Почту, Почту Mail, Gmail или корпоративную почту.");
  if (!email) throw mailError("Укажите корректный Email.");
  if (provider === "custom") {
    const password = typeof input.password === "string" ? input.password : "";
    if (!password || password.length > 256 || /[\x00-\x1f\x7f]/.test(password)) throw mailError("Введите пароль SMTP.");
    return { provider, email, password, smtp: normalizeCorporateSmtp(input, email) };
  }
  let password = typeof input.password === "string" ? input.password.trim() : "";
  if (password.length < 8 || password.length > 256 || /[\x00-\x1f\x7f]/.test(password))
    throw mailError("Введите пароль приложения (не обычный пароль от почты).");
  if (provider === "gmail") {
    // Google displays its app password in groups of four characters.
    password = password.replace(/ /g, "");
    if (!/^[a-z0-9]{16}$/i.test(password))
      throw mailError("Для Gmail нужен пароль приложения из 16 символов. Включите двухэтапную аутентификацию Google.");
  }
  return { provider, email, password };
}
function createTransport(provider, email, password, nodemailer = require("nodemailer")) {
  const host = providerHost(provider);
  if (!host) throw mailError("Почтовый сервис не поддерживается.");
  return nodemailer.createTransport({
    host,
    port: 465,
    secure: true,
    auth: { user: email, pass: password },
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true, servername: host },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true
  });
}
// Do not return or log raw SMTP replies: a provider may echo addresses,
// message contents or AUTH arguments. Only expose allowlisted diagnostic data.
function smtpFailure(error) {
  if (error.organizationMail) return error;
  const responseCode = Number(error.responseCode);
  const smtpStatus = Number.isInteger(responseCode) && responseCode >= 400 && responseCode <= 599 ? responseCode : null;
  const code = [
    "EAUTH",
    "EENVELOPE",
    "EMESSAGE",
    "ECONNECTION",
    "ETIMEDOUT",
    "ESOCKET",
    "ETLS",
    "EDNS",
    "EPROTOCOL",
    "ESTREAM"
  ].includes(error.code)
    ? error.code
    : null;
  const command = String(error.command || "").toUpperCase();
  const stage =
    ["AUTH", "MAIL FROM", "RCPT TO", "DATA", "CONN", "EHLO", "HELO", "STARTTLS"].find(
      (part) => command === part || command.startsWith(part + " ") || command.startsWith(part + ":")
    ) || null;
  // Inspect the response only for known categories, not as output.
  const reply = String(error.response || "").slice(0, 4096);
  let category = "unknown";
  let message =
    "Не удалось отправить письмо с почты организации. Повторите отправку только убедившись, что письмо не ушло.";
  if (code === "EAUTH" || stage === "AUTH") {
    category = "authentication";
    message = "Почта отклонила вход. Проверьте логин, пароль приложения или SMTP и разрешение на отправку писем.";
  } else if (
    /spam limit exceeded|sending limit|rate limit|too many (?:messages|recipients)|daily.{0,30}limit|quota exceeded/i.test(
      reply
    )
  ) {
    category = "limit";
    message =
      "Почтовый сервис ограничил отправку писем. Проверьте ограничения ящика и дождитесь снятия блокировки. Не повторяйте отправку подряд.";
  } else if (/suspicion of spam|rejected.{0,40}spam|spam.{0,30}reject|unsolicited|похож.{0,20}спам/i.test(reply)) {
    category = "spam";
    message =
      "Почтовый сервис отклонил письмо из-за подозрения на спам. Проверьте уведомления и ограничения в самом почтовом ящике. Не повторяйте отправку подряд.";
  } else if (
    /not owned by auth user|sender address rejected|not authorized to send|sender verification failed/i.test(reply)
  ) {
    category = "sender";
    message =
      "Почтовый сервис не разрешил отправку с подключённого адреса. Проверьте адрес отправителя и разрешения почтового ящика.";
  } else if (smtpStatus === 552 || /message.{0,30}(?:too large|size exceeds)|maximum message size/i.test(reply)) {
    category = "size";
    message =
      "Почтовый сервис отклонил письмо из-за размера. Уменьшите число вариантов или изображений либо отправьте ссылку на подборку.";
  } else if (
    stage === "RCPT TO" ||
    /recipient address rejected|no such user|invalid recipient|bad recipient address/i.test(reply)
  ) {
    category = "recipient";
    message = "Почтовый сервис отклонил адрес получателя. Проверьте правильность Email клиента.";
  } else if (smtpStatus >= 400 && smtpStatus < 500) {
    category = "temporary";
    message =
      "Почтовый сервис временно отклонил письмо. Попробуйте позже; перед повторной отправкой убедитесь, что письмо не ушло.";
  } else if (smtpStatus >= 500) {
    category = "rejected";
    message = "Почтовый сервис отклонил письмо. Проверьте ограничения ящика и передайте код ошибки в поддержку.";
  } else if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ETLS", "EDNS"].includes(code)) {
    category = "connection";
    message =
      "Связь с почтовым сервисом прервалась. Проверьте, не было ли письмо отправлено, прежде чем повторить попытку.";
  }
  const diagnostic = { category, smtpStatus, stage, code };
  const details = [smtpStatus ? "SMTP " + smtpStatus : null, stage, code].filter(Boolean).join(" · ");
  return Object.assign(mailError(message + (details ? " Код: " + details + "." : ""), 502), { diagnostic });
}
async function sendWithTransport(transport, message) {
  try {
    const info = await transport.sendMail(message);
    if (!info.accepted?.length) throw mailError("Почта не приняла письмо к отправке.", 502);
    return info;
  } catch (error) {
    const failure = smtpFailure(error);
    // Nested wrappers (check/transportFor) should report a failure once.
    if (!error.organizationMail && failure.diagnostic)
      console.warn("Organization SMTP failure:", JSON.stringify(failure.diagnostic));
    throw failure;
  }
}
function transportFor(row) {
  const password = decryptPassword(keyOrThrow(), row);
  let transport;
  return {
    async sendMail(msg) {
      // Defer custom DNS until the collection route has charged its attempt quota.
      // Resolve and pin anew for each collection send/check, not for the lifetime of a saved connection.
      transport ||=
        row.provider === "custom"
          ? await createCorporateTransport(smtpForRow(row), password)
          : createTransport(row.provider, row.email, password);
      return sendWithTransport(transport, msg);
    }
  };
}
async function getConnection(pool, orgId) {
  return (
    (await pool.query("SELECT * FROM organization_mail_connections WHERE organization_id=$1", [orgId])).rows[0] || null
  );
}
function publicConnection(row, canConfigure = false) {
  return {
    available: !!encryptionKey(),
    connected: !!row,
    enabled: !!row?.enabled,
    provider: row?.provider || null,
    email: row?.email || null,
    checkedAt: row?.checked_at || null,
    ...(canConfigure && row?.provider === "custom"
      ? {
          smtpHost: row.smtp_host,
          smtpPort: row.smtp_port,
          smtpUser: row.smtp_user === row.email ? "" : row.smtp_user
        }
      : {})
  };
}
async function testSend(transport, email) {
  await sendWithTransport(transport, {
    from: { name: "TourBoard", address: email },
    to: email,
    subject: "Проверка отправки подборок TourBoard",
    text: "Проверочное письмо. Этот почтовый ящик используется для отправки подборок в TourBoard после успешного подключения."
  });
}
async function connect(pool, orgId, input) {
  const key = keyOrThrow();
  const { provider, email, password, smtp } = validateConnection(input);
  const encrypted = encryptPassword(key, orgId, provider, email, password, smtp);
  const transport = smtp ? await createCorporateTransport(smtp, password) : createTransport(provider, email, password);
  await testSend(transport, email);
  const result = await pool.query(
    "INSERT INTO organization_mail_connections(organization_id,provider,email,encrypted_password,enabled,smtp_host,smtp_port,smtp_user) VALUES($1,$2,$3,$4,TRUE,$5,$6,$7) ON CONFLICT(organization_id) DO UPDATE SET provider=EXCLUDED.provider,email=EXCLUDED.email,encrypted_password=EXCLUDED.encrypted_password,smtp_host=EXCLUDED.smtp_host,smtp_port=EXCLUDED.smtp_port,smtp_user=EXCLUDED.smtp_user,enabled=TRUE,checked_at=NOW() RETURNING *",
    [orgId, provider, email, encrypted, smtp?.host || null, smtp?.port || null, smtp?.user || null]
  );
  return publicConnection(result.rows[0], true);
}
async function check(pool, orgId) {
  const row = await getConnection(pool, orgId);
  if (!row) throw mailError("Сначала подключите почту.");
  await testSend(transportFor(row), row.email);
  const result = await pool.query(
    "UPDATE organization_mail_connections SET checked_at=NOW() WHERE organization_id=$1 AND encrypted_password=$2 RETURNING *",
    [orgId, row.encrypted_password]
  );
  if (!result.rows[0]) throw mailError("Подключение изменилось. Обновите страницу.", 409);
  return publicConnection(result.rows[0], true);
}
async function setEnabled(pool, orgId, enabled) {
  if (typeof enabled !== "boolean") throw mailError("Выберите способ отправки.");
  if (enabled) {
    const row = await getConnection(pool, orgId);
    if (!row) throw mailError("Сначала подключите почту.");
    decryptPassword(keyOrThrow(), row);
  }
  const result = await pool.query(
    "UPDATE organization_mail_connections SET enabled=$2 WHERE organization_id=$1 RETURNING *",
    [orgId, enabled]
  );
  if (enabled && !result.rows[0]) throw mailError("Сначала подключите почту.");
  return publicConnection(result.rows[0], true);
}
async function disconnect(pool, orgId) {
  await pool.query("DELETE FROM organization_mail_connections WHERE organization_id=$1", [orgId]);
  return publicConnection(null);
}
async function collectionDelivery(pool, orgId, settings, fallbackFrom, fallbackTransport) {
  const row = orgId ? await getConnection(pool, orgId) : null;
  const headers = collectionMailHeaders(settings, fallbackFrom);
  if (row?.enabled) {
    return {
      transport: transportFor(row),
      from: { name: headers.from.name, address: row.email },
      replyTo: row.email,
      connectedEmail: row.email
    };
  }
  return { transport: fallbackTransport(), ...headers, connectedEmail: null };
}
module.exports = {
  encryptionKey,
  provisionEncryptionKey,
  encryptPassword,
  decryptPassword,
  validateConnection,
  createTransport,
  smtpFailure,
  mailError,
  getConnection,
  publicConnection,
  connect,
  check,
  setEnabled,
  disconnect,
  collectionDelivery
};
