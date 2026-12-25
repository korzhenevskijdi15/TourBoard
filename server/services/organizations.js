"use strict";

const { organizationIdForMember, isPrimaryAdmin } = require("./organization-membership");

// Организации и их настройки: значения по умолчанию, тариф, лимиты, шаблоны, публичные настройки подборки.
// Перенесено из server.js без изменений логики.

const { DEFAULT_TIME_ZONE, normalizeTimeZone } = require("../time-zone");

const defaultOrganization = {
  timeZone: DEFAULT_TIME_ZONE,
  emailCollectionBcc: false,
  companyName: "Рюкзак путешествий",
  logo: "",
  address: "Республика Крым, ул. Екатерининская, 48, 2 этаж",
  website: "https://bagtravels.ru/",
  phone: "+7 978 550-03-00",
  email: "",
  telegram: "",
  whatsapp: "",
  max: "https://max.ru/u/f9LHodD0cOK8RdqaCnUtHKiJmyXJ0IAIXk5Vf3rNh9LRhvKIG94lDfi9ZBc",
  vk: "https://vk.com/bag_travels"
};
const personalKeys = ["name", "phone", "email", "telegram", "whatsapp", "max", "vk", "managerPhoto", "welcomeText"];
const organizationKeys = [
  "companyName",
  "logo",
  "address",
  "website",
  "phone",
  "email",
  "telegram",
  "whatsapp",
  "max",
  "vk",
  "welcomeText",
  "timeZone"
];
const organizationBoolKeys = ["allowManagerSocials", "emailCollectionBcc", "allowManagerWelcomeText"];
function orgIdFor(user) {
  return organizationIdForMember(user) || user.organizationId || user.id;
}
function orgSettingsFor(db, user) {
  const orgId = orgIdFor(user);
  return {
    ...defaultOrganization,
    ...(db.organizations?.[orgId]?.settings || (user.role === "admin" ? db.organization : null) || {})
  };
}
function ensureOrganization(db, adminId, settings) {
  db.organizations = db.organizations || {};
  db.organizations[adminId] = db.organizations[adminId] || {
    id: adminId,
    adminId,
    userLimit: null,
    settings: { ...defaultOrganization, ...(settings || {}) }
  };
  db.users[adminId].organizationId = adminId;
  return db.organizations[adminId];
}
function organizationUserCount(db, adminId) {
  // Deleted employees remain disabled in storage so CRM history is preserved, but no
  // longer occupy a tariff slot. The primary admin and active delegated admins do.
  return Object.values(db.users || {}).filter((item) => !item?.disabled && organizationIdForMember(item) === adminId)
    .length;
}
function organizationTariff(db, adminId) {
  const id = db.organizations?.[adminId]?.tariffId;
  return id ? db.tariffs?.[id] || null : null;
}
function organizationUserLimit(db, adminId) {
  const tariff = organizationTariff(db, adminId);
  if (tariff) return Number.isInteger(tariff.userLimit) && tariff.userLimit >= 1 ? tariff.userLimit : null;
  const value = db.organizations?.[adminId]?.userLimit;
  return Number.isInteger(value) && value >= 1 ? value : null;
}
function organizationTemplates(db, adminId) {
  const tariff = organizationTariff(db, adminId);
  return tariff
    ? new Set(
        (Array.isArray(tariff.availableTemplates) ? tariff.availableTemplates : []).filter((key) => key !== "tearoff")
      )
    : null;
}
function validSettings(input, keys, base) {
  const out = { ...base };
  for (const k of keys) {
    const value = String(input[k] ?? out[k] ?? "").trim();
    out[k] =
      k === "managerPhoto" ? value.slice(0, 700000) : k === "welcomeText" ? value.slice(0, 2000) : value.slice(0, 500);
  }
  for (const k of ["telegram", "whatsapp", "max", "vk", "logo", "website"]) {
    if (out[k] && !/^https?:\/\//i.test(out[k]))
      throw Error(`Для поля ${k} укажите ссылку, начинающуюся с http:// или https://`);
  }
  if (keys.includes("timeZone")) out.timeZone = normalizeTimeZone(out.timeZone);
  if (out.managerPhoto && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(out.managerPhoto))
    throw Error("Фото менеджера должно быть изображением JPEG, PNG или WebP");
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw Error("Проверьте email");
  return out;
}
function migrateLegacy(db, adminId) {
  db.collections = db.collections || {};
  for (const item of Object.values(db.collections)) {
    if (!item.ownerId) {
      item.ownerId = adminId;
      item.adminId = adminId;
      item.managerId = null;
    }
    if (!item.organizationId) item.organizationId = item.adminId || adminId;
  }
  if (!db.users[adminId].settings) {
    const legacy = db.settings || {};
    db.users[adminId].settings = Object.fromEntries(personalKeys.map((k) => [k, legacy[k] ?? ""]));
  }
  if (!db.organization) {
    const legacy = db.settings || {};
    db.organization = {
      ...defaultOrganization,
      ...Object.fromEntries(organizationKeys.map((k) => [k, legacy[k] ?? defaultOrganization[k]]))
    };
  }
  ensureOrganization(db, adminId, db.organization);
  if (db.organizations[adminId].settings.allowManagerSocials === undefined)
    db.organizations[adminId].settings.allowManagerSocials = false;
}
function managerSettingsFor(db, item) {
  const owner =
    db.users?.[item.ownerId] || db.users?.[item.adminId] || Object.values(db.users || {}).find(isPrimaryAdmin);
  return { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), ...(owner?.settings || {}) };
}
function publicSettings(db, item) {
  const admin =
    db.users?.[item.adminId] || db.users?.[item.ownerId] || Object.values(db.users || {}).find(isPrimaryAdmin);
  const organization = admin ? orgSettingsFor(db, admin) : { ...defaultOrganization, ...(db.organization || {}) };
  const personal = managerSettingsFor(db, item);
  if (!organization.allowManagerSocials && db.users?.[item.ownerId]?.role === "manager")
    ["telegram", "whatsapp", "max", "vk"].forEach((k) => (personal[k] = ""));
  if (!organization.allowManagerWelcomeText && db.users?.[item.ownerId]?.role === "manager") personal.welcomeText = "";
  const result = { ...organization, ...personal };
  result.welcomeText = String(personal.welcomeText || "").trim() || String(organization.welcomeText || "").trim();
  for (const key of ["phone", "email", "telegram", "whatsapp", "max", "vk"]) {
    const personalValue = String(personal[key] || "").trim(),
      organizationValue = String(organization[key] || "").trim();
    result[key] = personalValue || organizationValue;
  }
  return result;
}

module.exports = {
  defaultOrganization,
  personalKeys,
  organizationKeys,
  organizationBoolKeys,
  orgIdFor,
  orgSettingsFor,
  ensureOrganization,
  organizationUserCount,
  organizationTariff,
  organizationUserLimit,
  organizationTemplates,
  validSettings,
  migrateLegacy,
  managerSettingsFor,
  publicSettings
};
