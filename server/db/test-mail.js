"use strict";

const assert = require("node:assert/strict");
const { channelConfig, createMailTransportFactory, collectionMailHeaders } = require("../mail");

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

const headers = (settings) => collectionMailHeaders(settings, "TourBoard <offers@tourboard.online>");
assert.deepEqual(headers({ companyName: 'Туроператор "Рюкзак путешествий"', email: "reservation@bagtravels.ru" }), {
  from: { name: 'Туроператор "Рюкзак путешествий"', address: "reservation=bagtravels.ru@tourboard.online" },
  replyTo: "reservation@bagtravels.ru"
});
assert.deepEqual(headers({ companyName: "  Another Travel  ", email: " sales+team@example.com " }), {
  from: { name: "Another Travel", address: "sales+team=example.com@tourboard.online" },
  replyTo: "sales+team@example.com"
});
assert.deepEqual(headers({ companyName: " ", email: "info@example.org" }), {
  from: { name: "TourBoard", address: "info=example.org@tourboard.online" },
  replyTo: "info@example.org"
});
for (const email of [
  "",
  "invalid",
  "a..b@example.org",
  "a@-example.org",
  "a@x..org",
  "a@example.org,b@example.org",
  "a@example.org\r\nBcc:x@example.org",
  "a@пример.рф"
]) {
  assert.deepEqual(headers({ companyName: "Travel", email }), {
    from: { name: "Travel", address: "offers@tourboard.online" },
    replyTo: undefined
  });
}
const longEmail = "a".repeat(60) + "@example.org";
assert.deepEqual(headers({ email: longEmail }), {
  from: { name: "TourBoard", address: "offers@tourboard.online" },
  replyTo: longEmail
});
const boundaryEmail = "a".repeat(52) + "@example.org";
assert.equal(headers({ email: boundaryEmail }).from.address, boundaryEmail.replace("@", "=") + "@tourboard.online");
assert.equal(headers({ email: "a".repeat(53) + "@example.org" }).from.address, "offers@tourboard.online");
assert.equal(headers({ companyName: "Travel\r\nBcc: other@example.org" }).from.name, "Travel  Bcc: other@example.org");
assert.deepEqual(collectionMailHeaders({ companyName: "Travel" }, "Custom <offers@example.test>"), {
  from: { name: "Travel", address: "offers@example.test" },
  replyTo: undefined
});
assert.equal(factory.getFrom("info"), "TourBoard <info@example.test>");
assert.equal(factory.getFrom("offers"), "TourBoard <offers@example.test>");

console.log("Mail channel tests passed");

require("./test-collection-email-layout");
