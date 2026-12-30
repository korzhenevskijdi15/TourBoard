"use strict";

const assert = require("node:assert/strict");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { PostgresStore } = require("./postgres-store");
const { COLLECTION_SIGNAL_TYPES, SIGNAL_TYPES } = require("../services/messenger-policy");
const { messengerAllowed } = require("../services/messenger-access");
const { issueLinkToken, consumeLinkToken } = require("../services/messenger-connections");
const { runMessengerQueue, collectCollectionSignals } = (() => {
  const { runMessengerQueue } = require("../services/messenger-queue");
  const { collectCollectionSignals } = require("../services/messenger-collection-signals");
  return { runMessengerQueue, collectCollectionSignals };
})();

async function main() {
  // No real provider tokens, network or notifications. The real queue uses a recording transport.
  const server = await startTestServer({
    name: "collection_messengers",
    env: { MAX_BOT_TOKEN: "", TELEGRAM_BOT_TOKEN: "" }
  });
  const store = new PostgresStore(server.dbUrl);
  const sql = new Client({ connectionString: server.dbUrl });
  await sql.connect();
  try {
    const creator = session(server.baseUrl);
    await expectStatus(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    const details = {
      name: "Старт 0.5",
      publishOnSite: true,
      periodPrices: { 1: 1000 },
      userLimit: 5,
      availableTemplates: ["modern"],
      analyticsLevel: "basic",
      crmEnabled: false,
      maxEnabled: true,
      telegramEnabled: false
    };
    const tariff = (await expectStatus(creator, "POST", "/api/tariffs", 201, details)).json;
    assert.deepEqual(tariff.messengerSignalTypes, COLLECTION_SIGNAL_TYPES);
    const team = (
      await expectStatus(creator, "POST", "/api/tariffs", 201, { ...details, name: "Команда 1.0", crmEnabled: true })
    ).json;
    assert.deepEqual(team.messengerSignalTypes, SIGNAL_TYPES);
    await expectStatus(creator, "PATCH", "/api/tariffs/" + tariff.id, 400, {
      ...details,
      messengerSignalTypes: ["crm_booking_request"]
    });
    const limited = (
      await expectStatus(creator, "PATCH", "/api/tariffs/" + tariff.id, 200, {
        ...details,
        messengerSignalTypes: ["crm_share_first_opened", "crm_contact_clicked"]
      })
    ).json;
    assert.deepEqual(limited.messengerSignalTypes, ["crm_share_first_opened", "crm_contact_clicked"]);
    await expectStatus(creator, "PATCH", "/api/tariffs/" + tariff.id, 200, {
      ...details,
      messengerSignalTypes: [...COLLECTION_SIGNAL_TYPES]
    });
    const publicTariffs = (await expectStatus(creator, "GET", "/api/public/tariffs", 200)).json;
    assert.deepEqual(publicTariffs.find((t) => t.id === tariff.id).messengerSignalTypes, COLLECTION_SIGNAL_TYPES);

    const makeOrg = async (slug, tariffId) => {
      await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
        companyName: "Тестовое агентство " + slug,
        username: "test-" + slug,
        password: "notification-test-pass",
        adminName: "Администратор",
        email: slug + "@example.com",
        tariffId,
        trialPeriod: false,
        periodMonths: 1
      });
      const request = session(server.baseUrl);
      await expectStatus(request, "POST", "/api/auth/login", 200, {
        username: "test-" + slug,
        password: "notification-test-pass"
      });
      const user = (await expectStatus(request, "GET", "/api/auth/me", 200)).json.user;
      return { id: user.id, request };
    };
    const org = await makeOrg("start", tariff.id),
      foreign = await makeOrg("foreign", tariff.id),
      crm = await makeOrg("team", team.id);
    const createManager = async (org, slug) => {
      const u = (
        await expectStatus(org.request, "POST", "/api/managers", 201, {
          username: "manager-" + slug,
          password: "notification-test-pass",
          name: "Менеджер " + slug
        })
      ).json.user;
      const request = session(server.baseUrl);
      await expectStatus(request, "POST", "/api/auth/login", 200, {
        username: "manager-" + slug,
        password: "notification-test-pass"
      });
      return { id: u.id, request };
    };
    const manager = await createManager(org, "own"),
      colleague = await createManager(org, "other");
    const defaults = (await expectStatus(manager.request, "GET", "/api/messengers/preferences", 200)).json;
    assert.deepEqual(defaults.availableSignalTypes, COLLECTION_SIGNAL_TYPES);
    assert.deepEqual(defaults.signalTypes, ["crm_share_first_opened", "crm_contact_clicked"]);
    assert.equal(defaults.collectionOnly, true);
    const preferences = { ...defaults, signalTypes: [...COLLECTION_SIGNAL_TYPES], scope: "own", quietEnabled: false };
    await expectStatus(manager.request, "POST", "/api/messengers/preferences", 400, {
      ...preferences,
      signalTypes: [...COLLECTION_SIGNAL_TYPES, "crm_booking_request"]
    });
    await expectStatus(manager.request, "POST", "/api/messengers/preferences", 400, {
      ...preferences,
      signalTypes: ["crm_share_high_interest"]
    });
    await expectStatus(manager.request, "POST", "/api/messengers/preferences", 400, {
      ...preferences,
      scope: "organization"
    });
    for (const a of [manager, colleague, foreign])
      await expectStatus(a.request, "POST", "/api/messengers/preferences", 200, preferences);
    await expectStatus(org.request, "POST", "/api/messengers/preferences", 200, {
      ...preferences,
      scope: "organization"
    });
    const crmPreferences = (await expectStatus(crm.request, "GET", "/api/messengers/preferences", 200)).json;
    assert.deepEqual(crmPreferences.availableSignalTypes, SIGNAL_TYPES);
    assert.equal(crmPreferences.collectionOnly, false);

    await sql.query(
      "UPDATE messenger_platform_settings SET enabled=TRUE,updated_at=NOW() WHERE provider IN ('max','telegram')"
    );
    let state = await store.load();
    const read = () => state;
    assert.equal(await messengerAllowed(store.pool, read, manager.id, org.id, "max"), true);
    assert.equal(await messengerAllowed(store.pool, read, manager.id, org.id, "telegram"), false);
    assert.equal(await messengerAllowed(store.pool, read, manager.id, foreign.id, "max"), false);
    assert.equal(await messengerAllowed(store.pool, read, manager.id, org.id, "max", "crm_booking_request"), false);
    assert.equal(await messengerAllowed(store.pool, read, crm.id, crm.id, "max", "crm_booking_request", "crm"), true);
    for (const [a, orgId, chat] of [
      [org, org.id, "1001"],
      [manager, org.id, "1002"],
      [colleague, org.id, "1003"],
      [foreign, foreign.id, "1004"]
    ]) {
      const token = await issueLinkToken(store.pool, { userId: a.id, organizationId: orgId, provider: "max" });
      assert(
        await consumeLinkToken(store.pool, {
          token,
          provider: "max",
          chatId: chat,
          authorize: (u, o) => messengerAllowed(store.pool, read, u, o, "max")
        })
      );
    }
    const makeShare = async (a, title, source = "max") => {
      const client = (
        await expectStatus(a.request, "POST", "/api/clients", [200, 201], {
          name: "Тестовый клиент " + title,
          email: "test@example.com"
        })
      ).json;
      const col = (
        await expectStatus(a.request, "POST", "/api/collections", 201, {
          title,
          clientId: (client.client || client).id,
          template: "modern",
          offers: [{ hotel: "Демо", price: "10000", currency: "RUB" }]
        })
      ).json.id;
      const s = (await expectStatus(a.request, "POST", "/api/collections/" + col + "/shares", 201, { source })).json;
      return { col, share: s.id, token: new URL(s.trackingUrl).pathname.split("/").pop() };
    };
    const s = await makeShare(manager, "Тестовая подборка"),
      unopened = await makeShare(manager, "Не открыта"),
      late = await makeShare(manager, "Открыта позднее"),
      other = await makeShare(colleague, "Подборка коллеги"),
      archived = await makeShare(manager, "Архивная"),
      sentEmail = await makeShare(manager, "Письмо отправлено", "email"),
      unsentEmail = await makeShare(manager, "Письмо не отправлено", "email");
    const guest = session(server.baseUrl);
    const view = async (share, actor = guest, headers = {}) =>
      expectStatus(actor, "POST", "/api/analytics/view", 200, { collectionId: share.col, token: share.token }, headers);
    await view(s);
    await view(s);
    assert.equal((await view(s, manager.request)).json.counted, false);
    assert.equal((await view(s, guest, { "User-Agent": "PreviewBot" })).json.counted, false);
    await expectStatus(guest, "POST", "/api/analytics/action", 200, {
      collectionId: s.col,
      token: s.token,
      action: "contact_click"
    });
    await expectStatus(guest, "POST", "/api/analytics/action", 200, {
      collectionId: s.col,
      token: s.token,
      action: "booking_click"
    });
    await view(other);
    await view(archived);
    // Time travel only in the isolated database, after actual API calls have persisted.
    await sql.query(
      "UPDATE analytics_shares SET created_at=NOW()-INTERVAL '48 hours 5 minutes' WHERE id=ANY($1::text[])",
      [[unopened.share, late.share, sentEmail.share, unsentEmail.share]]
    );
    await sql.query(
      "INSERT INTO analytics_events(id,share_id,collection_id,organization_id,event_type,created_at,payload) VALUES('sent-email-test',$1,$2,$3,'email_sent',NOW()-INTERVAL '48 hours 5 minutes','{}'::jsonb)",
      [sentEmail.share, sentEmail.col, org.id]
    );
    await sql.query(
      "UPDATE collections SET payload=jsonb_set(payload,'{archivedAt}',to_jsonb(NOW()::text)) WHERE id=$1",
      [archived.col]
    );
    state = await store.load();
    assert.equal(
      (await sql.query("SELECT COUNT(*)::int AS n FROM crm_deals WHERE organization_id=$1", [org.id])).rows[0].n,
      0
    );
    // The test clock advances 48 hours after establishing the real connections and preferences.
    await sql.query("UPDATE messenger_connections SET connected_at=NOW()-INTERVAL '1 hour'");
    await sql.query("UPDATE messenger_preferences SET updated_at=NOW()-INTERVAL '1 hour'");
    await sql.query("UPDATE messenger_platform_settings SET updated_at=NOW()-INTERVAL '1 hour' WHERE provider='max'");
    // Collect the 48h job, then open the late share before actual delivery.
    await collectCollectionSignals(store.pool, ["max"], [org.id, foreign.id]);
    assert(
      (
        await sql.query("SELECT 1 FROM messenger_outbox WHERE share_id=$1 AND event_type='crm_share_not_opened'", [
          late.share
        ])
      ).rowCount > 0
    );
    await sql.query(
      "INSERT INTO analytics_events(id,share_id,collection_id,organization_id,event_type,created_at,payload) VALUES('late-test',$1,$2,$3,'page_view',NOW(),'{}'::jsonb)",
      [late.share, late.col, org.id]
    );
    state = await store.load();
    const messages = [];
    const transports = {
      max: {
        send: async (m) => {
          messages.push(m);
          return { status: "sent" };
        }
      }
    };
    const hour = new Date().getUTCHours();
    const quietStart = String(hour).padStart(2, "0") + ":00";
    const quietEnd = String((hour + 1) % 24).padStart(2, "0") + ":00";
    await sql.query(
      "UPDATE messenger_preferences SET quiet_enabled=TRUE,time_zone='UTC',quiet_start=$2,quiet_end=$3 WHERE user_id=$1",
      [manager.id, quietStart, quietEnd]
    );
    await runMessengerQueue({ pool: store.pool, read, transports, publicUrl: "https://tourboard.example" });
    assert.equal(messages.filter((m) => m.chatId === "1002").length, 0, "quiet hours postpone the manager's messages");
    await sql.query("UPDATE messenger_preferences SET quiet_enabled=FALSE WHERE user_id=$1", [manager.id]);
    await sql.query("UPDATE messenger_outbox SET next_attempt_at=NOW() WHERE user_id=$1 AND status='pending'", [
      manager.id
    ]);
    await runMessengerQueue({ pool: store.pool, read, transports, publicUrl: "https://tourboard.example" });
    const managerMessages = messages.filter((m) => m.chatId === "1002");
    const forShare = managerMessages.filter((m) => m.text.includes("Тестовая подборка"));
    assert.equal(forShare.length, 3, JSON.stringify(managerMessages));
    assert(forShare.some((m) => m.text.includes("открыл подборку")));
    assert(forShare.some((m) => m.text.includes("повторно")));
    assert(forShare.some((m) => m.text.includes("нажал на контакт")));
    assert(managerMessages.some((m) => m.text.includes("Не открыта") && m.text.includes("48 часов")));
    assert(managerMessages.some((m) => m.text.includes("Письмо отправлено") && m.text.includes("48 часов")));
    assert(!messages.some((m) => m.text.includes("Письмо не отправлено")));

    assert(
      !managerMessages.some(
        (m) =>
          m.text.includes("Подборка коллеги") ||
          m.text.includes("Архивная") ||
          m.text.includes("бронирование") ||
          m.text.includes("Повышенная активность")
      )
    );
    assert(!messages.some((m) => m.chatId === "1004"));
    assert(messages.some((m) => m.chatId === "1001" && m.text.includes("Подборка коллеги")));
    assert(messages.some((m) => m.chatId === "1003" && m.text.includes("Подборка коллеги")));
    for (const m of messages) {
      assert(!m.text.includes("/crm"));
      assert(m.buttons.length === 1 && m.buttons[0].url.includes("/c/"));
    }
    assert.equal(
      (
        await sql.query(
          "SELECT COUNT(*)::int AS n FROM messenger_outbox WHERE share_id=$1 AND event_type='crm_share_not_opened' AND status='sent'",
          [late.share]
        )
      ).rows[0].n,
      0
    );
    const count = messages.length;
    await runMessengerQueue({ pool: store.pool, read, transports, publicUrl: "https://tourboard.example" });
    assert.equal(messages.length, count, "no duplicated delivery");
    assert.equal(
      (await sql.query("SELECT COUNT(*)::int AS n FROM crm_deals WHERE organization_id=$1", [org.id])).rows[0].n,
      0
    );

    // Tariff restriction overrides a user's saved choices and pending deliveries.
    await expectStatus(creator, "PATCH", "/api/tariffs/" + tariff.id, 200, {
      ...details,
      telegramEnabled: true,
      messengerSignalTypes: ["crm_share_first_opened"]
    });
    const filtered = (await expectStatus(manager.request, "GET", "/api/messengers/preferences", 200)).json;
    assert.deepEqual(filtered.availableSignalTypes, ["crm_share_first_opened"]);
    assert.deepEqual(filtered.signalTypes, ["crm_share_first_opened"]);
    await expectStatus(manager.request, "POST", "/api/messengers/preferences", 400, {
      ...preferences,
      signalTypes: ["crm_contact_clicked"]
    });
    state = await store.load();
    assert.equal(await messengerAllowed(store.pool, read, manager.id, org.id, "max", "crm_contact_clicked"), false);
    assert.equal(await messengerAllowed(store.pool, read, manager.id, org.id, "max", "crm_share_first_opened"), true);
    assert.equal(
      await messengerAllowed(store.pool, read, manager.id, org.id, "telegram", "crm_share_first_opened"),
      true
    );
    console.log(
      "Collection messenger notifications: configurable tariff flags/types, no-CRM access, all four events, scopes, stale/archived filtering, no CRM links or deals, deduplication passed."
    );
  } finally {
    await sql.end();
    await store.pool.end();
    await server.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
