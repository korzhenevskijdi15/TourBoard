"use strict";

// Public trial registration end to end, on a real server with a test mail server:
// the visitor registers, gets the password link by email, creates a password and signs in.

const assert = require("node:assert/strict");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { startFakeSmtp } = require("./fake-smtp");
const { assertAccountSetupUsefulLinks } = require("./account-setup-email-assertions");

const TRIAL_EMAIL = "trial.visitor@example.com";
const CREATOR_EMAIL = "creator.notices@example.com";

async function main() {
  const smtp = await startFakeSmtp();
  const server = await startTestServer({ name: "trial", env: smtp.env() });
  try {
    await runScenario(server, smtp);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
    await smtp.close();
  }
}

function setupTokenFrom(message) {
  const match = message.text.match(/\/create-password\?token=([A-Za-z0-9%_-]+)/);
  assert.ok(match, "the email contains the password link");
  return decodeURIComponent(match[1]);
}

async function runScenario(server, smtp) {
  const { baseUrl } = server;
  const guest = session(baseUrl);

  const page = await expectStatus(guest, "GET", "/trial-request", 200);
  assert.match(page.type, /text\/html/);

  // Without the trial tariff the registration is closed.
  await expectStatus(guest, "POST", "/api/public/trial", 503, { email: TRIAL_EMAIL });

  const creator = session(baseUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: await server.creatorLogin(),
    password: server.creatorPassword
  });
  await expectStatus(creator, "POST", "/api/creator/notification-settings", 200, { email: CREATOR_EMAIL });
  await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Агентство (Тестовый период)",
    userLimit: 5,
    analyticsLevel: "basic",
    periodPrices: { 1: 0, 3: 0, 6: 0, 12: 0 },
    availableTemplates: ["modern"]
  });

  const registered = await expectStatus(guest, "POST", "/api/public/trial", 201, { email: TRIAL_EMAIL });
  assert.equal(registered.json.emailSent, true);
  assert.equal(registered.json.days, 7);

  // The organization starts with blank contacts and the trial tariff.
  const db = new Client({ connectionString: server.dbUrl });
  await db.connect();
  let organizationId;
  try {
    const registry = await db.query("SELECT organization_id FROM trial_registry WHERE normalized_email=$1", [
      TRIAL_EMAIL
    ]);
    assert.equal(registry.rowCount, 1, "the email is recorded in the trial registry");
    organizationId = registry.rows[0].organization_id;
    const notice = await db.query(
      "SELECT 1 FROM notification_deliveries WHERE notification_type='creator_event_new_organization' AND organization_id=$1",
      [organizationId]
    );
    assert.equal(notice.rowCount, 1, "the Creator is notified about the new organization");
    const tokens = await db.query("SELECT 1 FROM account_setup_tokens WHERE user_id=$1 AND used_at IS NULL", [
      organizationId
    ]);
    assert.equal(tokens.rowCount, 1, "a one-time password link is issued");
  } finally {
    await db.end();
  }
  const organizations = (await expectStatus(creator, "GET", "/api/organizations", 200)).json;
  const list = Array.isArray(organizations) ? organizations : organizations.organizations || organizations.items || [];
  assert.ok(
    list.some((item) => item.id === organizationId),
    "the Creator sees the trial organization"
  );

  // The same email cannot register twice.
  await expectStatus(guest, "POST", "/api/public/trial", [400, 409], { email: TRIAL_EMAIL });

  assert.ok(
    smtp.messages.some((message) => message.to.includes(CREATOR_EMAIL)),
    "the Creator gets an email about the new organization"
  );
  const setupMail = smtp.messages.find((message) => message.to.includes(TRIAL_EMAIL));
  assert.ok(setupMail, "the setup email is sent to the visitor");
  assertAccountSetupUsefulLinks(setupMail);
  const firstToken = setupTokenFrom(setupMail);

  // A repeated link replaces the first one; asking again at once is rate limited.
  await expectStatus(guest, "POST", "/api/public/trial/resend-setup-link", 200, { email: TRIAL_EMAIL });
  await expectStatus(guest, "POST", "/api/public/trial/resend-setup-link", 429, { email: TRIAL_EMAIL });
  const resent = smtp.messages.filter((message) => message.to.includes(TRIAL_EMAIL)).pop();
  assertAccountSetupUsefulLinks(resent);
  const token = setupTokenFrom(resent);
  assert.notEqual(token, firstToken, "the repeated email carries a new link");

  const password = "trial-password-123";
  await expectStatus(guest, "POST", "/api/auth/account-setup/complete", 400, {
    token: firstToken,
    password,
    confirmPassword: password
  });
  await expectStatus(guest, "POST", "/api/auth/account-setup/complete", 200, {
    token,
    password,
    confirmPassword: password
  });

  const visitor = session(baseUrl);
  await expectStatus(visitor, "POST", "/api/auth/login", 200, { username: TRIAL_EMAIL, password });
  const me = await expectStatus(visitor, "GET", "/api/auth/me", 200);
  assert.equal(me.json.user.role, "admin");
  assert.equal(me.json.access.accessType, "trial");
  assert.equal(me.json.access.tariffName, "Агентство (Тестовый период)");

  // The new organization starts with blank contacts, not the sample agency's details.
  const organization = (await expectStatus(visitor, "GET", "/api/organization", 200)).json;
  assert.equal(organization.companyName, "Моя организация");
  assert.equal(organization.email, TRIAL_EMAIL);
  for (const field of ["address", "website", "phone", "telegram", "whatsapp", "max", "vk"])
    assert.equal(organization[field], "", "contact field " + field + " starts blank");
}

main()
  .then(() =>
    console.log(
      "Trial flow test passed: registration, trial registry, Creator notice, blank contacts, setup email, resend limit, password creation and sign-in."
    )
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
