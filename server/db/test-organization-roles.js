"use strict";

const assert = require("node:assert/strict");
const { Client } = require("pg");
const { PostgresStore } = require("./postgres-store");
const { resetEmailFor } = require("../services/auth");
const { startTestServer, session, expectStatus } = require("./server-harness");

const PASS = "role-testing-password";
async function login(s, username, password = PASS) {
  const request = session(s.baseUrl);
  await expectStatus(request, "POST", "/api/auth/login", 200, { username, password });
  return request;
}
async function run(s) {
  const recoveryDb = { organizations: { owner: { settings: { email: "shared@example.com" } } } };
  const employeeRecovery = { id: "staff", role: "admin", adminId: "owner", organizationId: "owner", username: "staff" };
  assert.equal(resetEmailFor(recoveryDb, employeeRecovery), "");
  assert.equal(resetEmailFor(recoveryDb, { ...employeeRecovery, username: "staff@example.com" }), "staff@example.com");
  assert.equal(
    resetEmailFor(recoveryDb, { ...employeeRecovery, settings: { email: "personal@example.com" } }),
    "personal@example.com"
  );

  const creator = await login(s, await s.creatorLogin(), s.creatorPassword);
  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Проверка ролей",
      userLimit: 4,
      analyticsLevel: "basic",
      publishOnSite: true,
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern"],
      crmEnabled: true
    })
  ).json;
  const org = async (key) => {
    await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
      companyName: "Агентство " + key,
      username: "roles-" + key,
      password: PASS,
      adminName: "Администратор " + key,
      email: key + "@example.com",
      tariffId: (tariff.tariff || tariff).id,
      trialPeriod: false,
      periodMonths: 1
    });
    const request = await login(s, "roles-" + key);
    const me = (await expectStatus(request, "GET", "/api/auth/me", 200)).json;
    assert.equal(me.user.primaryAdmin, true);
    return { request, id: me.user.id };
  };
  const employee = async (actor, key) => {
    const created = (
      await expectStatus(actor, "POST", "/api/managers", 201, {
        username: "roles-" + key,
        password: PASS,
        name: "Сотрудник " + key,
        role: "admin"
      })
    ).json.user;
    assert.equal(created.role, "manager", "creation cannot request an elevated role");
    assert.equal(created.primaryAdmin, false);
    return { request: await login(s, "roles-" + key), ...created };
  };
  const a = await org("one"),
    b = await org("two");
  const m = await employee(a.request, "first"),
    colleague = await employee(a.request, "second"),
    foreign = await employee(b.request, "foreign");
  const rolePath = (id) => "/api/managers/" + id + "/role";
  const setRole = (request, id, role, expectedRole, expected = 200, extra = {}) =>
    expectStatus(request, "PATCH", rolePath(id), expected, { role, expectedRole, confirmed: true, ...extra });
  const me = async (request) => (await expectStatus(request, "GET", "/api/auth/me", 200)).json;
  const makeClient = async (request, name) => {
    const c = (await expectStatus(request, "POST", "/api/clients", [200, 201], { name, email: name + "@example.com" }))
      .json;
    return (c.client || c).id;
  };
  const collection = async (request, clientId, title) =>
    (
      await expectStatus(request, "POST", "/api/collections", 201, {
        title,
        clientId,
        template: "modern",
        offers: [{ hotel: "Демо", price: "10000", currency: "RUB" }]
      })
    ).json.id;
  const deal = async (request, clientId, managerId) =>
    (await expectStatus(request, "POST", "/api/crm/deals", 201, { clientId, managerId, destination: "Тест" })).json.id;

  const ownClient = await makeClient(m.request, "client-first"),
    secondClient = await makeClient(colleague.request, "client-second"),
    foreignClient = await makeClient(b.request, "client-foreign");
  const ownCollection = await collection(m.request, ownClient, "Подборка 1");
  const colleagueCollection = await collection(colleague.request, secondClient, "Подборка 2");
  const foreignCollection = await collection(b.request, foreignClient, "Чужая подборка");
  // Public client links work for everyone, but only a user authorized to edit
  // that specific collection gets the management toolbar.
  const guest = session(s.baseUrl);
  const permissions = async (request, id, allowed) => {
    const response = await expectStatus(request, "GET", "/api/collections/" + id, 200);
    assert.equal(response.json.canManageCollection, allowed);
    assert.equal(response.json.id, id);
    assert.equal(response.json.offers.length, 1);
    await expectStatus(request, "GET", "/c/" + id, 200);
  };
  await permissions(guest, ownCollection, false);
  await permissions(creator, ownCollection, false);
  await permissions(a.request, ownCollection, true);
  await permissions(m.request, ownCollection, true);
  await permissions(m.request, colleagueCollection, false);
  await permissions(b.request, ownCollection, false);
  await permissions(foreign.request, ownCollection, false);
  await permissions(a.request, foreignCollection, false);
  await permissions(b.request, foreignCollection, true);
  const loggedOut = await login(s, "roles-one");
  await permissions(loggedOut, ownCollection, true);
  await expectStatus(loggedOut, "POST", "/api/auth/logout", 200);
  await permissions(loggedOut, ownCollection, false);
  const publicResponse = await fetch(s.baseUrl + "/api/collections/" + ownCollection);
  assert.match(publicResponse.headers.get("cache-control"), /no-store/);

  for (const [request, status] of [
    [guest, 401],
    [b.request, 403],
    [foreign.request, 403],
    [colleague.request, 403]
  ]) {
    const collectionPath = "/api/collections/" + ownCollection;
    // Attempts through API or manually entered routes are blocked independently
    // of the visibility of the client-side controls. No SMTP delivery is attempted.
    await expectStatus(request, "PATCH", collectionPath, status, { template: "modern" });
    await expectStatus(request, "POST", collectionPath, status, { title: "Not authorized" });
    await expectStatus(request, "POST", collectionPath + "/shares", status, { source: "telegram" });
    await expectStatus(request, "POST", collectionPath + "/email", status, {});
    if (status === 403) {
      await expectStatus(request, "GET", "/edit/" + ownCollection, 403);
      await expectStatus(request, "GET", "/social-templates?collectionId=" + ownCollection + "&network=telegram", 403);
    }
  }
  await expectStatus(m.request, "GET", "/edit/" + ownCollection, 200);
  await expectStatus(m.request, "GET", "/social-templates?collectionId=" + ownCollection + "&network=telegram", 200);
  await expectStatus(m.request, "PATCH", "/api/collections/" + ownCollection, 200, { template: "modern" });
  await expectStatus(m.request, "PATCH", "/api/clients/" + ownClient, 200, {
    email: "client-first@example.com",
    collectionId: ownCollection
  });
  await expectStatus(b.request, "PATCH", "/api/clients/" + ownClient, 403, {
    email: "forbidden@example.com",
    collectionId: ownCollection
  });
  await expectStatus(colleague.request, "PATCH", "/api/clients/" + ownClient, 403, {
    email: "forbidden@example.com",
    collectionId: ownCollection
  });
  assert.equal((await expectStatus(guest, "GET", "/api/collections/" + ownCollection, 200)).json.title, "Подборка 1");
  const ownDeal = await deal(m.request, ownClient, m.id);
  const secondDeal = await deal(colleague.request, secondClient, colleague.id);
  const foreignDeal = await deal(b.request, foreignClient, foreign.id);
  await expectStatus(m.request, "GET", "/api/organization", 403);
  await expectStatus(m.request, "GET", "/api/managers?includeOwner=1", 403);
  await setRole(m.request, m.id, "admin", "manager", 403);
  await setRole(a.request, a.id, "manager", "admin", 403);
  await setRole(a.request, foreign.id, "admin", "manager", 404);
  await setRole(b.request, m.id, "admin", "manager", 404);
  await setRole(a.request, m.id, "creator", "manager", 400);
  await setRole(a.request, m.id, "admin", "manager", 400, { confirmed: false });
  await expectStatus(a.request, "DELETE", "/api/managers/" + a.id, 403);
  const before = (await expectStatus(a.request, "GET", "/api/organization", 200)).json;
  const store = new PostgresStore(s.dbUrl);
  const snapshot = await store.load();
  const promoted = (await setRole(a.request, m.id, "admin", "manager")).json.user;
  assert.equal(promoted.id, m.id);
  assert.equal(promoted.managerId, m.managerId);
  assert.equal(promoted.adminId, a.id);
  assert.equal(promoted.organizationId, a.id);
  assert.equal(promoted.primaryAdmin, false);
  assert.equal((await me(m.request)).user.role, "admin", "existing session has new role");
  await permissions(m.request, ownCollection, true);
  await permissions(m.request, colleagueCollection, true);
  await permissions(m.request, foreignCollection, false);
  assert.equal((await me(m.request)).access.organizationId, a.id);
  assert.equal((await expectStatus(m.request, "GET", "/api/crm/access", 200)).json.allowed, true);
  assert.equal(
    (await expectStatus(m.request, "GET", "/api/organization", 200)).json.userUsage.userCount,
    before.userUsage.userCount
  );
  let employees = (await expectStatus(m.request, "GET", "/api/managers", 200)).json;
  assert.deepEqual(new Set(employees.map((u) => u.id)), new Set([m.id, colleague.id]));
  const all = (await expectStatus(m.request, "GET", "/api/managers?includeOwner=1", 200)).json;
  assert.equal(all[0].id, a.id);
  assert.equal(all[0].primaryAdmin, true);
  assert.equal(all.find((u) => u.id === m.id).role, "admin");
  assert.equal((await expectStatus(creator, "GET", "/api/organizations", 200)).json.length, 2);
  await expectStatus(m.request, "GET", "/api/creator/events", 403);
  await setRole(m.request, a.id, "manager", "admin", 403);
  await setRole(m.request, foreign.id, "admin", "manager", 404);
  await expectStatus(m.request, "DELETE", "/api/managers/" + a.id, 403);
  await expectStatus(m.request, "DELETE", "/api/managers/" + m.id, 403);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + secondDeal, 200);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + secondDeal + "/finance", 200);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + foreignDeal, 404);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + foreignDeal + "/finance", 404);
  const exportResult = await expectStatus(m.request, "GET", "/api/clients/export?format=csv", 200);
  assert.match(exportResult.text, /client-second/);
  assert.doesNotMatch(exportResult.text, /client-foreign/);
  const collections = (await expectStatus(m.request, "GET", "/api/collections", 200)).json;
  assert.ok(collections.some((c) => c.id === colleagueCollection));
  assert.ok(!collections.some((c) => c.id === foreignCollection));
  const createdDuringAdmin = await collection(m.request, secondClient, "Подборка администратора");
  const assignedDuringAdmin = await deal(a.request, secondClient, m.id);
  // Names in the cabinet come from each administrator's personal profile,
  // including records created before the profile was edited.
  const ownerClient = await makeClient(a.request, "client-owner");
  const ownerCollection = await collection(a.request, ownerClient, "Подборка владельца");
  const ownerDeal = await deal(a.request, ownerClient, null);
  const delegatedDeal = await deal(m.request, ownClient, m.id);
  const rename = async (request, name) => {
    const saved = (await expectStatus(request, "POST", "/api/settings", 200, { name })).json;
    assert.equal(saved.settings.name, name.trim());
    assert.equal((await me(request)).user.name, saved.user.name);
    const access = (await expectStatus(request, "GET", "/api/crm/access", 200)).json;
    assert.equal(access.name, saved.user.name);
    assert.equal(access.role, "admin");
    return saved.user.name;
  };
  assert.equal(await rename(a.request, "   "), "Администратор one", "empty personal name falls back to account name");
  assert.equal(await rename(a.request, "  Елена Орлова  "), "Елена Орлова");
  assert.equal(await rename(m.request, "Павел Соколов"), "Павел Соколов");
  const names = new Map(
    (await expectStatus(m.request, "GET", "/api/collections", 200)).json.map((c) => [c.id, c.managerName])
  );
  assert.equal(names.get(ownerCollection), "Елена Орлова");
  assert.equal(names.get(ownCollection), "Павел Соколов");
  assert.equal(names.get(createdDuringAdmin), "Павел Соколов");
  assert.equal(names.get(colleagueCollection), "Сотрудник second");
  assert.ok(!names.has(foreignCollection));
  const historyName = async (request, id, name) => {
    const path = "/api/crm/deals/" + id;
    const detail = (await expectStatus(request, "GET", path, 200)).json;
    assert.ok(
      detail.history.items.some((e) => e.actor === name),
      "recent history must use the actual actor"
    );
    const full = (await expectStatus(request, "GET", path + "/history?q=" + encodeURIComponent(name), 200)).json;
    assert.ok(full.items.length > 0);
    assert.ok(full.items.every((e) => e.actor === name));
  };
  await historyName(m.request, ownerDeal, "Елена Орлова");
  await historyName(a.request, delegatedDeal, "Павел Соколов");
  await historyName(m.request, assignedDuringAdmin, "Елена Орлова");
  await expectStatus(b.request, "GET", "/api/crm/deals/" + ownerDeal + "/history", 404);
  assert.equal((await me(b.request)).user.name, "Администратор two");
  assert.equal((await me(colleague.request)).user.name, "Сотрудник second");

  const task = (
    await expectStatus(a.request, "POST", "/api/crm/tasks", 201, {
      dealId: assignedDuringAdmin,
      assigneeId: m.id,
      type: "call",
      text: "Уточнить пожелания"
    })
  ).json.id;
  const settings = { ...before, companyName: "Агентство после изменения" };
  await expectStatus(m.request, "POST", "/api/organization", 403, {
    ...settings,
    email: "foreign-recovery@example.com"
  });
  await expectStatus(m.request, "POST", "/api/organization", 200, settings);
  assert.equal((await expectStatus(a.request, "GET", "/api/organization", 200)).json.companyName, settings.companyName);
  assert.notEqual(
    (await expectStatus(b.request, "GET", "/api/organization", 200)).json.companyName,
    settings.companyName
  );
  const third = await employee(m.request, "third");
  assert.equal(third.organizationId, a.id);
  await expectStatus(m.request, "POST", "/api/managers", 409, {
    username: "roles-over-limit",
    password: PASS,
    name: "Лишний сотрудник"
  });
  await setRole(m.request, colleague.id, "admin", "manager");
  assert.equal((await me(colleague.request)).user.role, "admin");
  await setRole(a.request, m.id, "manager", "manager", 409);
  await setRole(colleague.request, m.id, "manager", "admin");
  assert.equal((await me(m.request)).user.role, "manager");
  await permissions(m.request, ownCollection, true);
  await permissions(m.request, colleagueCollection, false);
  await permissions(m.request, foreignCollection, false);
  await expectStatus(m.request, "GET", "/api/managers", 403);
  await expectStatus(m.request, "GET", "/api/organization", 403);
  await expectStatus(m.request, "GET", "/api/clients/export?format=csv", 403);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + secondDeal + "/finance", [403, 404]);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + ownDeal, 200);
  await expectStatus(m.request, "GET", "/api/crm/deals/" + assignedDuringAdmin, 200);
  const ownCollections = (await expectStatus(m.request, "GET", "/api/collections", 200)).json;
  assert.ok(ownCollections.some((c) => c.id === ownCollection));
  assert.ok(ownCollections.some((c) => c.id === createdDuringAdmin));
  assert.ok(!ownCollections.some((c) => c.id === colleagueCollection));
  // A role can be revoked by the delegated admin themselves, then cannot be re-granted by that account.
  await setRole(colleague.request, colleague.id, "manager", "admin");
  await setRole(colleague.request, colleague.id, "admin", "manager", 403);
  const db = new Client({ connectionString: s.dbUrl });
  await db.connect();
  try {
    const rows = await db.query("SELECT id,role,payload,organization_id FROM users WHERE id=ANY($1::text[])", [
      [a.id, m.id, colleague.id, third.id]
    ]);
    assert.equal(rows.rows.find((u) => u.id === a.id).role, "admin");
    for (const u of rows.rows.filter((u) => u.id !== a.id)) {
      assert.equal(u.role, "manager");
      assert.equal(u.payload.role, "manager");
      assert.equal(u.organization_id, a.id);
    }
    const journal = await db.query(
      "SELECT actor_user_id,payload FROM system_events WHERE organization_id=$1 AND event_type='organization_user_role_changed' ORDER BY occurred_at,id",
      [a.id]
    );
    assert.equal(journal.rowCount, 4);
    assert.deepEqual(
      journal.rows.map((r) => r.payload.targetUserId),
      [m.id, colleague.id, m.id, colleague.id]
    );
    assert.equal(journal.rows[2].actor_user_id, colleague.id);
    assert.equal(journal.rows[2].payload.previousRole, "admin");
    assert.equal(journal.rows[2].payload.newRole, "manager");
    const persisted = await db.query("SELECT id,manager_id FROM crm_deals WHERE id=ANY($1::text[])", [
      [ownDeal, assignedDuringAdmin]
    ]);
    assert.ok(persisted.rows.every((r) => r.manager_id === m.id));
    const taskRow = await db.query("SELECT assignee_id,organization_id FROM crm_tasks WHERE id=$1", [task]);
    assert.equal(taskRow.rows[0].assignee_id, m.id);
    assert.equal(taskRow.rows[0].organization_id, a.id);
    // Exercise the stale snapshot independently without modifying production data.
    const currentSnapshot = await store.load();
    const stale = JSON.parse(JSON.stringify(currentSnapshot));
    stale.users[m.id].role = "admin";
    await store.persist(stale);
    assert.equal((await store.load()).users[m.id].role, "manager", "queued older snapshots cannot restore access");
    assert.equal(snapshot.users[m.id].role, "manager");
    assert.equal((await db.query("SELECT count(*)::int AS n FROM organizations")).rows[0].n, 2);
  } finally {
    await db.end();
    await store.close();
  }
}

