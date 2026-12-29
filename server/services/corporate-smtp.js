"use strict";

const dns = require("node:dns/promises");
const net = require("node:net");
const os = require("node:os");
const tls = require("node:tls");

function smtpConfigError(message, status = 400) {
  return Object.assign(new Error(message), { status, organizationMail: true });
}

// A hostname, never a URL, a numeric address, a local suffix or a user-supplied port.
function normalizeSmtpHost(value) {
  const host = typeof value === "string" ? value.trim().toLowerCase() : "";
  const parts = host.split(".");
  if (
    host.length > 253 ||
    net.isIP(host) ||
    parts.length < 2 ||
    !parts.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    !/^[a-z][a-z0-9-]*$/.test(parts.at(-1)) ||
    /(?:^|\.)(?:localhost|local|internal|lan|home|invalid|onion)$/.test(host) ||
    /(?:^|\.)tourboard\.online$/.test(host)
  ) {
    throw smtpConfigError("Укажите публичное DNS-имя SMTP-сервера без протокола, IP-адреса и порта.");
  }
  return host;
}

function normalizeCorporateSmtp(input, email) {
  const host = normalizeSmtpHost(input.smtpHost);
  const port =
    input.smtpPort === 465 || input.smtpPort === "465"
      ? 465
      : input.smtpPort === 587 || input.smtpPort === "587"
        ? 587
        : null;
  if (!port) throw smtpConfigError("Выберите защищённый порт 465 (SSL/TLS) или 587 (STARTTLS).");
  const user = (typeof input.smtpUser === "string" && input.smtpUser.trim()) || email;
  if (!user || user.length > 254 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(user))
    throw smtpConfigError("Укажите корректный логин SMTP.");
  return { host, port, user };
}

// Fail closed for all special-use IPv4, non-global IPv6, transition tunnels
// and the address of the server itself. Validate every DNS answer before use.
const blocked = new net.BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4]
])
  blocked.addSubnet(address, bits, "ipv4");
const globalV6 = new net.BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [address, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20]
])
  blocked.addSubnet(address, bits, "ipv6");

function localAddressList(interfaces) {
  if (interfaces === undefined) {
    try {
      interfaces = os.networkInterfaces();
    } catch {
      throw smtpConfigError("Не удалось проверить безопасность SMTP-адреса. Попробуйте позже.", 503);
    }
  }
  const local = new net.BlockList();
  for (const list of Object.values(interfaces || {})) {
    for (const entry of list || []) {
      const address = String(entry.address || "").split("%")[0];
      const family = net.isIP(address);
      if (family) local.addAddress(address, family === 4 ? "ipv4" : "ipv6");
    }
  }
  return local;
}
function isPublicSmtpAddress(address, local = localAddressList()) {
  if (typeof address !== "string" || address.includes("%")) return false;
  const family = net.isIP(address);
  if (!family) return false;
  const type = family === 4 ? "ipv4" : "ipv6";
  if (family === 6 && !globalV6.check(address, "ipv6")) return false;
  return !blocked.check(address, type) && !local.check(address, type);
}
async function resolvePublicSmtpHost(host, { lookup = dns.lookup, local = localAddressList(), timeoutMs = 5000 } = {}) {
  const name = normalizeSmtpHost(host);
  let timer;
  let records;
  try {
    records = await Promise.race([
      lookup(name, { all: true, verbatim: true }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("DNS lookup timeout")), timeoutMs);
        timer.unref?.();
      })
    ]);
  } catch {
    throw smtpConfigError("Не удалось найти SMTP-сервер. Проверьте его DNS-имя и доступность.", 502);
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(records) || !records.length)
    throw smtpConfigError("Не удалось найти SMTP-сервер. Проверьте его DNS-имя.", 502);
  if (
    !records.every(
      (record) => isPublicSmtpAddress(record?.address, local) && net.isIP(record.address) === record.family
    )
  )
    throw smtpConfigError(
      "SMTP-сервер должен быть доступен по публичному адресу. Внутренние и служебные адреса запрещены."
    );
  // Pin a validated literal IP, preferring IPv4 for networks without IPv6.
  // Nodemailer receives the IP, not the user-controlled host, so there is no
  // second hostname resolution. The certificate is still checked for the DNS name.
  return (records.find((record) => record.family === 4) || records[0]).address;
}

async function createCorporateTransport(smtp, password, { lookup, local, nodemailer = require("nodemailer") } = {}) {
  const normalized = normalizeCorporateSmtp(
    { smtpHost: smtp.host, smtpPort: smtp.port, smtpUser: smtp.user },
    smtp.user
  );
  const address = await resolvePublicSmtpHost(normalized.host, { lookup, local });
  return nodemailer.createTransport({
    host: address,
    servername: normalized.host,
    port: normalized.port,
    secure: normalized.port === 465,
    requireTLS: normalized.port === 587,
    ignoreTLS: false,
    opportunisticTLS: false,
    auth: { user: normalized.user, pass: password },
    tls: {
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
      servername: normalized.host,
      checkServerIdentity: (_hostname, certificate) => tls.checkServerIdentity(normalized.host, certificate)
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true
  });
}

module.exports = {
  normalizeSmtpHost,
  normalizeCorporateSmtp,
  localAddressList,
  isPublicSmtpAddress,
  resolvePublicSmtpHost,
  createCorporateTransport
};
