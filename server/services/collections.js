"use strict";

// Подборки и их аналитика: права доступа, связь с CRM, архивирование и удаление старых подборок.
// Перенесено из server.js без изменений логики.

const crypto = require("crypto");
const { crmAccessState } = require("../crm/access");
const { recordCollectionSaved, recordCollectionOffersAdded } = require("../crm/collection-sent");
const { runtime } = require("./runtime");
const { read, write } = require("./data-store");
const { orgIdFor } = require("./organizations");

// A saved collection with a client starts (or joins) the client's deal in the CRM, when the tariff includes CRM.
// options.offersAdded — сколько туров дописано в подборку (запрос «добавить туры»):
// тогда в историю сделки, к которой привязана подборка, пишется запись «добавлены варианты».
// Если подборка ещё ни к какой сделке не привязана (CRM подключили позже), она привязывается как при сохранении.
async function linkSavedCollectionToCrm(user, item, options = {}) {
  if (!item?.clientId || !["admin", "manager"].includes(user?.role)) return null;
  try {
    await runtime.pendingDbWrite;
    const state = read(),
      access = crmAccessState(state, user, { hasCrmData: true });
    if (!access?.allowed || !access.canWrite) return null;
    const organizationId = collectionOrganizationId(state, item),
      owner = state.users?.[item.ownerId];
    if (options.offersAdded > 0) {
      // Туры дописаны в подборку: новой сделки не создаём, только запись в истории сделки этой подборки.
      const dealId = await recordCollectionOffersAdded(runtime.pgStore.pool, {
        organizationId,
        clientId: item.clientId,
        collectionId: item.id,
        title: item.title,
        actorId: user.id,
        added: options.offersAdded,
        total: (item.offers || []).length
      });
      if (dealId) return { dealId, dealCreated: false };
    }
    const result = await recordCollectionSaved(runtime.pgStore.pool, {
      organizationId,
      clientId: item.clientId,
      collectionId: item.id,
      title: item.title,
      actorId: user.id,
      managerId: owner?.role === "manager" ? owner.id : null
    });
    return { dealId: result.dealId, dealCreated: result.created };
  } catch (error) {
    console.error("CRM saved collection link error:", error.message);
    return null;
  }
}
function analyticsTokenHash(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}
function findAnalyticsShare(db, token) {
  if (!/^[a-f0-9]{48}$/.test(String(token || ""))) return null;
  const hash = analyticsTokenHash(token);
  return Object.values(db.analyticsShares || {}).find((x) => x.tokenHash === hash) || null;
}
function recordAnalyticsEvent(db, share, type, details = {}) {
  db.analyticsEvents = db.analyticsEvents || [];
  db.analyticsEvents.push({
    id: crypto.randomBytes(10).toString("hex"),
    shareId: share.id,
    collectionId: share.collectionId,
    clientId: share.clientId,
    managerId: share.managerId || null,
    organizationId: share.organizationId || null,
    source: share.source,
    type,
    offerIndex: Number.isInteger(details.offerIndex) ? details.offerIndex : null,
    viewerUserId: details.viewerUserId || null,
    createdAt: new Date().toISOString()
  });
  if (db.analyticsEvents.length > 200000) db.analyticsEvents.splice(0, db.analyticsEvents.length - 200000);
}
function collectionOrganizationId(db, item) {
  const owner = db.users?.[item.ownerId];
  const adminId = item.adminId || (owner?.role === "admin" ? owner.id : owner?.adminId) || null;
  const admin = adminId ? db.users?.[adminId] : null;
  if (admin?.role === "admin") return orgIdFor(admin);
  if (item.organizationId && db.organizations?.[item.organizationId]) return item.organizationId;
  if (item.organizationId) {
    const organizationAdmin = Object.values(db.users || {}).find(
      (user) => user.role === "admin" && orgIdFor(user) === item.organizationId
    );
    if (organizationAdmin) return orgIdFor(organizationAdmin);
  }
  return owner?.role === "admin"
    ? orgIdFor(owner)
    : owner?.adminId
      ? orgIdFor(db.users?.[owner.adminId] || { id: owner.adminId })
      : null;
}
function collectionOwnerAllowed(user, item, db) {
  if (user.role === "creator") return true;
  const organizationId = orgIdFor(user.role === "admin" ? user : db.users?.[user.adminId] || user);
  if (collectionOrganizationId(db, item) !== organizationId) return false;
  if (user.role === "admin") return true;
  return user.role === "manager" && (item.ownerId === user.id || (!item.ownerId && item.adminId === user.adminId));
}
function safeCollectionList(item, db) {
  const owner = db.users?.[item.ownerId],
    client = db.clients?.[item.clientId];
  return {
    id: item.id,
    title: item.title,
    offerCount: (item.offers || []).length,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    archivedAt: item.archivedAt || null,
    sent: Object.values(db.analyticsShares || {}).some((x) => x.collectionId === item.id),
    managerId: item.managerId || null,
    managerName: owner?.role === "manager" ? owner.name || owner.username : "Администратор",
    clientId: item.clientId || null,
    client: client
      ? { id: client.id, name: client.name || "", phone: client.phone || "", email: client.email || "" }
      : null
  };
}
function validateCollectionClient(db, user, clientId) {
  if (!clientId) return null;
  const adminId = user.role === "admin" ? user.id : user.adminId,
    client = db.clients?.[clientId];
  if (!client || client.adminId !== adminId) throw Error("Выберите клиента из списка вашей организации");
  return clientId;
}
const ARCHIVE_AFTER_MS = 45 * 24 * 60 * 60 * 1000,
  DELETE_ARCHIVE_AFTER_MS = 90 * 24 * 60 * 60 * 1000;
