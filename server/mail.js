"use strict";

// SMTP.BZ relay: tourboard.online has SPF and DKIM (smtpbz._domainkey) for it.
const DEFAULT_HOST = "connect.smtp.bz";
const DEFAULT_PORT = 465;

function channelConfig(channel, env = process.env) {
  if (channel !== "offers" && channel !== "info") {
    throw new Error("Неизвестный почтовый канал: " + channel);
  }
  const prefix = "SMTP_" + channel.toUpperCase() + "_";
  const legacyOffers = channel === "offers";
  const user =
    env[prefix + "USER"] ||
    (legacyOffers ? env.SMTP_USER : "") ||
    (channel === "offers" ? "offers@tourboard.online" : "info@tourboard.online");
  const pass = env[prefix + "PASS"] || (legacyOffers ? env.SMTP_PASS : "") || "";
  const from =
    env[prefix + "FROM"] ||
    (legacyOffers ? env.SMTP_FROM : "") ||
    (channel === "offers" ? "TourBoard <offers@tourboard.online>" : "TourBoard <info@tourboard.online>");
  const port = Number(env[prefix + "PORT"] || env.SMTP_PORT || DEFAULT_PORT);
  // Port 465 is implicit TLS; 587/2525/25 start plain and upgrade via STARTTLS.
  const secureSetting = env[prefix + "SECURE"] ?? env.SMTP_SECURE;
  return {
    host: env[prefix + "HOST"] || env.SMTP_HOST || DEFAULT_HOST,
    port,
    secure:
      secureSetting == null || secureSetting === "" ? port === 465 : String(secureSetting).toLowerCase() === "true",
    user,
    pass,
    from
  };
}

// Accept one ASCII dot-atom mailbox, never an address list or a header value.
function collectionMailbox(value) {
  const email = String(value || "").trim();
  if (email.length > 254) return "";
  const parts = email.split("@");
  if (parts.length !== 2) return "";
  const [local, domain] = parts;
  const dotAtom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
  if (local.length > 64 || !dotAtom.test(local)) return "";
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return "";
  return email;
}

function collectionMailHeaders(settings = {}, fallbackFrom = channelConfig("offers").from) {
  const name =
    String(settings.companyName || "")
      .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ")
      .trim() || "TourBoard";
  const replyTo = collectionMailbox(settings.email) || undefined;
  const alias = replyTo ? replyTo.replace("@", "=") : "";
  const configuredAddress = String(fallbackFrom).match(/<([^<>]+)>\s*$/)?.[1] || fallbackFrom;
  const fallbackAddress = collectionMailbox(configuredAddress) || "offers@tourboard.online";
  const address = alias && alias.length <= 64 ? alias + "@tourboard.online" : fallbackAddress;
  return { from: { name, address }, replyTo };
}

function createMailTransportFactory({ env = process.env, loadNodemailer = () => require("nodemailer") } = {}) {
  const transports = new Map();
  function getConfig(channel) {
    const config = channelConfig(channel, env);
    if (!config.pass) {
      const variable = channel === "offers" ? "SMTP_OFFERS_PASS (или SMTP_PASS)" : "SMTP_INFO_PASS";
      throw new Error("SMTP-канал " + channel + " не настроен: задайте " + variable + " в server/.env");
    }
    return config;
  }
  function getTransport(channel = "info") {
    if (transports.has(channel)) return transports.get(channel);
    const config = getConfig(channel),
      nodemailer = loadNodemailer();
    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: { user: config.user, pass: config.pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000
    });
    transports.set(channel, transport);
    return transport;
  }
  function getFrom(channel = "info") {
    return channelConfig(channel, env).from;
  }
  return { getTransport, getFrom, getConfig };
}

module.exports = { channelConfig, createMailTransportFactory, collectionMailbox, collectionMailHeaders };
