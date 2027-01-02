"use strict";

const { organizationIdForMember, isPrimaryAdmin, isOrganizationEmployee } = require("./organization-membership");
const { userDisplayName } = require("./user-display-name");

// Сессии, пароли, проверка прав, восстановление пароля и ссылки для создания пароля.
// Перенесено из server.js без изменений логики.

const crypto = require("crypto");
const { promisify } = require("util");
const { crmAccessState } = require("../crm/access");
const { createAccountSetupToken } = require("../order-provisioning");
const { blocksSubscriptionWrite, organizationAccessState } = require("../subscription-access");
const { PUBLIC_URL } = require("./config");
const { emailLayout, paragraph, button, noteBox, link, fine, strong } = require("../email-layout");
const { PUBLIC_SOCIAL_CHANNELS } = require("../public-social");
const { read } = require("./data-store");
const { mailFrom, resetMailTransport } = require("./email");
const { cookie, send } = require("./http");
const { orgSettingsFor } = require("./organizations");

const passwordResetCodes = new Map(),
  passwordResetTokens = new Map(),
  passwordResetRequests = new Map();
const PASSWORD_RESET_CODE_TTL = 3 * 60 * 1000,
  PASSWORD_RESET_TOKEN_TTL = 5 * 60 * 1000;
async function sendAccountSetupEmail(email, token) {
  const url = PUBLIC_URL + "/create-password?token=" + encodeURIComponent(token),
    transport = resetMailTransport("info"),
    from = mailFrom("info");
  const extensionUrl = "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi";
  const channels = Object.fromEntries(PUBLIC_SOCIAL_CHANNELS.map(({ key, url }) => [key, url]));
  const usefulLinks = [
    ["Инструкция", "https://tourboard.online/start"],
    ["YouTube", channels.youtube],
    ["RUTUBE", channels.rutube],
    ["Поддержка в Telegram", channels.telegram]
  ];
  const html = emailLayout({
    title: "Добро пожаловать в TourBoard",
    preheader: "Создайте пароль для входа в личный кабинет TourBoard.",
    footerNote: "Вы получили это письмо, потому что для этой почты запросили доступ к TourBoard.",
    body:
      paragraph("Для доступа к личному кабинету TourBoard создайте пароль по одноразовой ссылке:") +
      button("Создать пароль", url) +
      noteBox(
        paragraph(
          "Для полноценной работы с сервисом TourBoard необходимо установить расширение из интернет-магазина Chrome.",
          { size: 15, margin: "0 0 10px" }
        ) + link("Установить расширение TourBoard →", extensionUrl)
      ) +
      fine(
        "Ссылка действует 24 часа и может быть использована только один раз. Если вы не запрашивали регистрацию, проигнорируйте это письмо."
      ) +
      paragraph(strong("Полезные ссылки:"), { size: 15, margin: "24px 0 6px" }) +
      paragraph(usefulLinks.map(([label, url]) => link(label, url)).join("<br>"), { size: 15, margin: "0" })
  });
  await transport.sendMail({
    from,
    to: email,
    subject: "Создайте пароль для TourBoard",
    html,
    text:
      "Для доступа к личному кабинету TourBoard создайте пароль по ссылке: " +
      url +
      "\n\nДля полноценной работы с сервисом TourBoard необходимо установить расширение из интернет-магазина Chrome: " +
      extensionUrl +
      "\nСсылка действует 24 часа и используется один раз.\n\nПолезные ссылки:\n" +
      usefulLinks.map(([label, url]) => `${label}: ${url}`).join("\n")
  });
}
async function issueAccountSetupToken(client, orderId, userId, { preserveExisting = false } = {}) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["account-setup:" + userId]);
  if (!preserveExisting)
    await client.query("UPDATE account_setup_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [userId]);
  const setup = createAccountSetupToken();
  await client.query(
    "INSERT INTO account_setup_tokens(id,order_id,user_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5)",
    [crypto.randomBytes(12).toString("hex"), orderId, userId, setup.tokenHash, setup.expiresAt]
  );
  return setup.token;
}
function resetEmailFor(db, user) {
  const personal = String(user.settings?.email || "").trim();
  // A promoted employee must not inherit password recovery through a shared
  // organization mailbox. Personal email (or an email login) remains usable.
  if (user.role === "admin" && isOrganizationEmployee(user)) {
    const username = String(user.username || "").trim();
    return String(personal || (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username) ? username : "")).toLowerCase();
  }
  const organizationUser = user.role === "manager" ? db.users?.[user.adminId] || user : user;
  const organizationEmail =
    organizationUser.role === "creator" ? db.organization?.email : orgSettingsFor(db, organizationUser).email;
  return String(personal || organizationEmail || "")
    .trim()
    .toLowerCase();
}
function cleanupPasswordResets() {
  const now = Date.now();
  for (const [key, value] of passwordResetCodes) if (value.expiresAt <= now) passwordResetCodes.delete(key);
  for (const [key, value] of passwordResetTokens) if (value.expiresAt <= now) passwordResetTokens.delete(key);
  for (const [key, value] of passwordResetRequests) if (value <= now) passwordResetRequests.delete(key);
}
const scrypt = promisify(crypto.scrypt);
const sessions = new Map(),
  SESSION_MS = 12 * 60 * 60 * 1000,
  trialSetupResendRequests = new Map();