function collectionLastActivity(db, item) {
  const dates = [
    item.updatedAt,
    item.createdAt,
    ...Object.values(db.analyticsShares || {})
      .filter((x) => x.collectionId === item.id)
      .map((x) => x.createdAt),
    ...(db.analyticsEvents || []).filter((x) => x.collectionId === item.id).map((x) => x.createdAt)
  ]
    .map((x) => new Date(x || 0).getTime())
    .filter(Number.isFinite);
  return dates.length ? Math.max(...dates) : 0;
}
function pruneCollectionAnalytics(db, id) {
  for (const [shareId, share] of Object.entries(db.analyticsShares || {}))
    if (share.collectionId === id) delete db.analyticsShares[shareId];
  db.analyticsEvents = (db.analyticsEvents || []).filter((event) => event.collectionId !== id);
}
function runCollectionRetention() {
  const db = read(),
    now = Date.now();
  let changed = false;
  for (const item of Object.values(db.collections || {})) {
    if (item.archivedAt) {
      const archivedAt = new Date(item.archivedAt).getTime();
      if (Number.isFinite(archivedAt) && now - archivedAt >= DELETE_ARCHIVE_AFTER_MS) {
        pruneCollectionAnalytics(db, item.id);
        delete db.collections[item.id];
        changed = true;
      }
    } else {
      const lastActivity = collectionLastActivity(db, item);
      if (lastActivity && now - lastActivity >= ARCHIVE_AFTER_MS) {
        item.archivedAt = new Date(now).toISOString();
        changed = true;
      }
    }
  }
  if (changed) write(db);
}

module.exports = {
  linkSavedCollectionToCrm,
  collectionOrganizationId,
  collectionOwnerAllowed,
  safeCollectionList,
  validateCollectionClient,
  ARCHIVE_AFTER_MS,
  DELETE_ARCHIVE_AFTER_MS,
  collectionLastActivity,
  pruneCollectionAnalytics,
  runCollectionRetention,
  analyticsTokenHash,
  findAnalyticsShare,
  recordAnalyticsEvent
};
