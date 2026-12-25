"use strict";

const { randomUUID } = require("node:crypto");
const { organizationAccessState } = require("../subscription-access");
const { collectionOrganizationId } = require("./collections");

const MIGRATION = "036_first_run_onboarding.sql";
const WINDOW_MS = 14 * 86400000;
const inactive = { step: "inactive" };
const terminal = new Set(["done", "skipped"]);

function ownedCollection(db, user, collectionId) {
  const c = db.collections?.[collectionId];
  return c &&
    c.ownerId === user.id &&
    collectionOrganizationId(db, c) === organizationAccessState(db, user).organizationId &&
    !c.archivedAt &&
    Array.isArray(c.offers) &&
    c.offers.length
    ? c
    : null;
}

function view(row) {
  if (!row) return { step: "new" };
  if (terminal.has(row.step)) return { step: row.step };
  return { step: row.step, mode: row.mode, collectionId: row.collection_id, runId: row.run_id };
}

async function eligible(pool, db, user) {
  if (!user || !["admin", "manager"].includes(user.role) || organizationAccessState(db, user)?.restricted) return false;
  const created = Date.parse(user.createdAt || "");
  if (!Number.isFinite(created) || created > Date.now() || Date.now() - created > WINDOW_MS) return false;
  const result = await pool.query("SELECT applied_at FROM schema_migrations WHERE version=$1", [MIGRATION]);
  return !!result.rowCount && created >= new Date(result.rows[0].applied_at).getTime();
}

/** Progress is account-scoped, not a localStorage preference. Terminal states never restart. */
async function onboardingRoute(req, res, db, context) {
  const { currentUser, send, body, pgStore } = context;
  const user = currentUser(req);
  if (!user) return send(res, 401, { error: "Не авторизован" });
  if (!(await eligible(pgStore.pool, db, user))) return send(res, 200, inactive);
  const pool = pgStore.pool;
  if (req.method === "GET") {
    const { rows } = await pool.query("SELECT * FROM first_run_onboarding WHERE user_id=$1", [user.id]);
    return send(res, 200, view(rows[0]));
  }

  const input = await body(req);
  const action = input?.action;
  if (!["start", "extension", "manual", "sync", "stats", "complete", "skip"].includes(action))
    return send(res, 400, { error: "Неизвестный шаг обучения" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (action === "start") {
      await client.query(
        "INSERT INTO first_run_onboarding(user_id,run_id,step) VALUES($1,$2,$3) ON CONFLICT(user_id) DO NOTHING",
        [user.id, randomUUID(), "choose"]
      );
    }
    const { rows } = await client.query("SELECT * FROM first_run_onboarding WHERE user_id=$1 FOR UPDATE", [user.id]);
    let row = rows[0];
    if (!row) {
      await client.query("COMMIT");
      return send(res, 409, { error: "Обучение ещё не начато" });
    }
    if (terminal.has(row.step)) {
      await client.query("COMMIT");
      return send(res, 200, view(row));
    }
    // A delayed extension/tab must never modify another run (including after a user switch).
    if (action !== "start" && input.runId !== row.run_id) {
      await client.query("COMMIT");
      return send(res, 409, { error: "Обучение уже изменилось" });
    }
    let step = row.step,
      mode = row.mode,
      collectionId = row.collection_id;
    if (action === "skip") step = "skipped";
    else if (action === "extension" && step === "choose") {
      mode = "extension";
      step = "collect";
    } else if (action === "manual" && ["choose", "collect"].includes(step)) {
      mode = "manual";
      step = "collect";
    } else if (action === "sync" && ["collect", "share", "stats"].includes(step)) {
      // Prefer the actual saved collection reached by this user; never use another manager's collection.
      let c = ownedCollection(db, user, collectionId);
      if (!c && step === "collect") {
        c = ownedCollection(db, user, String(input.collectionId || ""));
        if (!c) {
          c = Object.values(db.collections || {})
            .filter((item) => ownedCollection(db, user, item.id))
            .sort(
              (a, b) =>
                String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id))
            )[0];
        }
        if (c) {
          collectionId = c.id;
          step = "share";
        }
      }
      if (!c && (step === "share" || step === "stats")) step = "skipped";
      // A tracked link only proves that a link was prepared, not that a message was sent.
      if (c && step === "share" && Object.values(db.analyticsShares || {}).some((share) => share.collectionId === c.id))
        step = "stats";
    } else if (action === "stats" && step === "share" && ownedCollection(db, user, collectionId)) {
      // User may learn statistics without actually sending anything.
      step = "stats";
    } else if (
      action === "complete" &&
      step === "stats" &&
      String(input.collectionId || "") === collectionId &&
      ownedCollection(db, user, collectionId)
    )
      step = "done";
    if (step !== row.step || mode !== row.mode || collectionId !== row.collection_id) {
      const updated = await client.query(
        "UPDATE first_run_onboarding SET step=$2,mode=$3,collection_id=$4,updated_at=NOW() WHERE user_id=$1 RETURNING *",
        [user.id, step, mode, collectionId]
      );
      row = updated.rows[0];
    }
    await client.query("COMMIT");
    return send(res, 200, view(row));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { onboardingRoute };
