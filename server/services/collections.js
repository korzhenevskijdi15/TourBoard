"use strict";

const { organizationIdForMember, isOrganizationEmployee, isPrimaryAdmin } = require("./organization-membership");

// Подборки и их аналитика: права доступа, связь с CRM, архивирование и удаление старых подборок.
// Перенесено из server.js без изменений логики.

const crypto = require("crypto");
const { crmAccessState } = require("../crm/access");
const { recordCollectionSaved, recordCollectionOffersAdded } = require("../crm/collection-sent");
const { runtime } = require("./runtime");
const { read, write } = require("./data-store");
const { orgIdFor } = require("./organizations");
const { userDisplayName } = require("./user-display-name");
const { publicExampleForId } = require("../public-examples");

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
      managerId: isOrganizationEmployee(owner) ? owner.id : null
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
  const adminId = item.adminId || organizationIdForMember(owner) || null;
  const admin = adminId ? db.users?.[adminId] : null;
  if (admin?.role === "admin") return orgIdFor(admin);
  if (item.organizationId && db.organizations?.[item.organizationId]) return item.organizationId;
  if (item.organizationId) {
    const organizationAdmin = Object.values(db.users || {}).find(
      (user) => isPrimaryAdmin(user) && orgIdFor(user) === item.organizationId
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
  const organizationId = organizationIdForMember(user);
  if (!organizationId || collectionOrganizationId(db, item) !== organizationId) return false;
  if (user.role === "admin") return true;
  return user.role === "manager" && (item.ownerId === user.id || (!item.ownerId && item.adminId === user.adminId));
}
// Просмотры и нажатия «Забронировать» по всем подборкам за один проход (для списка в кабинете).
// Считаются так же, как на странице статистики: события по ссылкам и прямые просмотры.
function collectionListStats(db) {
  const shareCollection = new Map(),
    stats = new Map();
  for (const share of Object.values(db.analyticsShares || {})) {
    if (!share?.collectionId) continue;
    shareCollection.set(share.id, share.collectionId);
    if (!stats.has(share.collectionId)) stats.set(share.collectionId, { views: 0, bookingClicks: 0 });
  }
  for (const event of db.analyticsEvents || []) {
    if (!event || !db.collections?.[event.collectionId]) continue;
    const direct = event.type === "page_view" && !event.shareId && event.source === "direct";
    if (!direct && shareCollection.get(event.shareId) !== event.collectionId) continue;
    if (!stats.has(event.collectionId)) stats.set(event.collectionId, { views: 0, bookingClicks: 0 });
    const entry = stats.get(event.collectionId);
    if (event.type === "page_view") entry.views++;
    else if (event.type === "booking_click") entry.bookingClicks++;
  }
  return stats;
}
const CURRENCY_SIGNS = {
  "₽": "RUB",
  "$": "USD",
  "€": "EUR",
  "₸": "KZT",
  "₺": "TRY",
  "₾": "GEL",
  "֏": "AMD",
  "₴": "UAH"
};
function offerPriceValue(offer) {
  const text = String(offer?.price ?? "").trim(),
    match = text.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
  if (!match) return null;
  let amount = Number(
    match[0]
      .trim()
      .replace(/[\s\u00a0\u202f]/g, "")
      .replace(",", ".")
  );
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const discount = Math.min(100, Math.max(0, Number(offer?.discountPercent) || 0));
  if (discount) amount = Math.round(amount * (1 - discount / 100));
  let currency = String(offer?.currency || "")
    .trim()
    .toUpperCase();
  if (!currency) {
    const sign = Object.keys(CURRENCY_SIGNS).find((x) => text.includes(x)),
      code = text.match(/\b(RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)\b/i);
    currency = sign ? CURRENCY_SIGNS[sign] : code ? code[1].toUpperCase() : /руб/i.test(text) ? "RUB" : "";
  }
  return { amount, currency: currency || "RUB" };
}
// Самая низкая цена среди туров в валюте первого тура с ценой.
function collectionMinPrice(offers) {
  const prices = (offers || []).map(offerPriceValue).filter(Boolean);
  if (!prices.length) return null;
  const currency = prices[0].currency,
    same = prices.filter((x) => x.currency === currency);
  return { amount: Math.min(...same.map((x) => x.amount)), currency, single: (offers || []).length === 1 };
}
function collectionCoverImage(offers) {
  for (const offer of offers || []) {
    const url = String(offer?.customImage || offer?.image || offer?.sourceImage || "").trim();
    if (url && url.length <= 2000 && /^(https?:\/\/|\/(?!\/))/i.test(url)) return url;
  }
  return null;
}
function safeCollectionList(item, db, options = {}) {
  const owner = db.users?.[item.ownerId || item.adminId],
    client = db.clients?.[item.clientId],
    stats = options.stats?.get(item.id),
    hideBookingClicks = typeof options.hideBookingClicks === "function" && options.hideBookingClicks(item);
  return {
    id: item.id,
    title: item.title,
    offerCount: (item.offers || []).length,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    archivedAt: item.archivedAt || null,
    sent: Object.values(db.analyticsShares || {}).some((x) => x.collectionId === item.id),
    managerId: item.managerId || null,
    managerName:
      organizationIdForMember(owner) && collectionOrganizationId(db, item) === organizationIdForMember(owner)
        ? userDisplayName(owner) || owner.username || "Администратор"
        : "Администратор",
    clientId: item.clientId || null,
    client: client
      ? { id: client.id, name: client.name || "", phone: client.phone || "", email: client.email || "" }
      : null,
    image: collectionCoverImage(item.offers),
    minPrice: collectionMinPrice(item.offers),
    views: stats ? stats.views : 0,
    bookingClicks: hideBookingClicks ? null : stats ? stats.bookingClicks : 0
  };
}
function validateCollectionClient(db, user, clientId) {
  if (!clientId) return null;
  const adminId = organizationIdForMember(user),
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
    // Only the eight explicitly published gallery examples are protected from
    // automatic retention; explicit deletion and every other collection are unchanged.
    if (publicExampleForId(item.id)) continue;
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
  collectionListStats,
  collectionMinPrice,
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
