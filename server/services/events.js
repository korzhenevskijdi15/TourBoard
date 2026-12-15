"use strict";

// Журналы: смены тарифа, изменения доступа и системные события.
// Перенесено из server.js без изменений логики.

const crypto = require("crypto");
const { runtime } = require("./runtime");
const { read } = require("./data-store");

async function recordTariffAssignment(orgId, oldId, newId, actorId, reason, expiresAt) {
  const id = crypto.randomBytes(12).toString("hex");
  await runtime.pgStore.pool.query(
    "INSERT INTO organization_tariff_history(id,organization_id,previous_tariff_id,new_tariff_id,action,reason,actor_user_id,effective_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7,NOW(),$8::jsonb)",
    [
      id,
      orgId,
      oldId || null,
      newId || null,
      "assigned",
      reason || null,
      actorId || null,
      JSON.stringify({ expiresAt: expiresAt || null })
    ]
  );
  const tariffName = read().tariffs?.[newId]?.name || newId || "Без тарифа";
  await recordSystemEvent(
    orgId,
    "organization_tariff_assigned",
    "Создатель назначил тариф «" + tariffName + "»",
    {
      previousTariffId: oldId || null,
      newTariffId: newId || null,
      reason: reason || null,
      expiresAt: expiresAt || null
    },
    null,
    actorId
  );
}
async function recordAccessEvent(orgId, type, actorId, reason, payload = {}, dedupeKey = null, accessType = "paid") {
  const id = crypto.randomBytes(12).toString("hex");
  await runtime.pgStore.pool.query(
    "INSERT INTO organization_access_history(id,organization_id,event_type,access_type,reason,actor_user_id,payload,dedupe_key) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8) ON CONFLICT(dedupe_key) DO NOTHING",
    [id, orgId, type, accessType, reason || null, actorId || null, JSON.stringify(payload), dedupeKey]
  );
  await recordSystemEvent(
    orgId,
    "organization_" + type,
    reason || type,
    { ...payload, accessType, reason: reason || null },
    dedupeKey ? "access-history:" + dedupeKey : null,
    actorId
  );
}
async function recordSystemEvent(orgId, type, description, payload = {}, eventKey = null, actorUserId = null) {
  const id = crypto.randomBytes(12).toString("hex");
  await runtime.pgStore.pool.query(
    "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT(event_key) DO NOTHING",
    [id, orgId || null, type, description || "", actorUserId || null, JSON.stringify(payload), eventKey]
  );
}

module.exports = { recordTariffAssignment, recordAccessEvent, recordSystemEvent };
