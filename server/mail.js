"use strict";

const DEFAULT_HOST = "smtp.spaceweb.ru";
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
  return {
    host: env[prefix + "HOST"] || env.SMTP_HOST || DEFAULT_HOST,
    port: Number(env[prefix + "PORT"] || env.SMTP_PORT || DEFAULT_PORT),
    secure: String(env[prefix + "SECURE"] ?? env.SMTP_SECURE ?? "true").toLowerCase() === "true",
    user,
    pass,
    from
  };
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

module.exports = { channelConfig, createMailTransportFactory };