// The tariff counts active accounts, including the owner and delegated admins, not historical
// employees. Deleting an employee disables the account rather than removing its audit records.
async function testActiveUserUsage(s) {
  const creator = await login(s, await s.creatorLogin(), s.creatorPassword);
  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Проверка лимита сотрудников",
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern"],
      crmEnabled: true
    })
  ).json;
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Агентство проверки лимита",
    username: "usage-owner",
    password: PASS,
    adminName: "Основной администратор",
    email: "usage-owner@example.com",
    tariffId: (tariff.tariff || tariff).id,
    trialPeriod: false,
    periodMonths: 1
  });
  const owner = await login(s, "usage-owner");
  const orgId = (await expectStatus(owner, "GET", "/api/auth/me", 200)).json.user.id;
  const create = (key, expected = 201, byCreator = false) =>
    expectStatus(byCreator ? creator : owner, "POST", byCreator ? "/api/users" : "/api/managers", expected, {
      username: "usage-" + key,
      name: "Сотрудник " + key,
      password: PASS,
      ...(byCreator ? { adminId: orgId, role: "manager" } : {})
    });
  const usage = async (count, expectedLimit = 5) => {
    const current = (await expectStatus(owner, "GET", "/api/organization", 200)).json.userUsage;
    assert.deepEqual(
      current,
      {
        userCount: count,
        userLimit: expectedLimit,
        unlimited: false,
        remaining: Math.max(0, expectedLimit - count),
        overLimit: count > expectedLimit
      },
      "My tariff must count only active members and free places"
    );
    const organizations = (await expectStatus(creator, "GET", "/api/organizations", 200)).json;
    const record = organizations.find((org) => org.id === orgId);
    assert.ok(record);
    assert.equal(record.userCount, count, "Creator organization count must match My tariff");
    assert.equal(record.userLimit, expectedLimit);
    assert.equal(record.overLimit, count > expectedLimit);
    const members = (await expectStatus(owner, "GET", "/api/managers?includeOwner=1", 200)).json;
    assert.equal(members.length, count, "usage must match the active employee list (including owner)");
    assert.equal(members[0].id, orgId, "owner occupies one place");
    return members;
  };
  await usage(1);
  const ids = [];
  for (let i = 1; i <= 4; i++) ids.push((await create("staff-" + i)).json.user.id);
  await usage(5);
  await create("blocked-manager", 409);
  await create("blocked-creator", 409, true);
  // A promoted employee is still in the same organization and must occupy one place.
  await expectStatus(owner, "PATCH", "/api/managers/" + ids[0] + "/role", 200, {
    role: "admin",
    expectedRole: "manager",
    confirmed: true
  });
  await expectStatus(owner, "PATCH", "/api/managers/" + ids[1] + "/role", 200, {
    role: "admin",
    expectedRole: "manager",
    confirmed: true
  });
  await usage(5);
  const delegated = await login(s, "usage-staff-1");
  for (const id of ids.slice(1)) await expectStatus(owner, "DELETE", "/api/managers/" + id, 200);
  const active = await usage(2);
  assert.deepEqual(new Set(active.map((member) => member.id)), new Set([orgId, ids[0]]));
  assert.equal((await expectStatus(delegated, "GET", "/api/organization", 200)).json.userUsage.userCount, 2);
  const db = new Client({ connectionString: s.dbUrl });
  await db.connect();
  try {
    const records = (await db.query("SELECT id,role,payload FROM users WHERE organization_id=$1", [orgId])).rows;
    assert.equal(records.length, 5, "old users remain in the database for history");
    for (const id of ids.slice(1)) {
      const row = records.find((item) => item.id === id);
      assert.equal(row.payload.disabled, true);
    }
    assert.equal(records.find((item) => item.id === ids[1]).role, "admin", "disabled admins are excluded too");
  } finally {
    await db.end();
  }
  // Existing sessions and disabled logins must not be reactivated when a new slot becomes free.
  const guest = session(s.baseUrl);
  await expectStatus(guest, "POST", "/api/auth/login", 401, { username: "usage-staff-2", password: PASS });
  await create("replacement-1");
  await usage(3);
  await create("replacement-2", 201, true);
  await usage(4);
  await create("replacement-3");
  await usage(5);
  await create("blocked-again-manager", 409);
  await create("blocked-again-creator", 409, true);
}

(async () => {
  const s = await startTestServer({ name: "organization_roles" });
  try {
    await run(s);
    await testActiveUserUsage(s);
    console.log(
      "Organization roles: promotion, delegation, demotion, owner protection, isolation, active users, tariff limits and records OK"
    );
  } catch (error) {
    console.error(s.output.join(""));
    throw error;
  } finally {
    await s.stop();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
