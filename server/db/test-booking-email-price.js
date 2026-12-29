"use strict";

// Exercise the actual public booking route with only the DB and SMTP stubbed.
// Compare both agency email formats to the actual browser renderer.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createCollectionsRoutes } = require("../routes/collections");

const source = fs.readFileSync(path.join(__dirname, "../public/booking.js"), "utf8");
const summary = { innerHTML: "", querySelector: () => null };
const context = vm.createContext({
  URLSearchParams,
  location: { search: "" },
  document: {
    getElementById: (id) => (id === "bookingSummary" ? summary : { addEventListener() {} })
  }
});
vm.runInContext(source.slice(0, source.indexOf("async function load()")), context);

const space = (s) => s.replace(/[\u00a0\u202f]/g, " ");
const cases = [
  ["modern", { price: "120 000", currency: "RUB", discountPercent: 10 }, "108 000 ₽"],
  ["route", { price: "950", currency: "EUR", discountPercent: 10 }, "855 €"],
  ["cards-scroll", { price: "120 000 ₽", currency: "RUB", discountPercent: 10 }, "108 000 ₽"],
  ["premium", { price: "100 000", discountPercent: 15 }, "85 000 ₽"],
  ["simple", { price: "75 000", currency: "RUB" }, "75 000 ₽"],
  ["journal", { price: "1500 CHF", currency: "CHF", discountPercent: 10 }, "1 350 CHF"],
  ["detailed", { price: "120 000", currency: "RUB", discountPercent: 0 }, "120 000 ₽"],
  ["travel", { price: "", currency: "EUR", discountPercent: 10 }, "Цена уточняется"],
  ["route", { price: "По запросу", currency: "RUB" }, "По запросу"],
  ["modern", { price: "950,50", currency: "EUR", discountPercent: 10 }, "855 €"],
  ["modern", { price: "1000", currency: "USD", discountPercent: 100 }, "0 $"]
];

async function main() {
  const admin = { id: "org", role: "admin", name: "Анна" };
  const db = {
    users: { org: admin },
    organizations: { org: { id: "org", tariffId: "tariff", accessType: "paid", settings: {} } },
    tariffs: { tariff: { id: "tariff", name: "Команда" } },
    clients: {},
    collections: {}
  };
  const messages = [];
  const inbox = [];
  const handler = createCollectionsRoutes({
    body: async (req) => req.input,
    collectionOrganizationId: () => "org",
    currentUser: () => null,
    organizationTemplates: () => null,
    orgSettingsFor: () => ({ email: "office@example.test" }),
    read: () => db,
    send: (res, status, payload) => Object.assign(res, { status, payload }),
    pgStore: {
      pool: {
        query: async (sql, args) => {
          if (sql.startsWith("SELECT id,status FROM crm_inbox")) return { rowCount: 0, rows: [] };
          if (sql.startsWith("INSERT INTO booking_consents")) return { rowCount: 1 };
          if (sql.startsWith("INSERT INTO crm_inbox")) {
            inbox.push({ payload: JSON.parse(args[5]), status: args[6] });
            return { rowCount: 1 };
          }
          throw Error("Unexpected DB call");
        }
      }
    },
    resetMailTransport: () => ({
      sendMail: async (mail) => {
        messages.push(mail);
        return { messageId: "test" };
      }
    }),
    mailFrom: () => "sender@example.test"
  });

  for (let i = 0; i < cases.length; i++) {
    const [template, data, expected] = cases[i];
    const id = "test-collection-" + i;
    const offer = { hotel: "Отель Север", ...data };
    db.collections[id] = {
      id,
      adminId: "org",
      ownerId: "org",
      title: "Тестовая подборка",
      template,
      offers: [{ hotel: "Другой отель", price: "999999", currency: "USD" }, offer]
    };
    const publicResponse = {};
    await handler({ method: "GET" }, publicResponse, new URL("https://example.test/api/collections/" + id), db);
    assert.equal(publicResponse.status, 200);
    context.collection = publicResponse.payload;
    context.offer = publicResponse.payload.offers[1];
    vm.runInContext("renderOffer(collection, offer)", context);
    const displayed = summary.innerHTML.match(/<strong>([^<]*)<\/strong>/)[1];
    assert.equal(space(displayed), expected, "browser reference: " + template);

    const res = {};
    await handler(
      {
        method: "POST",
        headers: {},
        socket: { remoteAddress: "192.0.2." + (i + 1) },
        input: {
          collectionId: id,
          offerIndex: 1,
          name: "Тестовый клиент",
          email: "visitor@example.test",
          privacyConsent: true,
          price: "1",
          currency: "USD",
          discountPercent: 100
        }
      },
      res,
      new URL("https://example.test/api/booking-request"),
      db
    );
    assert.equal(res.status, 200);
    const mail = messages.at(-1);
    assert.equal(mail.to, "office@example.test");
    assert.equal(mail.replyTo, "office@example.test");
    assert.equal(space(mail.text.match(/^Цена: (.*)$/m)[1]), expected, "plain email: " + template);
    const htmlPrice = mail.html.match(/>Цена<\/td><td[^>]*>([^<]*)<\/td>/)[1];
    assert.equal(space(htmlPrice), expected, "HTML email: " + template);
    assert.match(mail.text, /Объект: Отель Север/);
    assert.doesNotMatch(mail.text, /Другой отель|999999/);
    const entry = inbox.at(-1);
    assert.equal(entry.status, "pending");
    const { copiedAt, selectedOfferIndex, ...originalOffer } = entry.payload.offer;
    assert.equal(selectedOfferIndex, 1);
    assert.ok(copiedAt);
    assert.deepEqual(originalOffer, offer, "CRM receives the original stored offer unchanged");
  }
  assert.equal(messages.length, cases.length);
  assert.equal(inbox.length, cases.length);
  console.log(
    "Booking email price tests passed: browser/HTML/plain parity, stored offer, currencies, discounts and CRM payload."
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
