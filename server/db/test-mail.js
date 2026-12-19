"use strict";

const assert = require("node:assert/strict");
const { channelConfig, createMailTransportFactory } = require("../mail");

const env = {
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "465",
  SMTP_SECURE: "true",
  SMTP_USER: "legacy-offers@example.test",
  SMTP_PASS: "legacy-offers-pass",
  SMTP_FROM: "TourBoard <offers@example.test>",
  SMTP_INFO_USER: "info@example.test",
  SMTP_INFO_PASS: "info-secret",
  SMTP_INFO_FROM: "TourBoard <info@example.test>"
};
const offers = channelConfig("offers", env);
const info = channelConfig("info", env);
assert.equal(offers.user, "legacy-offers@example.test");
assert.equal(offers.pass, "legacy-offers-pass");
assert.equal(offers.from, "TourBoard <offers@example.test>");
assert.equal(info.user, "info@example.test");
assert.equal(info.pass, "info-secret");
assert.equal(info.from, "TourBoard <info@example.test>");
assert.notEqual(offers.user, info.user);
assert.throws(() => channelConfig("other", env), /Неизвестный почтовый канал/);

const smtpBz = channelConfig("info", { SMTP_INFO_PASS: "x" });
assert.equal(smtpBz.host, "connect.smtp.bz", "SMTP.BZ is the default relay");
assert.equal(smtpBz.port, 465);
assert.equal(smtpBz.secure, true, "port 465 uses implicit TLS");
const starttls = channelConfig("offers", { SMTP_PORT: "2525", SMTP_OFFERS_PASS: "x" });
assert.equal(starttls.secure, false, "port 2525 upgrades via STARTTLS");
assert.equal(
  channelConfig("offers", { SMTP_PORT: "587", SMTP_SECURE: "true" }).secure,
  true,
  "explicit SMTP_SECURE wins"
);

const created = [];
const factory = createMailTransportFactory({
  env,
  loadNodemailer: () => ({
    createTransport: (config) => {
      const transport = { config, sendMail: async () => ({ messageId: "test" }) };
      created.push(transport);
      return transport;
    }
  })
});
const offersTransport = factory.getTransport("offers");
const infoTransport = factory.getTransport("info");
assert.equal(factory.getTransport("offers"), offersTransport, "offers transport is cached independently");
assert.equal(factory.getTransport("info"), infoTransport, "info transport is cached independently");
assert.notEqual(offersTransport, infoTransport, "channels must not share an SMTP transport");
assert.equal(created.length, 2);
assert.equal(factory.getFrom("offers"), "TourBoard <offers@example.test>");
assert.equal(factory.getFrom("info"), "TourBoard <info@example.test>");
assert.throws(
  () =>
    createMailTransportFactory({
      env: { SMTP_PASS: "only-offers" },
      loadNodemailer: () => ({ createTransport: () => ({}) })
    }).getTransport("info"),
  /SMTP_INFO_PASS/
);

console.log("Mail channel tests passed");