function currentUser(req) {
  const token = cookie(req, "ts_session"),
    session = sessions.get(token);
  if (!session) return null;
  if (session.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  const db = read(),
    user = db.users?.[session.userId];
  if (!user || user.disabled) return null;
  session.expires = Date.now() + SESSION_MS;
  return user;
}
function setSession(res, user) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { userId: user.id, expires: Date.now() + SESSION_MS });
  res.setHeader(
    "Set-Cookie",
    `ts_session=${token}; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=${SESSION_MS / 1000}`
  );
}
function clearSession(req, res) {
  const token = cookie(req, "ts_session");
  if (token) sessions.delete(token);
  res.setHeader("Set-Cookie", "ts_session=; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=0");
}
function requireUser(req, res) {
  const user = currentUser(req);
  if (!user) {
    send(res, 401, { error: "Требуется авторизация" });
    return null;
  }
  const access = organizationAccessState(read(), user);
  if (blocksSubscriptionWrite(access, req.method)) {
    send(res, 403, {
      error:
        "Срок доступа истёк. Доступен режим просмотра. Для восстановления полного доступа обратитесь к Создателю TourBoard.",
      code: "SUBSCRIPTION_EXPIRED",
      access
    });
    return null;
  }
  return user;
}
function requireAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (user.role !== "admin") {
    send(res, 403, { error: "Доступно только администратору" });
    return null;
  }
  return user;
}
function requireCrmUser(req, res, options = {}) {
  const user = currentUser(req);
  if (!user) {
    send(res, 401, { error: "Требуется авторизация" });
    return null;
  }
  if (!["admin", "manager"].includes(user.role)) {
    send(res, 403, { error: "CRM доступна Администратору и Менеджеру" });
    return null;
  }
  const access = crmAccessState(read(), user, { hasCrmData: options.hasCrmData === true });
  if (!access.allowed) {
    send(res, 403, { error: "CRM недоступна на текущем тарифе", code: "CRM_NOT_AVAILABLE" });
    return null;
  }
  if (options.write === true && !access.canWrite) {
    send(res, 403, { error: "CRM доступна только для чтения", code: "CRM_READ_ONLY", access });
    return null;
  }
  return { user, access, organizationId: access.organizationId };
}
function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    organizationId: organizationIdForMember(user),
    primaryAdmin: isPrimaryAdmin(user),
    managerId: user.managerId || null,
    adminId: user.adminId || null,
    name: userDisplayName(user),
    createdAt: user.createdAt
  };
}
function passwordValid(p) {
  return typeof p === "string" && p.length >= 10 && p.length <= 200;
}
async function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString("hex"),
    key = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${key.toString("hex")}`;
}
async function passwordVerify(password, stored) {
  try {
    const [, salt, hex] = stored.split("$"),
      key = await scrypt(password, salt, 64),
      expected = Buffer.from(hex, "hex");
    return expected.length === key.length && crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}
function validateUsername(name) {
  return (
    typeof name === "string" &&
    (/^[a-zA-Z0-9_.-]{3,40}$/.test(name) ||
      (/^[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/i.test(name) && name.length <= 120))
  );
}

module.exports = {
  passwordResetCodes,
  passwordResetTokens,
  passwordResetRequests,
  PASSWORD_RESET_CODE_TTL,
  PASSWORD_RESET_TOKEN_TTL,
  sendAccountSetupEmail,
  issueAccountSetupToken,
  resetEmailFor,
  cleanupPasswordResets,
  scrypt,
  sessions,
  SESSION_MS,
  trialSetupResendRequests,
  currentUser,
  setSession,
  clearSession,
  requireUser,
  requireAdmin,
  requireCrmUser,
  safeUser,
  passwordValid,
  passwordHash,
  passwordVerify,
  validateUsername
};
