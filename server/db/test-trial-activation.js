"use strict";

const assert = require("node:assert/strict");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { startFakeSmtp } = require("./fake-smtp");
const { NO_LOGIN, NO_COLLECTION, trialActivationEmail } = require("../trial-activation-emails");
const { createTrialActivationService } = require("../services/trial-activation");
const PASSWORD = "test-activation-password";
const MIN = 60 * 1000,
  DAY = 24 * 60 * MIN;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setupToken(message) {
  const match = message.text.match(/\/create-password\?token=([A-Za-z0-9%_-]+)/);
  assert.ok(match, "setup mail contains a one-time link");
  return decodeURIComponent(match[1]);
}
function optOutToken(message) {
  const match = message.text.match(/\/trial-reminders\/stop#([A-Za-z0-9_-]{43})/);
  assert.ok(match, "reminder contains an opaque opt-out link");
  return match[1];
}
function isReminder(message) {
  return message.text.includes("/trial-reminders/stop#");
}

async function run(s, smtp, db) {
  const unsafe = createTrialActivationService({
    pool: {
      query: async () => {
        throw Error("unsafe recipient must not be enrolled");
      }
    }
  });
  await unsafe.enroll("invalid", "first,second@example.com");

  const creator = session(s.baseUrl),
    guest = session(s.baseUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: await s.creatorLogin(),
    password: s.creatorPassword
  });
  await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Агентство (Тестовый период)",
    userLimit: 5,
    analyticsLevel: "basic",
    periodPrices: { 1: 0, 3: 0, 6: 0, 12: 0 },
    availableTemplates: ["modern"],
    crmEnabled: true
  });
  let ip = 1;
  const signup = async (key, expectedEmailSent = true) => {
    const email = "activation." + key + "@example.com";
    const response = await expectStatus(
      guest,
      "POST",
      "/api/public/trial",
      201,
      { email },
      { "X-Forwarded-For": "192.0.2." + ip++ }
    );
    assert.equal(response.json.emailSent, expectedEmailSent);
    const result = await db.query("SELECT organization_id FROM trial_registry WHERE normalized_email=$1", [email]);
    const id = result.rows[0].organization_id;
    const messages = smtp.messages.filter((m) => m.to.includes(email));
    return {
      email,
      id,
      original: expectedEmailSent ? setupToken(messages.find((m) => m.text.includes("/create-password?token="))) : null
    };
  };
  const reminders = (account) => smtp.messages.filter((m) => m.to.includes(account.email) && isReminder(m));
  const deliveries = async (account) =>
    (
      await db.query(
        "SELECT * FROM notification_deliveries WHERE organization_id=$1 AND notification_type=ANY($2::text[]) ORDER BY scheduled_for",
        [account.id, [NO_LOGIN, NO_COLLECTION]]
      )
    ).rows;
  const state = async (account) =>
    (await db.query("SELECT * FROM trial_activation_state WHERE organization_id=$1", [account.id])).rows[0];
  const status = async (account, type) => (await deliveries(account)).find((r) => r.notification_type === type)?.status;
  const waitStatus = async (account, type, expected) => {
    for (let i = 0; i < 100; i++) {
      if ((await status(account, type)) === expected) return;
      await wait(100);
    }
    assert.equal(await status(account, type), expected, account.email + " " + type);
  };
  async function advance(account, elapsed) {
    // Change only time, never fake successful user events, in the disposable test DB.
    const start = new Date(Date.now() - elapsed).toISOString();
    await db.query("BEGIN");
    try {
      await db.query("UPDATE trial_activation_state SET access_sent_at=$2 WHERE organization_id=$1", [
        account.id,
        start
      ]);
      await db.query(
        `UPDATE notification_deliveries SET scheduled_for=$2::timestamptz+
         CASE WHEN notification_type=$3 THEN interval '20 minutes' ELSE interval '24 hours' END
         WHERE organization_id=$1 AND notification_type=ANY($4::text[])`,
        [account.id, start, NO_LOGIN, [NO_LOGIN, NO_COLLECTION]]
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }
  async function createPassword(token, password = PASSWORD, expected = 200) {
    return expectStatus(session(s.baseUrl), "POST", "/api/auth/account-setup/complete", expected, {
      token,
      password,
      confirmPassword: password
    });
  }
  async function signIn(account, password = PASSWORD) {
    const client = session(s.baseUrl);
    await expectStatus(client, "POST", "/api/auth/login", 200, { username: account.email, password });
    return client;
  }

  // First reminder for a user who has not set a password, then second reminder
  // after login without a saved collection. Check durations, original link and no duplicate.
  const a = await signup("a");
  const rows = await deliveries(a),
    initial = await state(a);
  assert.equal(rows.length, 2);
  assert.ok(initial.access_sent_at);
  assert.equal(new Date(rows[0].scheduled_for) - new Date(initial.access_sent_at), 20 * MIN);
  assert.equal(new Date(rows[1].scheduled_for) - new Date(initial.access_sent_at), DAY);
  await wait(400);
  assert.equal(reminders(a).length, 0, "no reminder is sent early");
  await advance(a, 21 * MIN);
  await waitStatus(a, NO_LOGIN, "sent");
  const first = reminders(a)[0],
    newToken = setupToken(first);
  assert.notEqual(newToken, a.original);
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM account_setup_tokens WHERE user_id=$1 AND used_at IS NULL", [a.id]))
      .rows[0].n,
    2,
    "both links remain usable until one is consumed"
  );
  const attempts = await Promise.all([
    createPassword(a.original, PASSWORD, [200, 400, 409]),
    createPassword(newToken, PASSWORD, [200, 400, 409])
  ]);
  assert.equal(
    attempts.filter((x) => x.status === 200).length,
    1,
    "concurrent valid links permit exactly one password creation"
  );
  assert.equal(
    (await db.query("SELECT count(*)::int AS n FROM account_setup_tokens WHERE user_id=$1 AND used_at IS NULL", [a.id]))
      .rows[0].n,
    0
  );
  assert.equal((await state(a)).first_login_at, null, "creating a password is not a successful login");
  await signIn(a);
  assert.ok((await state(a)).first_login_at);
  await advance(a, DAY + MIN);
  await waitStatus(a, NO_COLLECTION, "sent");
  assert.equal(reminders(a).length, 2);
  assert.ok(reminders(a)[1].text.includes("/cabinet"));
  assert.ok(!reminders(a)[1].text.includes("/create-password?token="));
  await wait(500);
  assert.equal(reminders(a).length, 2, "no duplicate after repeated worker passes");
  const sanitized = await deliveries(a);
  assert.ok(
    sanitized.every(
      (r) => !JSON.stringify(r.payload).includes(newToken) && !JSON.stringify(r.payload).includes(optOutToken(first))
    )
  );

  // Log in and save a collection, then delete it. Neither reminder applies.
  const b = await signup("b");
  await createPassword(b.original);
  const bClient = await signIn(b);
  const client = (
    await expectStatus(bClient, "POST", "/api/clients", [200, 201], {
      name: "Тестовый клиент",
      email: "sample@example.com"
    })
  ).json;
  const collection = (
    await expectStatus(bClient, "POST", "/api/collections", 201, {
      clientId: (client.client || client).id,
      title: "Учебная подборка",
      template: "modern",
      offers: [{ hotel: "Демо", price: "10000", currency: "RUB" }]
    })
  ).json.id;
  assert.ok((await state(b)).first_collection_at, "first saving is durable");
  await expectStatus(bClient, "DELETE", "/api/collections/" + collection, 200);
  assert.ok((await state(b)).first_collection_at, "deleting a collection cannot erase the activation event");
  await advance(b, DAY + MIN);
  await waitStatus(b, NO_LOGIN, "skipped");
  await waitStatus(b, NO_COLLECTION, "skipped");
  assert.equal(reminders(b).length, 0);

  // The actual opt-out page is read-only until confirmation. A token can only
  // cancel its original account's pending reminders; repeated opt-out is safe.
  const c = await signup("c");
  await advance(c, 21 * MIN);
  await waitStatus(c, NO_LOGIN, "sent");
  const opt = optOutToken(reminders(c)[0]);
  const page = await expectStatus(guest, "GET", "/trial-reminders/stop", 200);
  assert.match(page.text, /Отключить напоминания/);
  assert.equal((await state(c)).opted_out_at, null);
  await expectStatus(guest, "POST", "/api/public/trial-reminders/stop", 400, { token: "invalid" });
  await expectStatus(guest, "POST", "/api/public/trial-reminders/stop", 200, { token: opt });
  await expectStatus(guest, "POST", "/api/public/trial-reminders/stop", 200, { token: opt });
  assert.ok((await state(c)).opted_out_at);
  assert.equal(await status(c, NO_COLLECTION), "cancelled");
  assert.equal((await state(a)).opted_out_at, null);
  await advance(c, DAY + MIN);
  await wait(350);
  assert.equal(reminders(c).length, 1);

  // A pre-release registration is not enrolled, even on an explicit resend.
  const cutoff = (
    await db.query("SELECT applied_at FROM schema_migrations WHERE version='037_trial_activation_reminders.sql'")
  ).rows[0].applied_at;
  await db.query(
    "UPDATE schema_migrations SET applied_at=NOW()+INTERVAL '1 hour' WHERE version='037_trial_activation_reminders.sql'"
  );
  const old = await signup("old");
  assert.equal(await state(old), undefined);
  await db.query("UPDATE schema_migrations SET applied_at=$1 WHERE version='037_trial_activation_reminders.sql'", [
    cutoff
  ]);
  await expectStatus(guest, "POST", "/api/public/trial/resend-setup-link", 200, { email: old.email });
  assert.equal((await deliveries(old)).length, 0);

  // Failed initial setup email does not start either timer. A confirmed resend
  // activates the schedule exactly once. A failed reminder is not retried.
  const failedEmail = "activation.failed@example.com";
  smtp.rejectRecipients.add(failedEmail);
  const failed = await signup("failed", false);
  assert.equal((await state(failed)).access_sent_at, null);
  assert.equal((await deliveries(failed)).length, 0);
  smtp.rejectRecipients.delete(failedEmail);
  await expectStatus(guest, "POST", "/api/public/trial/resend-setup-link", 200, { email: failed.email });
  assert.equal((await deliveries(failed)).length, 2);
  assert.ok((await state(failed)).access_sent_at);
  smtp.rejectRecipients.add(failedEmail);
  await advance(failed, 21 * MIN);
  await waitStatus(failed, NO_LOGIN, "unknown");
  const uncertain = (await deliveries(failed))[0];
  assert.equal(uncertain.attempts, 1);
  smtp.rejectRecipients.delete(failedEmail);
  await expectStatus(creator, "POST", "/api/notification-deliveries/" + uncertain.id + "/resolve", 409, {
    action: "retry"
  });
  await wait(400);
  assert.equal(reminders(failed).length, 0);
  // Expire the organization's trial in the test database before the next due reminder.
  await db.query(
    "UPDATE organizations SET payload=jsonb_set(payload,'{accessExpiresAt}',to_jsonb((NOW()-interval '1 minute')::text)) WHERE id=$1",
    [failed.id]
  );
  await advance(failed, DAY + MIN);
  await waitStatus(failed, NO_COLLECTION, "cancelled");
  assert.equal(reminders(failed).length, 0);

  // If the process missed the first window, never deliver both together.
  // The second email adapts to a visitor who still needs to set a password.
  const d = await signup("late");
  await advance(d, DAY + MIN);
  await waitStatus(d, NO_LOGIN, "skipped");
  await waitStatus(d, NO_COLLECTION, "sent");
  assert.equal(reminders(d).length, 1);
  assert.ok(reminders(d)[0].text.includes("/create-password?token="));
  // An existing password but no successful login results in a login CTA.
  const e = await signup("password");
  await createPassword(e.original);
  await advance(e, 21 * MIN);
  await waitStatus(e, NO_LOGIN, "sent");
  assert.equal(reminders(e).length, 1);
  assert.ok(reminders(e)[0].text.includes("/login"));
  assert.ok(!reminders(e)[0].text.includes("/create-password?token="));

  // The sent-message journal, not sensitive content, is retained.
  const journal = await db.query(
    "SELECT count(*)::int AS n FROM system_events WHERE event_type='trial_activation_email_sent'"
  );
  assert.equal(journal.rows[0].n, 5);
  const email = trialActivationEmail(NO_COLLECTION, { optOutToken: "a".repeat(43), setupToken: null });
  assert.match(email.html, /С телефона можно создать подборку вручную/);
  assert.doesNotMatch(email.html, /↗/);
  console.log(
    "Trial activation reminders: new registrations, 20 min/24 h, real SMTP, CTA variants, link concurrency, login and deletion-resistant collection markers, opt-out, stale/failed access, no duplicates OK"
  );
}

(async () => {
  const smtp = await startFakeSmtp();
  const s = await startTestServer({
    name: "trial_activation",
    env: { ...smtp.env(), TRIAL_ACTIVATION_TEST_INTERVAL_MS: "200" }
  });
  const db = new Client({ connectionString: s.dbUrl });
  await db.connect();
  try {
    await run(s, smtp, db);
  } catch (error) {
    console.error(s.output.join(""));
    throw error;
  } finally {
    await db.end();
    await s.stop();
    await smtp.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
