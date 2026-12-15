const http = require("http"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto"),
  os = require("os");
// Load optional server/.env; SMTP credentials never leave the server.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
} catch {}
const { createMailTransportFactory } = require("./mail");
const { renderPublicSeoContent, getPublicStructuredData } = require("./seo-pages");
const mailTransportFactory = createMailTransportFactory();
const resetMailTransport = (channel) => mailTransportFactory.getTransport(channel);
const mailFrom = (channel) => mailTransportFactory.getFrom(channel);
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
  const html =
    '<div style="font-family:Arial,sans-serif;color:#20344d;max-width:560px;margin:auto"><h2 style="color:#1769b2">Добро пожаловать в TourBoard</h2><p>Для доступа к личному кабинету TourBoard создайте пароль по одноразовой ссылке:</p><p style="margin:24px 0"><a href="' +
    url +
    '" style="display:inline-block;background:#1769b2;color:#fff;text-decoration:none;padding:13px 20px;border-radius:8px">Создать пароль</a></p><p>Для полноценной работы с сервисом TourBoard необходимо установить расширение из интернет-магазина Chrome: <a href="' +
    extensionUrl +
    '">Установить расширение TourBoard</a>.</p><p>Ссылка действует 24 часа и может быть использована только один раз. Если вы не запрашивали регистрацию, проигнорируйте это письмо.</p></div>';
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
      "\nСсылка действует 24 часа и используется один раз."
  });
}
async function issueAccountSetupToken(client, orderId, userId) {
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
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);
const PORT = Number(process.env.PORT || 8787),
  HOST = String(process.env.HOST || "0.0.0.0"),
  DATA = path.join(__dirname, "data.json"),
  PUBLIC_URL = String(process.env.PUBLIC_URL || "https://tourboard.online").replace(/\/$/, "");
const { PostgresStore } = require("./db/postgres-store");
const { addCalendarMonths, createAccountSetupToken, hashAccountSetupToken } = require("./order-provisioning");
const {
  initPayment: initTbankPayment,
  verifyToken: verifyTbankToken,
  cancelPayment: cancelTbankPayment,
  getPaymentState: getTbankPaymentState
} = require("./tbank-acquiring");
const { createZip } = require("./organization-archive");
const { createCreatorEventsXlsx } = require("./creator-event-export");
const { recordParserReport, listParserReports, resolveParserReport } = require("./extension-reports");
// Не больше 60 отчётов расширения о сбоях в час с одного IP: эндпоинт открыт без входа.
const parserReportHits = new Map();
function parserReportAllowed(ip) {
  const now = Date.now(),
    hour = 3600000;
  const hits = (parserReportHits.get(ip) || []).filter((t) => now - t < hour);
  if (hits.length >= 60) {
    parserReportHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  parserReportHits.set(ip, hits);
  if (parserReportHits.size > 5000)
    for (const [k, v] of parserReportHits) if (!v.some((t) => now - t < hour)) parserReportHits.delete(k);
  return true;
}
const { organizationAccessState, blocksSubscriptionWrite } = require("./subscription-access");
const { allowedOrigin, validateRequestOrigin } = require("./csrf");
const { crmAccessState } = require("./crm/access");
const { createCrmHandler } = require("./crm/routes");
const { runCrmWorker } = require("./crm/worker");
const { recordCollectionSent, recordCollectionSaved } = require("./crm/collection-sent");
const {
  DEFAULT_TIME_ZONE,
  normalizeTimeZone,
  localDateTimeToISOString,
  localDateEndToISOString
} = require("./time-zone");
const { normalizeTrialEmail, createTrialPeriod, extendTrialPeriod } = require("./trial-period");
let pgStore = null,
  dbCache = null,
  pendingDbWrite = Promise.resolve(),
  crmHandler = null;
const sessions = new Map(),
  SESSION_MS = 12 * 60 * 60 * 1000,
  trialSetupResendRequests = new Map();
function readProcCpuCounters() {
  const result = {};
  for (const line of fs.readFileSync("/proc/stat", "utf8").split(/\r?\n/)) {
    const match = line.match(/^(cpu\d*)\s+(.+)$/);
    if (!match) continue;
    const values = match[2].trim().split(/\s+/).map(Number);
    result[match[1]] = {
      total: values.reduce((sum, value) => sum + value, 0),
      idle: (values[3] || 0) + (values[4] || 0)
    };
  }
  return result;
}
function calculateCpuUsage(before, after, key) {
  const a = before[key],
    b = after[key];
  if (!a || !b) return null;
  const total = b.total - a.total,
    idle = b.idle - a.idle;
  return total > 0 ? Math.max(0, Math.min(100, ((total - idle) / total) * 100)) : null;
}
function readProcMemory() {
  const values = {};
  for (const line of fs.readFileSync("/proc/meminfo", "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_]+):\s+(\d+)/);
    if (match) values[match[1]] = Number(match[2]) * 1024;
  }
  const total = values.MemTotal || 0,
    available = values.MemAvailable ?? values.MemFree ?? 0;
  return {
    totalBytes: total,
    availableBytes: available,
    usedBytes: Math.max(0, total - available),
    swapTotalBytes: values.SwapTotal || 0,
    swapFreeBytes: values.SwapFree || 0,
    swapUsedBytes: Math.max(0, (values.SwapTotal || 0) - (values.SwapFree || 0))
  };
}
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
  return user.organizationId || user.id;
}
// A saved collection with a client starts (or joins) the client's deal in the CRM, when the tariff includes CRM.
async function linkSavedCollectionToCrm(user, item) {
  if (!item?.clientId || !["admin", "manager"].includes(user?.role)) return null;
  try {
    await pendingDbWrite;
    const state = read(),
      access = crmAccessState(state, user, { hasCrmData: true });
    if (!access?.allowed || !access.canWrite) return null;
    const owner = state.users?.[item.ownerId];
    const result = await recordCollectionSaved(pgStore.pool, {
      organizationId: collectionOrganizationId(state, item),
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
  return Object.values(db.users || {}).filter(
    (item) => (item.role === "admin" && item.id === adminId) || (item.role === "manager" && item.adminId === adminId)
  ).length;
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

async function recordTariffAssignment(orgId, oldId, newId, actorId, reason, expiresAt) {
  const id = crypto.randomBytes(12).toString("hex");
  await pgStore.pool.query(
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
  await pgStore.pool.query(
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
  await pgStore.pool.query(
    "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT(event_key) DO NOTHING",
    [id, orgId || null, type, description || "", actorUserId || null, JSON.stringify(payload), eventKey]
  );
}

function tbankConfig() {
  const terminalKey = String(process.env.TBANK_TERMINAL_KEY || "").trim(),
    password = String(process.env.TBANK_TERMINAL_PASSWORD || "").trim();
  return {
    terminalKey,
    password,
    apiUrl: String(process.env.TBANK_API_URL || "https://rest-api-test.tinkoff.ru/v2/Init").trim(),
    receiptTaxation: String(process.env.TBANK_RECEIPT_TAXATION || "").trim(),
    receiptTax: String(process.env.TBANK_RECEIPT_TAX || "").trim(),
    receiptFfdVersion: String(process.env.TBANK_RECEIPT_FFD_VERSION || "1.2").trim(),
    receiptMeasurementUnit: String(process.env.TBANK_RECEIPT_MEASUREMENT_UNIT || "шт").trim(),
    notificationUrl: String(
      process.env.TBANK_NOTIFICATION_URL || PUBLIC_URL + "/api/payments/tbank/notification"
    ).trim(),
    successUrl: String(process.env.TBANK_SUCCESS_URL || PUBLIC_URL + "/payment-result").trim(),
    failUrl: String(process.env.TBANK_FAIL_URL || PUBLIC_URL + "/payment-result").trim()
  };
}
async function createTbankPaymentForOrder(orderId) {
  const client = await pgStore.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT id,buyer_email,amount,status,snapshot,organization_id,payment_provider,provider_payment_id,provider_order_id,payment_url,payment_attempt FROM orders WHERE id=$1 FOR UPDATE",
      [orderId]
    );
    if (!result.rowCount) throw Object.assign(new Error("Заказ не найден"), { statusCode: 404 });
    const order = result.rows[0];
    if (order.status !== "pending")
      throw Object.assign(
        new Error(
          order.status === "paid" ? "Заказ уже оплачен" : "Оплатить можно только заказ со статусом «Ожидает оплаты»"
        ),
        { statusCode: 409 }
      );
    if (order.payment_provider === "tbank" && order.payment_url && order.provider_payment_id) {
      await client.query("COMMIT");
      return { paymentUrl: order.payment_url, paymentId: String(order.provider_payment_id), reused: true };
    }
    const config = tbankConfig();
    if (!config.terminalKey || !config.password)
      throw Object.assign(new Error("Оплата ещё не активирована. Дождитесь настройки терминала Т-Банка."), {
        statusCode: 503
      });
    const attempt = Number(order.payment_attempt || 0) + 1,
      providerOrderId = String(order.id) + "-" + attempt;
    const snapshot = order.snapshot || {},
      description = "TourBoard: " + String(snapshot.tariffName || "тариф").slice(0, 100);
    const payment = await initTbankPayment({
      terminalKey: config.terminalKey,
      password: config.password,
      amount: Math.round(Number(order.amount) * 100),
      orderId: providerOrderId,
      email: order.buyer_email,
      description,
      notificationUrl: config.notificationUrl,
      successUrl: config.successUrl + "?orderId=" + encodeURIComponent(order.id),
      failUrl: config.failUrl + "?orderId=" + encodeURIComponent(order.id) + "&result=failed",
      apiUrl: config.apiUrl,
      receipt: config.receiptTaxation
        ? (() => {
            if (!config.receiptTax) throw new Error("Для подключённой онлайн-кассы укажите TBANK_RECEIPT_TAX");
            const amountKopecks = Math.round(Number(order.amount) * 100);
            const itemName = ("Доступ к сервису TourBoard — " + String(snapshot.tariffName || "тариф")).slice(0, 128);
            return {
              FfdVersion: config.receiptFfdVersion,
              Email: order.buyer_email.length <= 64 ? order.buyer_email : undefined,
              Taxation: config.receiptTaxation,
              Items: [
                {
                  Name: itemName,
                  Price: amountKopecks,
                  Quantity: 1,
                  Amount: amountKopecks,
                  MeasurementUnit: config.receiptMeasurementUnit,
                  PaymentMethod: "full_payment",
                  PaymentObject: "service",
                  Tax: config.receiptTax
                }
              ]
            };
          })()
        : undefined
    });
    await client.query(
      "UPDATE orders SET payment_provider='tbank',provider_payment_id=$2,provider_order_id=$3,payment_url=$4,payment_attempt=$5,updated_at=NOW() WHERE id=$1",
      [order.id, payment.paymentId, providerOrderId, payment.paymentUrl, attempt]
    );
    await client.query("COMMIT");
    return { paymentUrl: payment.paymentUrl, paymentId: payment.paymentId, reused: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function applyConfirmedTbankOrder(client, order) {
  const snapshot = order.snapshot || {},
    purpose = String(snapshot.orderPurpose || ""),
    buyerEmail = String(order.buyer_email || "")
      .trim()
      .toLowerCase(),
    periodMonths = Number(order.period_months) || 1;
  const state = read();
  state.users = state.users || {};
  state.organizations = state.organizations || {};
  let admin =
    purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade"
      ? state.users?.[order.organization_id || snapshot.organizationId]
      : Object.values(state.users).find((item) => String(item.username || "").toLowerCase() === buyerEmail);
  let isNewAccount = false;
  if (admin && admin.role !== "admin") throw new Error("Email заказа используется другой учётной записью");
  if (!admin) {
    if (purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade")
      throw new Error("Организация для заказа не найдена");
    const id = "admin_" + crypto.createHash("sha256").update(order.id).digest("hex").slice(0, 24);
    const existing = Object.values(state.users).find((item) => item.id === id);
    if (existing && String(existing.username || "").toLowerCase() !== buyerEmail)
      throw new Error("Не удалось безопасно создать учётную запись");
    admin = existing || {
      id,
      username: buyerEmail,
      role: "admin",
      managerId: null,
      adminId: null,
      organizationId: id,
      name: "Администратор",
      settings: { ...Object.fromEntries(personalKeys.map((key) => [key, ""])), name: "Администратор" },
      createdAt: new Date().toISOString()
    };
    if (!existing) {
      state.users[id] = admin;
      isNewAccount = true;
    }
  }
  const orgId = admin.id;
  let org = state.organizations[orgId];
  if (!org) {
    if (!isNewAccount) throw new Error("Для существующей учётной записи не найдена организация");
    const localPart =
      buyerEmail
        .split("@")[0]
        .replace(/[^a-zA-Z0-9а-яА-Я_-]/g, " ")
        .trim()
        .slice(0, 80) || "клиента";
    const settings = {
      ...defaultOrganization,
      companyName: "Организация " + localPart,
      logo: "",
      address: "",
      website: "",
      phone: "",
      email: buyerEmail,
      telegram: "",
      whatsapp: "",
      max: "",
      vk: "",
      welcomeText: ""
    };
    org = state.organizations[orgId] = {
      id: orgId,
      adminId: orgId,
      userLimit: null,
      tariffId: order.tariff_id,
      accessType: "paid",
      settings
    };
  }
  const processed = org.processedOrderResults || {};
  let accessStartsAt,
    accessExpiresAt,
    oldTariffId = org.tariffId || null,
    setupToken = null,
    setupEmail = "";
  if (processed[order.id]) {
    accessStartsAt = processed[order.id].accessStartsAt;
    accessExpiresAt = processed[order.id].accessExpiresAt;
  } else {
    const now = new Date(),
      expiry = new Date(org.accessExpiresAt || 0),
      hasFuturePaid = org.accessType === "paid" && Number.isFinite(expiry.getTime()) && expiry > now;
    if (purpose === "tariff_downgrade") {
      accessStartsAt = order.access_starts_at || snapshot.effectiveAt || org.accessExpiresAt;
      accessExpiresAt = order.access_expires_at || addCalendarMonths(accessStartsAt, periodMonths);
      await client.query(
        "INSERT INTO organization_tariff_changes(organization_id,previous_tariff_id,new_tariff_id,effective_at,actor_user_id) VALUES($1,$2,$3,$4,NULL) ON CONFLICT(organization_id) DO UPDATE SET previous_tariff_id=EXCLUDED.previous_tariff_id,new_tariff_id=EXCLUDED.new_tariff_id,effective_at=EXCLUDED.effective_at,actor_user_id=NULL,created_at=NOW()",
        [orgId, snapshot.previousTariffId || oldTariffId, order.tariff_id, snapshot.effectiveAt || accessStartsAt]
      );
    } else if (purpose === "tariff_upgrade") {
      accessStartsAt = order.access_starts_at || org.accessStartsAt || now.toISOString();
      accessExpiresAt = order.access_expires_at || org.accessExpiresAt || null;
      org.tariffId = order.tariff_id;
    } else {
      accessStartsAt = hasFuturePaid ? expiry.toISOString() : now.toISOString();
      accessExpiresAt = addCalendarMonths(accessStartsAt, periodMonths);
      if (!oldTariffId || oldTariffId === order.tariff_id || purpose === "auto_renewal") org.tariffId = order.tariff_id;
      else if (!purpose) throw new Error("Для действующей организации смена тарифа оформляется через личный кабинет");
    }
    if (purpose !== "tariff_downgrade") {
      org.accessType = "paid";
      org.accessExpiresAt = accessExpiresAt;
      org.accessStartsAt = accessStartsAt;
      org.accessSuspensionMode = null;
      org.accessSuspendedImmediatelyAt = null;
      org.processedOrderResults = {
        ...processed,
        [order.id]: { accessStartsAt, accessExpiresAt, tariffId: org.tariffId }
      };
    }
  }
  admin.organizationId = orgId;
  admin.adminId = null;
  admin.username = buyerEmail;
  if (!admin.passwordHash) setupEmail = buyerEmail;
  write(state);
  await pendingDbWrite;
  if (!processed[order.id]) {
    if (purpose !== "tariff_downgrade") {
      if (oldTariffId !== org.tariffId)
        await recordTariffAssignment(
          orgId,
          oldTariffId,
          org.tariffId,
          null,
          purpose === "tariff_upgrade" ? "Оплата повышения тарифа через Т-Банк" : "Оплата заказа через Т-Банк",
          accessExpiresAt
        );
      await recordAccessEvent(
        orgId,
        purpose === "tariff_upgrade"
          ? "paid_tariff_upgraded"
          : purpose === "auto_renewal"
            ? "paid_access_renewed"
            : "paid_access_created",
        null,
        "Т-Банк подтвердил оплату заказа",
        { orderId: order.id, tariffId: org.tariffId, periodMonths, accessStartsAt, accessExpiresAt },
        "tbank-order-paid:" + order.id,
        "paid"
      );
    } else {
      await client.query(
        "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'tariff_downgrade_paid',$3,NULL,$4::jsonb,$5) ON CONFLICT(event_key) DO NOTHING",
        [
          crypto.randomBytes(12).toString("hex"),
          orgId,
          "Оплачен заказ на понижение тарифа через Т-Банк",
          JSON.stringify({
            orderId: order.id,
            previousTariffId: oldTariffId,
            newTariffId: order.tariff_id,
            effectiveAt: snapshot.effectiveAt,
            amount: Number(order.amount)
          }),
          "tbank-tariff-downgrade-paid:" + order.id
        ]
      );
    }
  }
  if (setupEmail) setupToken = await issueAccountSetupToken(client, order.id, admin.id);
  const paidUpdate = await client.query(
    "UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,NOW()),access_starts_at=$2,access_expires_at=$3,organization_id=$4,updated_at=NOW() WHERE id=$1 RETURNING paid_at",
    [order.id, accessStartsAt, accessExpiresAt, orgId]
  );
  const paidAt = paidUpdate.rows[0]?.paid_at || new Date().toISOString();
  await client.query(
    "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment,actor_user_id) VALUES($1,$2,'pending','paid','tbank_notification',$3,NULL)",
    [
      crypto.randomBytes(12).toString("hex"),
      order.id,
      purpose === "tariff_upgrade"
        ? "Т-Банк подтвердил доплату и применён новый тариф"
        : purpose === "tariff_downgrade"
          ? "Т-Банк подтвердил оплату понижения тарифа"
          : "Т-Банк подтвердил оплату заказа"
    ]
  );
  await client.query(
    "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'order_paid',$3,NULL,$4::jsonb,$5) ON CONFLICT(event_key) DO NOTHING",
    [
      crypto.randomBytes(12).toString("hex"),
      orgId,
      "Т-Банк подтвердил заказ «" + order.id + "»",
      JSON.stringify({
        orderId: order.id,
        buyerEmail,
        tariffId: order.tariff_id,
        amount: Number(order.amount),
        periodMonths,
        accessStartsAt,
        accessExpiresAt
      }),
      "tbank-order-paid-event:" + order.id
    ]
  );
  if (purpose === "auto_renewal")
    await client.query(
      "UPDATE organization_auto_renewals SET status='active',pending_order_id=NULL,next_charge_at=$2,updated_at=NOW() WHERE organization_id=$1",
      [orgId, accessExpiresAt]
    );
  return {
    organizationId: orgId,
    accessStartsAt,
    accessExpiresAt,
    setupToken,
    setupEmail,
    paymentNotice: {
      orderId: order.id,
      buyerEmail,
      tariffName: snapshot.tariffName || "Тариф",
      amount: Number(order.amount),
      paidAt
    }
  };
}
async function applyConfirmedTbankRefund(client, order, source = "tbank_notification", actorUserId = null) {
  if (order.refund_status === "refunded") {
    let hasOtherActiveAccess = false;
    if (order.organization_id) {
      const others = await client.query(
        "SELECT COUNT(*)::int AS count FROM orders WHERE organization_id=$1 AND id<>$2 AND status='paid' AND refund_status<>'refunded' AND access_starts_at<=NOW() AND access_expires_at>NOW()",
        [order.organization_id, order.id]
      );
      hasOtherActiveAccess = Number(others.rows[0]?.count || 0) > 0;
    }
    return { alreadyRefunded: true, organizationId: order.organization_id || null, hasOtherActiveAccess };
  }
  await client.query(
    "UPDATE orders SET refund_status='refunded',refund_amount=$2,refunded_at=COALESCE(refunded_at,NOW()),refund_error=NULL,updated_at=NOW() WHERE id=$1",
    [order.id, Number(order.amount)]
  );
  await client.query(
    "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment,actor_user_id) VALUES($1,$2,'paid','refunded',$3,$4,$5)",
    [crypto.randomBytes(12).toString("hex"), order.id, source, "Т-Банк подтвердил полный возврат средств", actorUserId]
  );
  let hasOtherActiveAccess = false;
  if (order.organization_id) {
    const others = await client.query(
      "SELECT COUNT(*)::int AS count FROM orders WHERE organization_id=$1 AND id<>$2 AND status='paid' AND refund_status<>'refunded' AND access_starts_at<=NOW() AND access_expires_at>NOW()",
      [order.organization_id, order.id]
    );
    hasOtherActiveAccess = Number(others.rows[0]?.count || 0) > 0;
  }
  return { organizationId: order.organization_id || null, hasOtherActiveAccess };
}
async function restoreOrganizationTariffAfterTbankRefund(order) {
  const snapshot = order?.snapshot || {};
  if (snapshot.orderPurpose !== "tariff_upgrade" || !order.organization_id || !snapshot.previousTariffId) return false;
  const state = read(),
    org = state.organizations?.[order.organization_id];
  if (!org || org.tariffId !== order.tariff_id) return false;
  const previousTariffId = String(snapshot.previousTariffId),
    refundedTariffId = org.tariffId;
  org.tariffId = previousTariffId;
  org.accessSuspensionMode = null;
  org.accessSuspendedImmediatelyAt = null;
  write(state);
  await pendingDbWrite;
  await recordTariffAssignment(
    order.organization_id,
    refundedTariffId,
    previousTariffId,
    null,
    "Возврат доплаты за повышение тарифа",
    org.accessExpiresAt || order.access_expires_at || null
  );
  await recordSystemEvent(
    order.organization_id,
    "tariff_upgrade_refunded",
    "После полного возврата восстановлен прежний тариф организации",
    { orderId: order.id, previousTariffId: refundedTariffId, restoredTariffId: previousTariffId },
    "tbank-tariff-upgrade-refunded:" + order.id
  );
  return true;
}
async function suspendOrganizationAfterTbankRefund(organizationId, hasOtherActiveAccess) {
  if (!organizationId || hasOtherActiveAccess) return;
  const state = read(),
    org = state.organizations?.[organizationId];
  if (org && org.accessSuspensionMode !== "immediate") {
    org.accessSuspensionMode = "immediate";
    org.accessSuspendedImmediatelyAt = new Date().toISOString();
    await write(state);
    await pendingDbWrite;
  }
}
async function refreshTbankRefundStatus(orderId) {
  const found = await pgStore.pool.query(
    "SELECT id,amount,status,organization_id,payment_provider,provider_payment_id,refund_status,snapshot,access_expires_at,tariff_id FROM orders WHERE id=$1",
    [orderId]
  );
  if (!found.rowCount) return null;
  const order = found.rows[0];
  if (order.payment_provider !== "tbank" || !order.provider_payment_id) return order;
  if (order.refund_status === "refunded") {
    const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(order).catch((error) => {
      console.error("Refunded tariff restoration error:", error.message);
      return false;
    });
    if (!tariffRestored && order.organization_id) {
      const others = await pgStore.pool.query(
        "SELECT COUNT(*)::int AS count FROM orders WHERE organization_id=$1 AND id<>$2 AND status='paid' AND refund_status<>'refunded' AND access_starts_at<=NOW() AND access_expires_at>NOW()",
        [order.organization_id, order.id]
      );
      await suspendOrganizationAfterTbankRefund(order.organization_id, Number(others.rows[0]?.count || 0) > 0).catch(
        (error) => console.error("Refund access reconciliation error:", error.message)
      );
    }
    return order;
  }
  if (!["processing", "unknown"].includes(order.refund_status)) return order;
  let providerStatus = null;
  try {
    const config = tbankConfig();
    const state = await getTbankPaymentState({
      terminalKey: config.terminalKey,
      password: config.password,
      paymentId: order.provider_payment_id,
      apiUrl: config.apiUrl
    });
    providerStatus = state.status || "UNKNOWN";
    if (
      state.amount != null &&
      Number(state.amount) > 0 &&
      Number(state.amount) !== Math.round(Number(order.amount) * 100)
    )
      throw new Error(
        "Сумма GetState от Т-Банка: " +
          String(state.amount) +
          "; сумма заказа в БД: " +
          String(order.amount) +
          " ₽; ожидалось: " +
          Math.round(Number(order.amount) * 100) +
          " коп."
      );
    if (state.status === "REFUNDED") {
      const client = await pgStore.pool.connect();
      let result;
      try {
        await client.query("BEGIN");
        const locked = await client.query(
          "SELECT id,amount,status,organization_id,refund_status,snapshot,tariff_id,access_expires_at FROM orders WHERE id=$1 FOR UPDATE",
          [orderId]
        );
        if (!locked.rowCount) throw new Error("Заказ не найден");
        const current = locked.rows[0];
        result = await applyConfirmedTbankRefund(client, current, "tbank_get_state", null);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
      const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(order);
      if (!tariffRestored)
        await suspendOrganizationAfterTbankRefund(result.organizationId, result.hasOtherActiveAccess);
    } else if (state.status === "REFUNDING") {
      await pgStore.pool.query(
        "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId]
      );
    } else if (state.status === "CANCEL_CHECKING" || state.status === "REVERSING") {
      await pgStore.pool.query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Т-Банк ещё проверяет результат возврата (" + state.status + ")."]
      );
    } else if (state.status === "CONFIRMED") {
      await pgStore.pool.query(
        "UPDATE orders SET refund_status='failed',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Т-Банк сообщает CONFIRMED: полный возврат пока не подтверждён."]
      );
    } else {
      await pgStore.pool.query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Неожиданный статус Т-Банка при проверке возврата: " + providerStatus + "."]
      );
    }
  } catch (error) {
    const message = String(error.message || "Не удалось получить статус Т-Банка").slice(0, 500);
    console.error("T-Bank refund status refresh error:", message);
    await pgStore.pool
      .query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status IN ('processing','unknown')",
        [orderId, "Ошибка проверки Т-Банка: " + message]
      )
      .catch((dbError) => console.error("Could not persist T-Bank refund check error:", dbError.message));
  }
  const latest = await pgStore.pool.query(
    "SELECT id,amount,status,organization_id,payment_provider,provider_payment_id,refund_status,refund_amount,refunded_at,refund_error FROM orders WHERE id=$1",
    [orderId]
  );
  return { ...(latest.rows[0] || order), provider_status: providerStatus };
}
async function processTbankNotification(notification) {
  const config = tbankConfig();
  if (!config.terminalKey || !config.password) throw new Error("T-Банк не настроен");
  if (String(notification.TerminalKey || "") !== config.terminalKey || !verifyTbankToken(notification, config.password))
    throw new Error("Invalid T-Bank notification signature");
  const status = String(notification.Status || ""),
    paymentId = String(notification.PaymentId || ""),
    providerOrderId = String(notification.OrderId || "");
  if (!paymentId || !providerOrderId) throw new Error("Missing T-Bank payment identifiers");
  const client = await pgStore.pool.connect();
  let setup = null;
  try {
    await client.query("BEGIN");
    const found = await client.query(
      "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id,access_starts_at,access_expires_at,payment_provider,provider_payment_id,provider_order_id,refund_status FROM orders WHERE payment_provider='tbank' AND (provider_order_id=$1 OR provider_payment_id=$2) FOR UPDATE",
      [providerOrderId, paymentId]
    );
    if (!found.rowCount) throw new Error("TourBoard order not found for T-Bank notification");
    const order = found.rows[0];
    if (String(order.provider_order_id) !== providerOrderId || String(order.provider_payment_id) !== paymentId)
      throw new Error("T-Bank payment identifiers do not match the order");
    if (Number(notification.Amount) !== Math.round(Number(order.amount) * 100))
      throw new Error("T-Bank payment amount does not match the order");
    const eventKey = paymentId + ":" + status;
    const inserted = await client.query(
      "INSERT INTO payment_webhook_events(id,provider,external_event_id,event_type,order_id,processing_status,payload) VALUES($1,'tbank',$2,$3,$4,'pending',$5::jsonb) ON CONFLICT(provider,external_event_id) DO NOTHING RETURNING id",
      [crypto.randomBytes(12).toString("hex"), eventKey, status, order.id, JSON.stringify(notification)]
    );
    if (!inserted.rowCount) {
      await client.query("COMMIT");
      return { duplicate: true };
    }
    let refundFinalization = null;
    if (status === "CONFIRMED" && notification.Success === true && String(notification.ErrorCode) === "0") {
      if (order.status === "pending") setup = await applyConfirmedTbankOrder(client, order);
      else if (order.status !== "paid") throw new Error("Order is not payable in its current state");
    } else if (status === "REFUNDING" && notification.Success === true && String(notification.ErrorCode) === "0") {
      if (order.status !== "paid") throw new Error("Refund notification received for an order that is not paid");
      if (order.refund_status !== "refunded")
        await client.query(
          "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1",
          [order.id]
        );
    } else if (status === "REFUNDED" && notification.Success === true && String(notification.ErrorCode) === "0") {
      if (order.status !== "paid") throw new Error("Refund confirmation received for an order that is not paid");
      refundFinalization = await applyConfirmedTbankRefund(client, order, "tbank_notification", null);
    } else if (status === "PARTIAL_REFUNDED") {
      await client.query(
        "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status<>'refunded'",
        [order.id, "Т-Банк сообщил о частичном возврате. TourBoard поддерживает только полный возврат."]
      );
    } else if (["REJECTED", "CANCELED", "CANCELLED", "REVERSED", "DEADLINE_EXPIRED"].includes(status)) {
      await client.query("UPDATE orders SET payment_url=NULL,updated_at=NOW() WHERE id=$1 AND status='pending'", [
        order.id
      ]);
    }
    await client.query(
      "UPDATE payment_webhook_events SET processing_status='processed',processed_at=NOW() WHERE provider='tbank' AND external_event_id=$1",
      [eventKey]
    );
    await client.query("COMMIT");
    if (refundFinalization) {
      const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(order).catch((error) => {
        console.error("Refunded tariff restoration error:", error.message);
        return false;
      });
      if (!tariffRestored)
        await suspendOrganizationAfterTbankRefund(
          refundFinalization.organizationId,
          refundFinalization.hasOtherActiveAccess
        ).catch((error) => console.error("Refund access suspension persistence error:", error.message));
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (setup?.setupToken) {
    try {
      await sendAccountSetupEmail(setup.setupEmail, setup.setupToken);
    } catch (error) {
      console.error("T-Bank account setup email error:", error.message);
    }
  }
  if (setup?.paymentNotice) {
    try {
      await creatorNotifications?.enqueue("payment_received", {
        organizationName: "Заказ " + setup.paymentNotice.orderId,
        details: setup.paymentNotice,
        eventKey: "payment-received:" + setup.paymentNotice.orderId
      });
    } catch (error) {
      console.error("Creator successful payment notification error:", error.message);
    }
  }
  return { ok: true };
}

function read() {
  if (dbCache) return dbCache;
  try {
    return JSON.parse(fs.readFileSync(DATA, "utf8"));
  } catch {
    return { collections: {} };
  }
}
function write(db, options = {}) {
  const snapshot = JSON.parse(JSON.stringify(db));
  if (pgStore && options.organizationDeletion) {
    pendingDbWrite = pendingDbWrite
      .catch(() => {})
      .then(() => pgStore.persist(snapshot, options))
      .then(() => {
        dbCache = db;
        try {
          const tmp = DATA + "." + process.pid + ".tmp";
          fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
          fs.renameSync(tmp, DATA);
        } catch (error) {
          console.error("Local snapshot refresh after organization deletion failed:", error.message);
        }
      });
    return pendingDbWrite;
  }
  dbCache = db;
  const tmp = DATA + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
  fs.renameSync(tmp, DATA);
  if (pgStore) pendingDbWrite = pendingDbWrite.catch(() => {}).then(() => pgStore.persist(snapshot, options));
  return pendingDbWrite;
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
async function waitForDatabaseWrite(res) {
  try {
    await pendingDbWrite;
    return true;
  } catch (error) {
    console.error("PostgreSQL persistence error:", error.message);
    if (!res.writableEnded) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: "Не удалось сохранить данные в PostgreSQL" }));
    }
    return false;
  }
}
function send(res, status, obj, headers = {}) {
  pendingDbWrite
    .then(() => {
      if (res.writableEnded) return;
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...headers
      });
      res.end(JSON.stringify(obj));
    })
    .catch((error) => {
      console.error("PostgreSQL persistence error:", error.message);
      if (!res.writableEnded) {
        res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "Не удалось сохранить данные в PostgreSQL" }));
      }
    });
}
function applyCors(req, res) {
  const origin = req.headers.origin || "";
  if (allowedOrigin(origin, { publicUrl: PUBLIC_URL, allowLocalhost: process.env.NODE_ENV !== "production" })) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Tour-Selection");
    res.setHeader("Vary", "Origin");
  }
}
// The collection editor copies computed browser styles into the email HTML.
// That can inflate the message to 100+ KB and cause Gmail to clip the footer.
// Keep only properties that materially affect email rendering; discard editor
// layout/debug properties (flex/grid/inset/opacity/etc.) before sending.
const emailStyleProperties = new Set([
  "display",
  "width",
  "max-width",
  "margin",
  "padding",
  "background",
  "background-color",
  "color",
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "text-align",
  "text-decoration",
  "vertical-align",
  "border",
  "border-top",
  "border-bottom",
  "border-collapse",
  "table-layout",
  "border-radius",
  "white-space",
  "overflow-wrap"
]);
function compactEmailHtmlStyles(html) {
  return String(html).replace(/\sstyle\s*=\s*(["'])[\s\S]*?\1/gi, (match, quote) => {
    const raw = match.slice(match.indexOf(quote) + 1, -1),
      kept = [];
    for (const declaration of raw.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 1) continue;
      const name = declaration.slice(0, colon).trim().toLowerCase(),
        value = declaration.slice(colon + 1).trim();
      if (!emailStyleProperties.has(name) || !value || /expression\s*\(|javascript\s*:/i.test(value)) continue;
      kept.push(name + ":" + value);
    }
    return kept.length ? " style=" + quote + kept.join(";") + quote : "";
  });
}
const publicPageMeta = {
  "/": {
    title: "TourBoard — подборки туров для туристических агентств",
    description:
      "Создавайте красивые подборки туров, оформляйте предложения для туристов, отправляйте клиентам в один клик, отслеживайте просмотры и ведите заявки во встроенной CRM."
  },
  "/features": {
    title: "Возможности TourBoard — сервис для турагентств",
    description:
      "Сервис для турагентств и менеджеров по туризму: создание подборок с помощью расширения Chrome, оформление предложений, отправка клиентам, аналитика, обратная связь и CRM для ведения заявок."
  },
  "/tariffs": {
    title: "Тарифы и подписка на сервис TourBoard для турагентства",
    description:
      "Сравните тарифы TourBoard для туристических агентств: лимиты пользователей, шаблоны подборок, аналитика и доступные периоды оплаты."
  },
  "/start": {
    title: "Инструкция по созданию подборок туров — TourBoard",
    description:
      "Пошаговая инструкция для турагента: настройка организации, установка расширения Chrome, добавление предложений, создание и отправка подборки клиенту."
  },
  "/examples": {
    title: "Красивые подборки туров для клиентов — примеры | TourBoard",
    description:
      "Посмотрите примеры туристических предложений и подборок туров. Узнайте, как оформить варианты отдыха и отправить клиенту готовую подборку."
  },
  "/faq": {
    title: "Вопросы о создании подборок туров и работе TourBoard",
    description:
      "Ответы на вопросы турагентов о создании подборок, расширении Chrome, отправке предложений клиентам, CRM, тарифах и аналитике."
  },
  "/offer": {
    title: "Публичная оферта — TourBoard",
    description:
      "Публичная оферта TourBoard: условия предоставления доступа к сервису для туристических агентств и организаций."
  },
  "/crm-dlya-turagentstva": {
    title: "CRM для турагентства: сделки, оплаты и напоминания — TourBoard",
    description:
      "CRM для турагентства, которая заполняется сама: сделка создаётся при сохранении подборки туров, заявки «Забронировать» попадают в CRM, а менеджер получает задачи, напоминания об оплатах и отчёты."
  },
  "/privacy": {
    title: "Политика обработки персональных данных — TourBoard",
    description: "Политика обработки персональных данных пользователей сервиса TourBoard."
  }
};
function sendPage(res, file, routePath = "/", pageData = {}) {
  fs.readFile(path.join(__dirname, "public", file), (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const meta = publicPageMeta[routePath];
    if (meta) {
      let html = data.toString("utf8");
      const safe = (value) =>
        String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      html = html.replace(/<title>[^<]*<\/title>/i, "<title>" + safe(meta.title) + "</title>");
      const canonical = '<link rel="canonical" href="https://tourboard.online' + routePath + '">';
      if (/<link rel="canonical"[^>]*>/i.test(html)) html = html.replace(/<link rel="canonical"[^>]*>/i, canonical);
      else html = html.replace("</head>", canonical + "\n</head>");
      const description = '<meta name="description" content="' + safe(meta.description) + '">';
      if (/<meta name="description"[^>]*>/i.test(html))
        html = html.replace(/<meta name="description"[^>]*>/i, description);
      else html = html.replace("</head>", description + "\n</head>");
      const tags = [
        ["property", "og:description", meta.description],
        ["property", "og:title", meta.title],
        ["property", "og:url", "https://tourboard.online" + routePath],
        ["property", "og:type", "website"],
        ["name", "twitter:card", "summary_large_image"],
        ["name", "twitter:title", meta.title],
        ["name", "twitter:description", meta.description]
      ];
      for (const [attr, key, value] of tags) {
        const tag = "<meta " + attr + '="' + key + '" content="' + safe(value) + '">';
        let replaced = false;
        html = html.replace(/<meta\s+([^>]+)>/gi, (whole, attrs) => {
          const found = attrs.match(/\b(property|name)=["']([^"']+)["']/i);
          if (found && found[1].toLowerCase() === attr && found[2] === key) {
            replaced = true;
            return tag;
          }
          return whole;
        });
        if (!replaced) html = html.replace("</head>", tag + "\n</head>");
      }
      const structuredData = getPublicStructuredData(routePath, meta, pageData);
      if (structuredData) {
        const jsonLd = JSON.stringify(structuredData).replace(/</g, "\\u003c");
        html = html.replace("</head>", '<script type="application/ld+json">' + jsonLd + "</script>\n</head>");
      }
      const seoContent = renderPublicSeoContent(routePath, pageData);
      if (seoContent)
        html = html.replace(
          /(<main\b[^>]*id="site-content"[^>]*>)[\s\S]*?(<\/main>)/i,
          (match, open, close) =>
            open.replace(/>$/, routePath === "/tariffs" ? ">" : ' data-server-rendered="true">') + seoContent + close
        );
      data = Buffer.from(html, "utf8");
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(data);
  });
}
function body(req) {
  return new Promise((resolve, reject) => {
    let b = "";
    req.on("data", (c) => {
      b += c;
      if (b.length > 10e6) reject(new Error("payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(b || "{}"));
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
  });
}
function cookie(req, name) {
  const raw = req.headers.cookie || "";
  const m = raw.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : "";
}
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
    managerId: user.managerId || null,
    adminId: user.adminId || null,
    name: user.name || "",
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
    db.users?.[item.ownerId] ||
    db.users?.[item.adminId] ||
    Object.values(db.users || {}).find((u) => u.role === "admin");
  return { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), ...(owner?.settings || {}) };
}
function publicSettings(db, item) {
  const admin =
    db.users?.[item.adminId] ||
    db.users?.[item.ownerId] ||
    Object.values(db.users || {}).find((u) => u.role === "admin");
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

const SUBSCRIPTION_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const { createSubscriptionNotificationService } = require("./subscription-notifications");
const { createCreatorNotificationService } = require("./creator-notifications");
const {
  normalizeOrderEmail,
  normalizeIdempotencyKey,
  createOrderSnapshot,
  serializeOrder
} = require("./order-service");
const {
  normalizeRenewalPeriod,
  renewalPrice,
  renewalIdempotencyKey,
  priceChangeNotice,
  prepareDueRenewalOrders
} = require("./auto-renewal");
const { applyDueTariffChanges, isValidEmail, subtractCalendarMonths } = require("./tariff-change");
let subscriptionNotifications = null,
  creatorNotifications = null;
async function runSubscriptionLifecycle() {
  if (!pgStore || !subscriptionNotifications) return;
  await subscriptionNotifications.runLifecycle({ db: read(), recordAccessEvent, recordSystemEvent });
  try {
    await prepareDueRenewalOrders({ pool: pgStore.pool, createOrderSnapshot, recordSystemEvent });
  } catch (error) {
    console.error("Auto-renewal preparation error:", error.message);
  }
  const currentDb = read(),
    now = Date.now();
  for (const admin of Object.values(currentDb.users || {}).filter((item) => item.role === "admin")) {
    const org = currentDb.organizations?.[admin.id];
    if (!org?.accessExpiresAt) continue;
    const expiry = new Date(org.accessExpiresAt).getTime();
    if (!Number.isFinite(expiry)) continue;
    const settings = orgSettingsFor(currentDb, admin),
      organizationName = settings.companyName || "Организация";
    const access = organizationAccessState(currentDb, admin, now);
    if ((org.accessType || "paid") === "paid" && expiry <= now && !org.paidAccessTerminationMode) {
      await creatorNotifications?.enqueue("paid_period_ended", {
        organizationId: admin.id,
        organizationName,
        details: { expiresAt: org.accessExpiresAt },
        eventKey: "paid-period-ended:" + admin.id + ":" + new Date(expiry).toISOString()
      });
    }
    if (access.status === "suspended" && org.accessSuspensionMode !== "immediate") {
      await creatorNotifications?.enqueue("access_suspended", {
        organizationId: admin.id,
        organizationName,
        details: { expiresAt: org.accessExpiresAt },
        eventKey: "access-suspended:" + admin.id + ":" + new Date(expiry).toISOString()
      });
    }
  }
  await creatorNotifications?.deliverPending();
}
const app = http.createServer(async (req, res) => {
  const requestHost = String(req.headers.host || "")
    .toLowerCase()
    .replace(/:\\d+$/, "");
  if (requestHost === "www.tourboard.online" && (req.method === "GET" || req.method === "HEAD")) {
    res.writeHead(301, {
      "Location": "https://tourboard.online" + (req.url || "/"),
      "Cache-Control": "public, max-age=86400"
    });
    return res.end();
  }
  applyCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const originCheck = validateRequestOrigin(req, {
      publicUrl: PUBLIC_URL,
      allowLocalhost: process.env.NODE_ENV !== "production"
    });
    if (!originCheck.allowed && cookie(req, "ts_session"))
      return send(res, 403, { error: "Запрос отклонён: источник не подтверждён", code: "CSRF_ORIGIN_REJECTED" });
    if (originCheck.origin && !originCheck.allowed)
      return send(res, 403, { error: "Запрос отклонён: источник не разрешён", code: "CSRF_ORIGIN_REJECTED" });
  }
  const u = new URL(req.url, "http://localhost"),
    db = read();
  if (req.method === "GET" && u.pathname === "/api/crm/access") {
    const user = currentUser(req);
    if (!user) return send(res, 401, { error: "Требуется авторизация" });
    if (!["admin", "manager"].includes(user.role))
      return send(res, 200, {
        allowed: false,
        mode: "hidden",
        canRead: false,
        canWrite: false,
        reason: "role_not_allowed"
      });
    let present = false;
    const orgId = user.role === "admin" ? user.id : user.adminId;
    try {
      const r = await pgStore.pool.query(
        "SELECT EXISTS(SELECT 1 FROM crm_deals WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_client_profiles WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_tasks WHERE organization_id=$1) AS present",
        [orgId]
      );
      present = r.rows[0]?.present === true;
    } catch (error) {
      console.error("CRM access check error:", error.message);
    }
    const access = crmAccessState(read(), user, { hasCrmData: present });
    return send(res, 200, {
      allowed: access.allowed,
      mode: access.mode,
      canRead: access.canRead,
      canWrite: access.canWrite,
      reason: access.reason,
      role: user.role,
      name: user.name || "",
      userId: user.id
    });
  }
  if (crmHandler && u.pathname.startsWith("/api/crm/")) {
    const handled = await crmHandler(req, res, u);
    if (handled !== false) return;
  }

  if (req.method === "GET" && u.pathname.startsWith("/t/p/")) {
    const token = decodeURIComponent(u.pathname.slice(5).replace(".gif", "")),
      share = findAnalyticsShare(db, token);
    if (!share) {
      res.writeHead(404, { "Cache-Control": "no-store" });
      return res.end();
    }
    recordAnalyticsEvent(db, share, "email_open");
    write(db);
    if (!(await waitForDatabaseWrite(res))) return;
    const gif = Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64");
    res.writeHead(200, {
      "Content-Type": "image/gif",
      "Content-Length": gif.length,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache"
    });
    return res.end(gif);
  }
  if (req.method === "GET" && u.pathname.startsWith("/s/")) {
    const token = decodeURIComponent(u.pathname.slice(3)),
      share = findAnalyticsShare(db, token);
    if (!share || !db.collections?.[share.collectionId]) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Ссылка не найдена или устарела");
    }
    recordAnalyticsEvent(db, share, "share_click", { viewerUserId: currentUser(req)?.id || null });
    const booking = u.searchParams.get("booking") === "1",
      offerIndex = Number(u.searchParams.get("offerIndex"));
    if (booking && Number.isInteger(offerIndex) && offerIndex >= 0) {
      const collection = db.collections[share.collectionId];
      if (!collection.offers || offerIndex >= collection.offers.length) {
        write(db);
        if (!(await waitForDatabaseWrite(res))) return;
        res.writeHead(302, {
          Location: PUBLIC_URL + "/c/" + encodeURIComponent(share.collectionId) + "?tb=" + encodeURIComponent(token),
          "Cache-Control": "no-store"
        });
        return res.end();
      }
      recordAnalyticsEvent(db, share, "booking_click", { offerIndex });
      write(db);
      if (!(await waitForDatabaseWrite(res))) return;
      res.writeHead(302, {
        Location:
          PUBLIC_URL +
          "/booking?collectionId=" +
          encodeURIComponent(share.collectionId) +
          "&offerIndex=" +
          offerIndex +
          "&tb=" +
          encodeURIComponent(token),
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin-when-cross-origin"
      });
      return res.end();
    }
    write(db);
    if (!(await waitForDatabaseWrite(res))) return;
    res.writeHead(302, {
      Location: PUBLIC_URL + "/c/" + encodeURIComponent(share.collectionId) + "?tb=" + encodeURIComponent(token),
      "Cache-Control": "no-store",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    });
    return res.end();
  }
  if (req.method === "GET" && /^\/api\/analytics\/collection\/[^/]+$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    const collectionId = decodeURIComponent(u.pathname.split("/").pop()),
      collection = db.collections?.[collectionId];
    if (!collection) return send(res, 404, { error: "Подборка не найдена" });
    if (!collectionOwnerAllowed(user, collection, db))
      return send(res, 403, { error: "Нет доступа к статистике этой подборки" });
    const shares = Object.values(db.analyticsShares || {}).filter((x) => x.collectionId === collectionId),
      shareIds = new Set(shares.map((x) => x.id));
    const events = (db.analyticsEvents || []).filter((x) => x.collectionId === collectionId && shareIds.has(x.shareId));
    const count = (type) => events.filter((x) => x.type === type).length;
    const viewedShares = new Set(events.filter((x) => x.type === "page_view").map((x) => x.shareId));
    const sourceNames = { telegram: "Telegram", whatsapp: "WhatsApp", max: "MAX", vk: "VK", email: "Email" };
    const sources = Object.entries(sourceNames)
      .map(([key, label]) => ({
        source: key,
        label,
        links: shares.filter((x) => x.source === key).length,
        clicks: events.filter((x) => x.type === "share_click" && x.source === key).length,
        views: events.filter((x) => x.type === "page_view" && x.source === key).length,
        emailSent: events.filter((x) => x.type === "email_sent" && x.source === key).length
      }))
      .filter((x) => x.links || x.clicks || x.views || x.emailSent);
    const offerClicks = {};
    for (const event of events.filter((x) => x.type === "booking_click")) {
      const key = Number.isInteger(event.offerIndex) ? String(event.offerIndex) : "unknown";
      offerClicks[key] = (offerClicks[key] || 0) + 1;
    }
    const offers = Object.entries(offerClicks)
      .map(([key, clicks]) => ({
        offerIndex: key === "unknown" ? null : Number(key),
        title:
          key === "unknown"
            ? "Предложение (номер не записан)"
            : String(
                collection.offers?.[Number(key)]?.hotel ||
                  collection.offers?.[Number(key)]?.name ||
                  "Предложение " + (Number(key) + 1)
              ),
        clicks
      }))
      .sort((a, b) => b.clicks - a.clicks);
    const days = {};
    for (const event of events) {
      if (!["page_view", "share_click", "booking_click"].includes(event.type)) continue;
      const day = String(event.createdAt || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      days[day] = days[day] || { date: day, views: 0, shareClicks: 0, bookingClicks: 0 };
      if (event.type === "page_view") days[day].views++;
      if (event.type === "share_click") days[day].shareClicks++;
      if (event.type === "booking_click") days[day].bookingClicks++;
    }
    const daily = Object.values(days)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30);
    const organizationAdminId = collectionOrganizationId(db, collection),
      tariff = organizationAdminId ? organizationTariff(db, organizationAdminId) : null,
      analyticsLevel = tariff?.analyticsLevel || "advanced",
      basicAnalytics = analyticsLevel === "basic";
    return send(res, 200, {
      analyticsLevel,
      collection: {
        id: collection.id,
        title: collection.title,
        createdAt: collection.createdAt,
        updatedAt: collection.updatedAt,
        offerCount: (collection.offers || []).length
      },
      summary: {
        links: basicAnalytics ? undefined : shares.length,
        emailSent: count("email_sent"),
        shareClicks: count("share_click"),
        views: count("page_view"),
        uniqueShareViews: viewedShares.size,
        emailOpens: count("email_open"),
        bookingClicks: basicAnalytics ? undefined : count("booking_click"),
        contactClicks: count("contact_click"),
        objectClicks: basicAnalytics ? undefined : count("object_link_click"),
        outboundClicks: basicAnalytics ? undefined : count("outbound_click")
      },
      sources: basicAnalytics ? [] : sources,
      offers: basicAnalytics ? [] : offers,
      daily: basicAnalytics
        ? daily.map(({ date, views, shareClicks }) => ({ date, views, shareClicks, bookingClicks: 0 }))
        : daily,
      generatedAt: new Date().toISOString()
    });
  }
  if (req.method === "POST" && u.pathname === "/api/analytics/view") {
    try {
      const input = await body(req),
        token = String(input.token || ""),
        share = findAnalyticsShare(db, token),
        collectionId = String(input.collectionId || "");
      if (!share || share.collectionId !== collectionId || !db.collections?.[collectionId])
        return send(res, 404, { error: "Отслеживаемая ссылка не найдена" });
      recordAnalyticsEvent(db, share, "page_view", { viewerUserId: currentUser(req)?.id || null });
      write(db);
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: "Не удалось записать событие" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/analytics/action") {
    try {
      const input = await body(req),
        token = String(input.token || ""),
        share = findAnalyticsShare(db, token),
        collectionId = String(input.collectionId || ""),
        action = String(input.action || "");
      if (!share || share.collectionId !== collectionId || !db.collections?.[collectionId])
        return send(res, 404, { error: "Отслеживаемая ссылка не найдена" });
      if (!["booking_click", "contact_click", "object_link_click", "outbound_click"].includes(action))
        return send(res, 400, { error: "Неизвестное событие" });
      recordAnalyticsEvent(db, share, action, { viewerUserId: currentUser(req)?.id || null });
      write(db);
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: "Не удалось записать событие" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/auth/status")
    return send(res, 200, {
      setupRequired:
        !Object.values(db.users || {}).some((x) => x.role === "admin") &&
        !Object.values(db.users || {}).some((x) => x.role === "creator")
    });
  if (req.method === "POST" && u.pathname === "/api/auth/setup") {
    try {
      const input = await body(req);
      if (Object.values(db.users || {}).some((x) => x.role === "admin"))
        return send(res, 409, { error: "Администратор уже создан. Войдите в систему." });
      if (Object.values(db.users || {}).some((x) => x.role === "creator"))
        return send(res, 403, {
          error: "Первого администратора создаёт пользователь «Создатель». Войдите под его учётной записью."
        });
      if (!validateUsername(input.username))
        return send(res, 400, { error: "Логин: 3–40 символов или корректный Email" });
      if (!passwordValid(input.password))
        return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
      db.users = db.users || {};
      const id = "admin";
      const user = {
        id,
        username: input.username.toLowerCase(),
        passwordHash: await passwordHash(input.password),
        role: "admin",
        managerId: null,
        adminId: null,
        organizationId: id,
        name: String(input.name || "Администратор")
          .trim()
          .slice(0, 150),
        settings: {
          ...Object.fromEntries(personalKeys.map((k) => [k, db.settings?.[k] ?? defaultOrganization[k] ?? ""])),
          name: String(input.name || db.settings?.name || "").trim()
        },
        createdAt: new Date().toISOString()
      };
      if (Object.values(db.users).some((x) => x.username === user.username))
        return send(res, 409, { error: "Такой логин уже существует" });
      db.users[id] = user;
      migrateLegacy(db, id);
      write(db);
      setSession(res, user);
      return send(res, 201, { user: safeUser(user) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/auth/password-reset/request") {
    try {
      cleanupPasswordResets();
      const input = await body(req),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        email = String(input.email || "")
          .trim()
          .toLowerCase();
      if (!validateUsername(username) || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return send(res, 200, {
          ok: true,
          message: "Если данные совпадают с настройками учётной записи, код отправлен на указанную почту."
        });
      const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "")
          .split(",")[0]
          .trim(),
        requestKey = ip + ":" + username;
      if ((passwordResetRequests.get(requestKey) || 0) > Date.now())
        return send(res, 429, { error: "Повторно запросить код можно через минуту." });
      passwordResetRequests.set(requestKey, Date.now() + 60 * 1000);
      const user = Object.values(db.users || {}).find((x) => x.username === username && !x.disabled),
        storedEmail = user ? resetEmailFor(db, user) : "";
      if (user && storedEmail && storedEmail === email) {
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0"),
          key = user.id;
        const resetRecord = {
          codeHash: crypto.createHash("sha256").update(code).digest("hex"),
          expiresAt: Date.now() + PASSWORD_RESET_CODE_TTL,
          attempts: 0
        };
        passwordResetCodes.set(key, resetRecord);
        setTimeout(() => {
          if (passwordResetCodes.get(key) === resetRecord) passwordResetCodes.delete(key);
        }, PASSWORD_RESET_CODE_TTL);
        for (const [token, value] of passwordResetTokens)
          if (value.userId === user.id) passwordResetTokens.delete(token);
        const transport = resetMailTransport("info"),
          from = mailFrom("info");
        const html =
          '<div style="font-family:Arial,sans-serif;color:#20344d;max-width:560px;margin:auto"><h2 style="color:#1769b2">Восстановление пароля TourBoard</h2><p>Код для восстановления пароля:</p><div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:16px 20px;background:#f1f6fc;border-radius:10px;text-align:center">' +
          code +
          "</div><p>Код действует 3 минуты. Если вы не запрашивали восстановление пароля, просто проигнорируйте это письмо.</p></div>";
        await transport.sendMail({
          from,
          to: storedEmail,
          subject: "Код восстановления пароля TourBoard",
          html,
          text: "Код восстановления пароля TourBoard: " + code + "\nКод действует 3 минуты."
        });
      }
      return send(res, 200, {
        ok: true,
        message: "Если данные совпадают с настройками учётной записи, код отправлен на указанную почту."
      });
    } catch (e) {
      console.error("Password reset email error:", e.code || "", e.message);
      return send(res, 503, {
        error: "Не удалось отправить письмо. Попробуйте позже или обратитесь к администратору."
      });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/auth/password-reset/verify") {
    try {
      cleanupPasswordResets();
      const input = await body(req),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        code = String(input.code || "").trim();
      const user = Object.values(db.users || {}).find((x) => x.username === username && !x.disabled),
        record = user ? passwordResetCodes.get(user.id) : null;
      if (!record || record.expiresAt <= Date.now() || !/^[0-9]{6}$/.test(code)) {
        if (record && record.expiresAt <= Date.now()) passwordResetCodes.delete(user.id);
        return send(res, 400, { error: "Код неверный или срок его действия истёк. Запросите новый код." });
      }
      record.attempts++;
      const supplied = crypto.createHash("sha256").update(code).digest("hex"),
        a = Buffer.from(supplied, "hex"),
        b = Buffer.from(record.codeHash, "hex");
      if (record.attempts > 5 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        if (record.attempts >= 5) passwordResetCodes.delete(user.id);
        return send(res, 400, { error: "Код неверный или срок его действия истёк. Запросите новый код." });
      }
      passwordResetCodes.delete(user.id);
      const resetToken = crypto.randomBytes(32).toString("hex");
      const grant = { userId: user.id, expiresAt: Date.now() + PASSWORD_RESET_TOKEN_TTL };
      passwordResetTokens.set(resetToken, grant);
      setTimeout(() => {
        if (passwordResetTokens.get(resetToken) === grant) passwordResetTokens.delete(resetToken);
      }, PASSWORD_RESET_TOKEN_TTL);
      return send(res, 200, { ok: true, resetToken });
    } catch (e) {
      return send(res, 400, { error: "Не удалось проверить код" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/auth/password-reset/complete") {
    try {
      cleanupPasswordResets();
      const input = await body(req),
        token = String(input.resetToken || ""),
        password = String(input.password || ""),
        confirmation = String(input.confirmPassword || ""),
        grant = passwordResetTokens.get(token);
      if (!grant || grant.expiresAt <= Date.now())
        return send(res, 400, { error: "Сеанс восстановления истёк. Запросите новый код." });
      if (!passwordValid(password)) return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
      if (password !== confirmation) return send(res, 400, { error: "Пароли не совпадают" });
      const user = db.users?.[grant.userId];
      if (!user || user.disabled) {
        passwordResetTokens.delete(token);
        return send(res, 400, { error: "Учётная запись недоступна" });
      }
      user.passwordHash = await passwordHash(password);
      passwordResetTokens.delete(token);
      passwordResetCodes.delete(user.id);
      for (const [sessionToken, session] of sessions) if (session.userId === user.id) sessions.delete(sessionToken);
      write(db);
      return send(res, 200, { ok: true, message: "Пароль успешно изменён. Теперь можно войти." });
    } catch (e) {
      return send(res, 400, { error: e.message || "Не удалось изменить пароль" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/auth/account-setup/complete") {
    let client = null,
      transactionOpen = false;
    try {
      const input = await body(req),
        token = String(input.token || ""),
        newPassword = String(input.password || ""),
        confirmPassword = String(input.confirmPassword || ""),
        tokenHash = hashAccountSetupToken(token);
      if (!tokenHash) return send(res, 400, { error: "Ссылка недействительна или повреждена." });
      if (!passwordValid(newPassword)) return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
      if (newPassword !== confirmPassword) return send(res, 400, { error: "Пароли не совпадают" });
      client = await pgStore.pool.connect();
      await client.query("BEGIN");
      transactionOpen = true;
      const found = await client.query(
        "SELECT id,user_id,expires_at FROM account_setup_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE",
        [tokenHash]
      );
      if (!found.rowCount) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return send(res, 400, {
          error: "Ссылка уже использована или срок её действия истёк. Попросите Создателя отправить новую."
        });
      }
      const db = read(),
        account = db.users?.[found.rows[0].user_id];
      if (!account || account.disabled) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return send(res, 400, { error: "Учётная запись недоступна" });
      }
      if (account.passwordHash) {
        await client.query("UPDATE account_setup_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [
          account.id
        ]);
        await client.query("COMMIT");
        transactionOpen = false;
        return send(res, 409, { error: "Пароль для этой учётной записи уже создан. Войдите в TourBoard." });
      }
      account.passwordHash = await passwordHash(newPassword);
      write(db);
      await pendingDbWrite;
      await client.query("UPDATE account_setup_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [
        account.id
      ]);
      await client.query("COMMIT");
      transactionOpen = false;
      return send(res, 200, { ok: true, message: "Пароль создан. Теперь можно войти в личный кабинет." });
    } catch (error) {
      if (client && transactionOpen) await client.query("ROLLBACK").catch(() => {});
      console.error("Account setup completion error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось создать пароль" });
    } finally {
      if (client) client.release();
    }
  }
  if (req.method === "POST" && u.pathname === "/api/auth/login") {
    try {
      const input = await body(req),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        user = Object.values(db.users || {}).find((x) => x.username === username);
      if (!user || user.disabled || !(await passwordVerify(String(input.password || ""), user.passwordHash)))
        return send(res, 401, { error: "Неверный логин или пароль" });
      setSession(res, user);
      return send(res, 200, { user: safeUser(user) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/auth/logout") {
    clearSession(req, res);
    return send(res, 200, { ok: true });
  }
  if (req.method === "GET" && u.pathname === "/api/auth/me") {
    const user = currentUser(req);
    return user
      ? send(res, 200, { user: safeUser(user), access: organizationAccessState(db, user) })
      : send(res, 401, { error: "Не авторизован" });
  }
  if (req.method === "GET" && u.pathname === "/api/notifications/unread-count") {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      let count = 0;
      if (user.role === "creator") {
        const result = await pgStore.pool.query(
          "SELECT COUNT(*)::int AS count FROM notification_deliveries WHERE status='unknown'"
        );
        count = Number(result.rows[0]?.count || 0);
      } else if (["admin", "manager"].includes(user.role)) {
        const organizationId = user.role === "admin" ? user.id : user.adminId;
        const result = await pgStore.pool.query(
          "SELECT COUNT(*)::int AS count FROM organization_notifications WHERE organization_id=$1 AND read_at IS NULL AND ($2::text IS NULL OR notification_type NOT LIKE 'crm\\_%' OR COALESCE(payload->>'managerId','')='' OR payload->>'managerId'=$2)",
          [organizationId, user.role === "manager" ? user.id : null]
        );
        count = Number(result.rows[0]?.count || 0);
      } else return send(res, 403, { error: "Уведомления недоступны для этой роли" });
      return send(res, 200, { count });
    } catch (error) {
      console.error("Notification unread count error:", error.message);
      return send(res, 503, { error: "Не удалось получить количество непрочитанных уведомлений" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/organization/notifications") {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Раздел доступен Администратору и Менеджеру" });
    const orgId = user.role === "admin" ? user.id : user.adminId;
    // A manager sees CRM notifications of their own and unassigned deals only.
    try {
      const result = await pgStore.pool.query(
        "SELECT id,notification_type,title,body,payload,created_at,read_at FROM organization_notifications WHERE organization_id=$1 AND ($2::text IS NULL OR notification_type NOT LIKE 'crm\\_%' OR COALESCE(payload->>'managerId','')='' OR payload->>'managerId'=$2) ORDER BY created_at DESC LIMIT 30",
        [orgId, user.role === "manager" ? user.id : null]
      );
      return send(res, 200, result.rows);
    } catch (error) {
      console.error("Organization notifications error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить уведомления организации" });
    }
  }
  const orgNotificationReadMatch = u.pathname.match(/^\/api\/organization\/notifications\/([^/]+)\/read$/);
  if (req.method === "POST" && orgNotificationReadMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Раздел доступен Администратору и Менеджеру" });
    const orgId = user.role === "admin" ? user.id : user.adminId,
      id = decodeURIComponent(orgNotificationReadMatch[1]);
    try {
      const result = await pgStore.pool.query(
        "UPDATE organization_notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND organization_id=$2 RETURNING id",
        [id, orgId]
      );
      if (!result.rowCount) return send(res, 404, { error: "Уведомление не найдено" });
      return send(res, 200, { ok: true });
    } catch (error) {
      console.error("Organization notification read error:", error.message);
      return send(res, 503, { error: "Не удалось отметить уведомление прочитанным" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/creator/vps-monitor") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const cpuBefore = readProcCpuCounters();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const cpuAfter = readProcCpuCounters();
      const cpuPercent = calculateCpuUsage(cpuBefore, cpuAfter, "cpu");
      const cpuCores = Object.keys(cpuAfter)
        .filter((key) => /^cpu\d+$/.test(key))
        .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)))
        .map((key) => ({ core: Number(key.slice(3)) + 1, percent: calculateCpuUsage(cpuBefore, cpuAfter, key) }));
      const memory = readProcMemory(),
        stat = fs.statfsSync("/");
      const diskTotalBytes = Number(stat.blocks) * Number(stat.bsize),
        diskFreeBytes = Number(stat.bavail) * Number(stat.bsize),
        diskUsedBytes = Math.max(0, diskTotalBytes - Number(stat.bfree) * Number(stat.bsize));
      let postgres = "online";
      try {
        await pgStore.pool.query("SELECT 1");
      } catch {
        postgres = "offline";
      }
      return send(res, 200, {
        cpu: { percent: cpuPercent, cores: cpuCores },
        memory,
        disk: {
          totalBytes: diskTotalBytes,
          usedBytes: diskUsedBytes,
          availableBytes: diskFreeBytes,
          percent: diskTotalBytes ? (diskUsedBytes / diskTotalBytes) * 100 : 0
        },
        loadAverage: os.loadavg(),
        uptimeSeconds: os.uptime(),
        nodeProcessRssBytes: process.memoryUsage().rss,
        services: { tourboard: "online", postgres, netdata: "disabled" },
        generatedAt: new Date().toISOString()
      });
    } catch (error) {
      console.error("Creator VPS monitor error:", error.message);
      return send(res, 503, { error: "Не удалось получить показатели VPS. Проверьте доступность системных метрик." });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/database-control") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const sizeResult = await pgStore.pool.query("SELECT pg_database_size(current_database())::bigint AS bytes");
      const bytes = Number(sizeResult.rows[0]?.bytes || 0),
        limitMb = 2048,
        sizeMb = bytes / 1024 / 1024;
      const collections = Object.keys(db.collections || {}).length;
      const organizations = Object.keys(db.organizations || {}).length;
      const users = Object.values(db.users || {}).filter((x) => x.role !== "creator").length;
      const emailSent = (db.analyticsEvents || []).filter((x) => x.type === "email_sent").length;
      return send(res, 200, {
        sizeBytes: bytes,
        sizeMb: Number(sizeMb.toFixed(2)),
        limitMb,
        collections,
        organizations,
        users,
        emailSent,
        generatedAt: new Date().toISOString()
      });
    } catch (error) {
      console.error("Database control query error:", error.message);
      return send(res, 503, { error: "Не удалось получить размер базы PostgreSQL" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/notification-deliveries") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const dateFrom = u.searchParams.get("dateFrom") || "",
        dateTo = u.searchParams.get("dateTo") || "",
        organizationId = u.searchParams.get("organizationId");
      const validDate = (value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value);
      if (!validDate(dateFrom) || !validDate(dateTo)) return send(res, 400, { error: "Укажите корректный период дат" });
      const conditions = [],
        params = [];
      if (dateFrom) {
        params.push(dateFrom);
        conditions.push("COALESCE(sent_at,updated_at,scheduled_for)::date >= $" + params.length + "::date");
      }
      if (dateTo) {
        params.push(dateTo);
        conditions.push("COALESCE(sent_at,updated_at,scheduled_for)::date <= $" + params.length + "::date");
      }
      if (organizationId === "__none__") conditions.push("organization_id IS NULL");
      else if (organizationId) {
        params.push(organizationId);
        conditions.push("organization_id=$" + params.length);
      }
      const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
      const [result, organizationResult] = await Promise.all([
        pgStore.pool.query(
          "SELECT id,organization_id,recipient,notification_type,scheduled_for,sent_at,updated_at,status,attempts,last_error,payload FROM notification_deliveries" +
            where +
            " ORDER BY COALESCE(sent_at,updated_at,scheduled_for) DESC,id DESC LIMIT 100",
          params
        ),
        pgStore.pool.query(
          "SELECT DISTINCT organization_id FROM notification_deliveries ORDER BY organization_id NULLS FIRST"
        )
      ]);
      const organizations = organizationResult.rows.map((row) => {
        if (!row.organization_id) return { id: "__none__", name: "Без организации" };
        const admin = db.users?.[row.organization_id],
          settings = admin ? orgSettingsFor(db, admin) : {};
        return { id: row.organization_id, name: settings.companyName || row.organization_id };
      });
      const items = result.rows.map((row) => {
        const admin = db.users?.[row.organization_id],
          settings = admin ? orgSettingsFor(db, admin) : {};
        return { ...row, organizationName: settings.companyName || row.organization_id || "Без организации" };
      });
      return send(res, 200, { items, organizations });
    } catch (error) {
      console.error("Notification history query error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить историю уведомлений" });
    }
  }
  const deliveryResolveMatch = u.pathname.match(/^\/api\/notification-deliveries\/([^/]+)\/resolve$/);
  if (req.method === "POST" && deliveryResolveMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const id = decodeURIComponent(deliveryResolveMatch[1]),
        input = await body(req);
      if (input.action === "confirm_sent") {
        const result = await pgStore.pool.query(
          "UPDATE notification_deliveries SET status='sent',sent_at=COALESCE(sent_at,NOW()),last_error=NULL,updated_at=NOW() WHERE id=$1 AND status='unknown' RETURNING id,organization_id,notification_type,recipient",
          [id]
        );
        if (!result.rowCount) return send(res, 409, { error: "Уведомление уже обработано или не найдено" });
        const item = result.rows[0];
        await recordSystemEvent(
          item.organization_id,
          "subscription_notification_manually_confirmed",
          "Создатель подтвердил отправку уведомления вручную",
          { deliveryId: id, notificationType: item.notification_type, recipient: item.recipient },
          "notification-manual-confirmed:" + id,
          user.id
        );
        return send(res, 200, { ok: true });
      }
      if (input.action === "retry") {
        const result = await pgStore.pool.query(
          "UPDATE notification_deliveries SET status='pending',last_error='Повтор подтверждён Создателем вручную; возможна повторная доставка',updated_at=NOW() WHERE id=$1 AND status='unknown' RETURNING id,organization_id,notification_type,recipient",
          [id]
        );
        if (!result.rowCount) return send(res, 409, { error: "Уведомление уже обработано или не найдено" });
        const item = result.rows[0];
        await recordSystemEvent(
          item.organization_id,
          "subscription_notification_manual_retry",
          "Создатель вручную разрешил повтор уведомления с неопределённым результатом; возможен дубль",
          { deliveryId: id, notificationType: item.notification_type, recipient: item.recipient },
          "notification-manual-retry:" + id,
          user.id
        );
        return send(res, 200, { ok: true });
      }
      return send(res, 400, { error: "Неизвестное действие" });
    } catch (error) {
      console.error("Resolve notification error:", error.message);
      return send(res, 500, { error: "Не удалось обработать уведомление" });
    }
  }

  const crmPilotMatch = u.pathname.match(/^\/api\/creator\/organizations\/([^/]+)\/crm-pilot-access$/);
  if (req.method === "GET" && crmPilotMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const orgId = decodeURIComponent(crmPilotMatch[1]),
      admin = db.users?.[orgId],
      organization = db.organizations?.[orgId];
    if (!admin || admin.role !== "admin" || !organization) return send(res, 404, { error: "Организация не найдена" });
    return send(res, 200, { organizationId: orgId, crmPilotAccess: organization.crmPilotAccess || null });
  }
  if ((req.method === "POST" || req.method === "DELETE") && crmPilotMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(crmPilotMatch[1]),
        admin = db.users?.[orgId],
        organization = db.organizations?.[orgId];
      if (!admin || admin.role !== "admin" || !organization) return send(res, 404, { error: "Организация не найдена" });
      const now = new Date().toISOString();
      if (req.method === "POST") {
        const input = await body(req),
          reason = String(input.reason || "").trim(),
          expiresAt = String(input.expiresAt || "").trim(),
          expiry = new Date(expiresAt);
        if (!reason || reason.length > 500)
          return send(res, 400, { error: "Укажите основание пилотного доступа (до 500 символов)" });
        if (!expiresAt || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now())
          return send(res, 400, { error: "Укажите корректный срок окончания пилотного доступа в будущем" });
        const grant = { enabled: true, reason, expiresAt: expiry.toISOString(), grantedAt: now, grantedBy: user.id };
        organization.crmPilotAccess = grant;
        await recordSystemEvent(
          orgId,
          "crm_pilot_access_granted",
          "Создатель выдал организации пилотный доступ к CRM",
          { reason, expiresAt: grant.expiresAt, grantedAt: now },
          null,
          user.id
        );
        write(db);
        await pendingDbWrite;
        return send(res, 200, { ok: true, crmPilotAccess: grant });
      }
      const current = organization.crmPilotAccess;
      if (!current || current.enabled !== true) return send(res, 409, { error: "Активный пилотный доступ не найден" });
      const input = await body(req).catch(() => ({}));
      const reason = String(input.reason || "").trim();
      if (reason.length > 500) return send(res, 400, { error: "Основание отзыва не должно превышать 500 символов" });
      const revoked = {
        ...current,
        enabled: false,
        revokedAt: now,
        revokedBy: user.id,
        revocationReason: reason || "Отозвано Создателем"
      };
      organization.crmPilotAccess = revoked;
      await recordSystemEvent(
        orgId,
        "crm_pilot_access_revoked",
        "Создатель отозвал пилотный доступ к CRM",
        { previousExpiresAt: current.expiresAt, reason: revoked.revocationReason, revokedAt: now },
        null,
        user.id
      );
      write(db);
      await pendingDbWrite;
      return send(res, 200, { ok: true, crmPilotAccess: revoked });
    } catch (error) {
      console.error("CRM pilot access management error:", error.message);
      return send(res, 500, { error: "Не удалось изменить пилотный доступ CRM" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/users") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const users = Object.values(db.users || {})
      .filter((x) => x.role === "admin" || x.role === "manager")
      .map((x) => ({
        ...safeUser(x),
        adminName: x.role === "manager" ? db.users?.[x.adminId]?.name || db.users?.[x.adminId]?.username || "" : ""
      }));
    return send(res, 200, users);
  }
  if (req.method === "POST" && u.pathname === "/api/users") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const input = await body(req),
        role = String(input.role || ""),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        name = String(input.name || "")
          .trim()
          .slice(0, 150);
      if (!["admin", "manager"].includes(role))
        return send(res, 400, { error: "Можно создать только Администратора или Менеджера" });
      if (!name) return send(res, 400, { error: "Укажите имя пользователя" });
      if (!validateUsername(username)) return send(res, 400, { error: "Логин: 3–40 символов или корректный Email" });
      if (!passwordValid(input.password))
        return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
      if (Object.values(db.users || {}).some((x) => x.username === username))
        return send(res, 409, { error: "Такой логин уже существует" });
      const id = role + "_" + crypto.randomBytes(12).toString("hex"),
        createdAt = new Date().toISOString();
      if (role === "admin") {
        const companyName = String(input.companyName || "")
            .trim()
            .slice(0, 180),
          tariff = db.tariffs?.[String(input.tariffId || "")];
        if (!companyName) return send(res, 400, { error: "Укажите название организации администратора" });
        if (!tariff || tariff.status !== "active")
          return send(res, 400, { error: "Для нового администратора необходимо выбрать действующий тариф" });
        const timeZone = normalizeTimeZone(input.timeZone || DEFAULT_TIME_ZONE);
        const periodMonths = Number(input.periodMonths);
        if (![1, 3, 6, 12].includes(periodMonths))
          return send(res, 400, { error: "Укажите оплаченный период: 1, 3, 6 или 12 месяцев" });
        let accessExpiresAt, accessStartsAt;
        if (input.accessExpiresAt) {
          accessExpiresAt = localDateEndToISOString(input.accessExpiresAt, timeZone);
          accessStartsAt = subtractCalendarMonths(accessExpiresAt, periodMonths);
        } else {
          accessStartsAt = new Date().toISOString();
          accessExpiresAt = require("./order-provisioning").addCalendarMonths(accessStartsAt, periodMonths);
        }
        const admin = {
          id,
          username,
          passwordHash: await passwordHash(input.password),
          role: "admin",
          managerId: null,
          adminId: null,
          organizationId: id,
          name,
          settings: { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), name },
          createdAt
        };
        db.users = db.users || {};
        db.users[id] = admin;
        db.organizations = db.organizations || {};
        db.organizations[id] = {
          id,
          adminId: id,
          userLimit: null,
          tariffId: tariff.id,
          accessExpiresAt,
          accessStartsAt,
          paidPeriodMonths: periodMonths,
          accessType: "paid",
          settings: { ...defaultOrganization, companyName, timeZone }
        };
        await recordTariffAssignment(id, null, tariff.id, user.id, "Создание организации", accessExpiresAt);
        await recordAccessEvent(id, "paid_access_created", user.id, "Создание организации", {
          tariffId: tariff.id,
          periodMonths,
          startsAt: accessStartsAt,
          expiresAt: accessExpiresAt
        });
        await recordSystemEvent(
          id,
          "organization_created",
          "Создатель создал организацию «" + companyName + "»",
          { organizationName: companyName, adminName: name, tariffId: tariff.id },
          null,
          user.id
        );
        write(db);
        return send(res, 201, { user: safeUser(admin) });
      }
      const adminId = String(input.adminId || "").trim(),
        admin = db.users?.[adminId];
      if (!admin || admin.role !== "admin") return send(res, 400, { error: "Укажите действующий ID администратора" });
      let managerId = "M-" + crypto.randomBytes(4).toString("hex").toUpperCase();
      while (Object.values(db.users || {}).some((x) => x.managerId === managerId))
        managerId = "M-" + crypto.randomBytes(4).toString("hex").toUpperCase();
      const manager = {
        id,
        username,
        passwordHash: await passwordHash(input.password),
        role: "manager",
        managerId,
        adminId: admin.id,
        name,
        settings: { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), name },
        createdAt
      };
      if (
        organizationUserLimit(db, admin.id) !== null &&
        organizationUserCount(db, admin.id) >= organizationUserLimit(db, admin.id)
      )
        return send(res, 409, {
          error: "Достигнут лимит пользователей организации. Обратитесь к Создателю для увеличения лимита."
        });
      db.users = db.users || {};
      db.users[id] = manager;
      write(db);
      return send(res, 201, { user: safeUser(manager) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }

  if (req.method === "GET" && u.pathname === "/api/tariffs") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const result = await pgStore.pool.query(
        "SELECT id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,status,created_at,updated_at FROM tariffs ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,name"
      );
      return send(
        res,
        200,
        result.rows.map((row) => ({
          id: row.id,
          name: row.name,
          publishOnSite: row.publish_on_site,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
          userLimit: row.user_limit,
          availableTemplates: row.available_templates || [],
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true,
          status: row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        }))
      );
    } catch (error) {
      console.error("Tariff list error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить тарифы" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/tariffs") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const input = await body(req),
        name = String(input.name || "").trim(),
        userLimit = Number(input.userLimit),
        analyticsLevel = String(input.analyticsLevel || "basic"),
        periodPrices =
          input.periodPrices && typeof input.periodPrices === "object" ? input.periodPrices : { 1: input.monthlyPrice },
        monthlyPrice = Number(periodPrices["1"]) || 0,
        templates = Array.isArray(input.availableTemplates) ? input.availableTemplates : [];
      const allowed = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium"];
      if (!name || name.length > 100)
        return send(res, 400, { error: "Название тарифа должно содержать от 1 до 100 символов" });
      if (!Number.isInteger(userLimit) || userLimit < 1 || userLimit > 10000)
        return send(res, 400, { error: "Количество пользователей должно быть целым числом от 1 до 10 000" });
      if (
        ![1, 3, 6, 12].every(
          (period) =>
            Number.isFinite(Number(periodPrices[String(period)] ?? 0)) &&
            Number(periodPrices[String(period)] ?? 0) >= 0 &&
            Number(periodPrices[String(period)] ?? 0) <= 100000000
        )
      )
        return send(res, 400, { error: "Укажите корректные цены для периодов 1, 3, 6 и 12 месяцев" });
      if (!["basic", "advanced"].includes(analyticsLevel))
        return send(res, 400, { error: "Выберите доступный уровень аналитики" });
      if (templates.some((value) => !allowed.includes(value)) || new Set(templates).size !== templates.length)
        return send(res, 400, { error: "Список шаблонов содержит недопустимые значения" });
      const id = "tariff_" + crypto.randomBytes(12).toString("hex");
      const result = await pgStore.pool.query(
        "INSERT INTO tariffs(id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9) RETURNING id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,status,created_at,updated_at",
        [
          id,
          name,
          input.publishOnSite === true,
          monthlyPrice,
          JSON.stringify(periodPrices),
          userLimit,
          JSON.stringify(templates),
          analyticsLevel,
          input.crmEnabled === true
        ]
      );
      const row = result.rows[0],
        record = {
          id: row.id,
          name: row.name,
          publishOnSite: row.publish_on_site,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || periodPrices,
          userLimit: row.user_limit,
          availableTemplates: row.available_templates || [],
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true,
          status: row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        };
      db.tariffs = db.tariffs || {};
      db.tariffs[row.id] = record;
      await recordSystemEvent(
        null,
        "tariff_created",
        "Создатель создал тариф «" + row.name + "»",
        {
          tariffId: row.id,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
          userLimit: row.user_limit,
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true
        },
        null,
        user.id
      );
      return send(res, 201, record);
    } catch (error) {
      console.error("Tariff create error:", error.message);
      return send(res, 503, { error: "Не удалось создать тариф" });
    }
  }
  const tariffMatch = u.pathname.match(/^\/api\/tariffs\/([^/]+)$/);
  if (req.method === "PATCH" && tariffMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const id = decodeURIComponent(tariffMatch[1]),
        input = await body(req),
        name = String(input.name || "").trim(),
        userLimit = Number(input.userLimit),
        analyticsLevel = String(input.analyticsLevel || "basic"),
        periodPrices =
          input.periodPrices && typeof input.periodPrices === "object" ? input.periodPrices : { 1: input.monthlyPrice },
        monthlyPrice = Number(periodPrices["1"]) || 0,
        templates = Array.isArray(input.availableTemplates) ? input.availableTemplates : [],
        allowed = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium"];
      if (!name || name.length > 100)
        return send(res, 400, { error: "Название тарифа должно содержать от 1 до 100 символов" });
      if (!Number.isInteger(userLimit) || userLimit < 1 || userLimit > 10000)
        return send(res, 400, { error: "Количество пользователей должно быть целым числом от 1 до 10 000" });
      if (
        ![1, 3, 6, 12].every(
          (period) =>
            Number.isFinite(Number(periodPrices[String(period)] ?? 0)) &&
            Number(periodPrices[String(period)] ?? 0) >= 0 &&
            Number(periodPrices[String(period)] ?? 0) <= 100000000
        )
      )
        return send(res, 400, { error: "Укажите корректные цены для периодов 1, 3, 6 и 12 месяцев" });
      if (!["basic", "advanced"].includes(analyticsLevel))
        return send(res, 400, { error: "Выберите доступный уровень аналитики" });
      if (templates.some((value) => !allowed.includes(value)) || new Set(templates).size !== templates.length)
        return send(res, 400, { error: "Список шаблонов содержит недопустимые значения" });
      const previousTariff = await pgStore.pool.query("SELECT period_prices FROM tariffs WHERE id=$1", [id]),
        previousPrices = previousTariff.rows[0]?.period_prices || {};
      const result = await pgStore.pool.query(
        "UPDATE tariffs SET name=$2,publish_on_site=$3,monthly_price=$4,period_prices=$5::jsonb,user_limit=$6,available_templates=$7::jsonb,analytics_level=$8,crm_enabled=$9,updated_at=NOW() WHERE id=$1 RETURNING id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,status,created_at,updated_at",
        [
          id,
          name,
          input.publishOnSite === true,
          monthlyPrice,
          JSON.stringify(periodPrices),
          userLimit,
          JSON.stringify(templates),
          analyticsLevel,
          input.crmEnabled === true
        ]
      );
      if (!result.rowCount) return send(res, 404, { error: "Тариф не найден" });
      const activeRenewals = await pgStore.pool.query(
        "SELECT organization_id,period_months FROM organization_auto_renewals WHERE tariff_id=$1 AND enabled=TRUE AND status='active'",
        [id]
      );
      for (const renewal of activeRenewals.rows) {
        const period = Number(renewal.period_months),
          oldPrice = Number(previousPrices[String(period)] ?? 0),
          newPrice = Number(row.period_prices?.[String(period)] ?? 0),
          notice = priceChangeNotice(row.name, period, oldPrice, newPrice);
        if (!notice) continue;
        await pgStore.pool.query(
          "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload,notification_key) VALUES($1,$2,'auto_renewal_price_changed',$3,$4,$5::jsonb,$6) ON CONFLICT(notification_key) DO NOTHING",
          [
            crypto.randomBytes(12).toString("hex"),
            renewal.organization_id,
            notice.title,
            notice.body,
            JSON.stringify({ ...notice.payload, tariffId: id, notifiedAt: new Date().toISOString() }),
            "auto-renew-price:" + renewal.organization_id + ":" + id + ":" + period + ":" + newPrice
          ]
        );
      }
      const row = result.rows[0],
        record = {
          id: row.id,
          name: row.name,
          publishOnSite: row.publish_on_site,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
          userLimit: row.user_limit,
          availableTemplates: row.available_templates || [],
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true,
          status: row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        };
      db.tariffs = db.tariffs || {};
      db.tariffs[row.id] = record;
      await recordSystemEvent(
        null,
        "tariff_updated",
        "Создатель изменил условия тарифа «" + row.name + "»",
        {
          tariffId: row.id,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
          userLimit: row.user_limit,
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true
        },
        null,
        user.id
      );
      return send(res, 200, record);
    } catch (error) {
      console.error("Tariff update error:", error.message);
      return send(res, 503, { error: "Не удалось сохранить тариф" });
    }
  }
  const tariffStatusMatch = u.pathname.match(/^\/api\/tariffs\/([^/]+)\/(archive|restore)$/);
  if (req.method === "POST" && tariffStatusMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const id = decodeURIComponent(tariffStatusMatch[1]),
      status = tariffStatusMatch[2] === "archive" ? "archived" : "active";
    try {
      const result = await pgStore.pool.query(
        "UPDATE tariffs SET status=$2,updated_at=NOW() WHERE id=$1 RETURNING id,status",
        [id, status]
      );
      if (!result.rowCount) return send(res, 404, { error: "Тариф не найден" });
      if (db.tariffs?.[id]) db.tariffs[id].status = status;
      await recordSystemEvent(
        null,
        status === "archived" ? "tariff_archived" : "tariff_restored",
        status === "archived" ? "Создатель архивировал тариф" : "Создатель восстановил тариф",
        { tariffId: id, tariffName: db.tariffs?.[id]?.name || id, status },
        null,
        user.id
      );
      return send(res, 200, { ok: true, id: result.rows[0].id, status: result.rows[0].status });
    } catch (error) {
      console.error("Tariff status error:", error.message);
      return send(res, 503, { error: "Не удалось изменить статус тарифа" });
    }
  }

  if (req.method === "GET" && u.pathname === "/api/organizations") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const admins = Object.values(db.users || {}).filter((x) => x.role === "admin");
    const pendingChanges = await pgStore.pool.query(
      "SELECT organization_id,new_tariff_id,effective_at FROM organization_tariff_changes"
    );
    const pendingByOrg = new Map(pendingChanges.rows.map((item) => [item.organization_id, item]));
    const organizations = admins.map((admin) => {
      const settings = orgSettingsFor(db, admin),
        org = db.organizations?.[admin.id] || {},
        tariff = organizationTariff(db, admin.id),
        userCount = organizationUserCount(db, admin.id),
        userLimit = organizationUserLimit(db, admin.id),
        access = organizationAccessState(db, admin);
      return {
        id: orgIdFor(admin),
        paidPeriodMonths: Number(org.paidPeriodMonths) || null,
        accessStartsAt: org.accessStartsAt || null,
        name: settings.companyName || "Организация без названия",
        adminName: admin.name || admin.username,
        adminUsername: admin.username,
        userCount,
        userLimit,
        unlimited: userLimit === null,
        overLimit: userLimit !== null && userCount > userLimit,
        tariffId: org.tariffId || null,
        tariffName: tariff?.name || "Не назначен",
        tariffStatus: tariff?.status || null,
        pendingTariffChange: pendingByOrg.has(admin.id)
          ? {
              tariffId: pendingByOrg.get(admin.id).new_tariff_id,
              tariffName:
                db.tariffs?.[pendingByOrg.get(admin.id).new_tariff_id]?.name ||
                pendingByOrg.get(admin.id).new_tariff_id,
              effectiveAt: pendingByOrg.get(admin.id).effective_at
            }
          : null,
        accessExpiresAt: org.accessExpiresAt || null,
        accessType: access.accessType || "paid",
        crmPilotAccess: org.crmPilotAccess || null,
        trialStartedAt: org.trialStartedAt || null,
        trialExtendedDays: Number(org.trialExtendedDays) || 0,
        trialExtensionDaysRemaining: org.trialRegistryId ? Math.max(0, 7 - (Number(org.trialExtendedDays) || 0)) : 0,
        freeAccessReason: org.freeAccessReason || "",
        freeAccessTerminatedAt: org.freeAccessTerminatedAt || null,
        paidAccessTerminationMode: org.paidAccessTerminationMode || null,
        paidAccessTerminationReason: org.paidAccessTerminationReason || "",
        timeZone: settings.timeZone || DEFAULT_TIME_ZONE,
        accessStatus: access.status,
        graceEndsAt: access.graceEndsAt,
        accessExpired: access.restricted,
        phone: settings.phone || "",
        email: settings.email || "",
        website: settings.website || "",
        telegram: settings.telegram || "",
        whatsapp: settings.whatsapp || "",
        max: settings.max || "",
        vk: settings.vk || ""
      };
    });
    return send(res, 200, organizations);
  }
  const orgArchiveMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/archive$/);
  if (req.method === "GET" && orgArchiveMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      await pendingDbWrite;
      const orgId = decodeURIComponent(orgArchiveMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const org = db.organizations?.[orgId] || {},
        settings = orgSettingsFor(db, admin);
      const userEntries = Object.entries(db.users || {}).filter(
        ([id, item]) => id === orgId || (item.role === "manager" && item.adminId === orgId)
      );
      const userIds = new Set(userEntries.map(([id]) => id));
      const clientEntries = Object.entries(db.clients || {}).filter(
        ([id, item]) => item.organizationId === orgId || item.adminId === orgId
      );
      const clientIds = new Set(clientEntries.map(([id]) => id));
      const collectionEntries = Object.entries(db.collections || {}).filter(
        ([id, item]) =>
          collectionOrganizationId(db, item) === orgId || userIds.has(item.ownerId) || clientIds.has(item.clientId)
      );
      const collectionIds = new Set(collectionEntries.map(([id]) => id));
      const shareEntries = Object.entries(db.analyticsShares || {}).filter(
        ([id, item]) => item.organizationId === orgId || collectionIds.has(item.collectionId)
      );
      const shareIds = new Set(shareEntries.map(([id]) => id));
      const analyticsEvents = (db.analyticsEvents || []).filter(
        (item) => item.organizationId === orgId || collectionIds.has(item.collectionId) || shareIds.has(item.shareId)
      );
      const [tariffHistory, accessHistory, notifications, deliveries, systemEvents] = await Promise.all([
        pgStore.pool.query(
          "SELECT id,previous_tariff_id,new_tariff_id,action,reason,actor_user_id,effective_at,payload FROM organization_tariff_history WHERE organization_id=$1 ORDER BY effective_at,id",
          [orgId]
        ),
        pgStore.pool.query(
          "SELECT id,event_type,access_type,reason,actor_user_id,occurred_at,payload FROM organization_access_history WHERE organization_id=$1 ORDER BY occurred_at,id",
          [orgId]
        ),
        pgStore.pool.query(
          "SELECT id,notification_type,title,body,payload,created_at,read_at FROM organization_notifications WHERE organization_id=$1 ORDER BY created_at,id",
          [orgId]
        ),
        pgStore.pool.query(
          "SELECT id,recipient,notification_type,scheduled_for,sent_at,status,attempts,last_error,payload FROM notification_deliveries WHERE organization_id=$1 ORDER BY scheduled_for,id",
          [orgId]
        ),
        pgStore.pool.query(
          "SELECT id,event_type,description,actor_user_id,occurred_at,payload FROM system_events WHERE organization_id=$1 ORDER BY occurred_at,id",
          [orgId]
        )
      ]);
      const safeUsers = userEntries.map(([id, item]) => {
        const { passwordHash, ...safe } = item;
        return { ...safe, id };
      });
      const tariffIds = new Set(
        [org.tariffId, ...tariffHistory.rows.flatMap((row) => [row.previous_tariff_id, row.new_tariff_id])].filter(
          Boolean
        )
      );
      const archive = {
        format: "TourBoard organization archive",
        version: 1,
        exportedAt: new Date().toISOString(),
        organization: { id: orgId, ...org, settings },
        users: safeUsers,
        clients: clientEntries.map(([id, item]) => ({ ...item, id })),
        collections: collectionEntries.map(([id, item]) => ({ ...item, id })),
        analytics: { shares: shareEntries.map(([id, item]) => ({ ...item, id })), events: analyticsEvents },
        tariffs: [...tariffIds].map((id) => db.tariffs?.[id]).filter(Boolean),
        tariffHistory: tariffHistory.rows,
        accessHistory: accessHistory.rows,
        notifications: notifications.rows,
        notificationDeliveries: deliveries.rows,
        systemEvents: systemEvents.rows
      };
      const json = JSON.stringify(archive, null, 2);
      const zip = createZip([{ name: "organization.json", content: json }], { maxBytes: 512 * 1024 * 1024 });
      const fileName = "tourboard-organization-" + orgId + ".zip";
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="' + fileName + '"',
        "Content-Length": zip.length,
        "Cache-Control": "no-store"
      });
      return res.end(zip);
    } catch (error) {
      console.error("Organization archive error:", error.message);
      return send(res, error.message.includes("size limit") ? 413 : 503, {
        error: error.message.includes("size limit")
          ? "Архив превышает допустимый размер 512 МБ"
          : "Не удалось сформировать архив организации"
      });
    }
  }
  const orgDeleteMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)$/);
  if (req.method === "DELETE" && orgDeleteMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      await pendingDbWrite;
      const orgId = decodeURIComponent(orgDeleteMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const input = await body(req),
        organizationName = orgSettingsFor(db, admin).companyName || "Организация без названия";
      if (input.confirmed !== true) return send(res, 400, { error: "Подтвердите необратимое удаление организации" });
      if (String(input.organizationName || "").trim() !== organizationName)
        return send(res, 400, { error: "Название организации введено неверно" });
      const userIds = Object.entries(db.users || {})
        .filter(([id, item]) => id === orgId || (item.role === "manager" && item.adminId === orgId))
        .map(([id]) => id);
      const userIdSet = new Set(userIds);
      const clientIds = Object.entries(db.clients || {})
        .filter(([id, item]) => item.organizationId === orgId || item.adminId === orgId)
        .map(([id]) => id);
      const clientIdSet = new Set(clientIds);
      const collectionIds = Object.entries(db.collections || {})
        .filter(
          ([id, item]) =>
            collectionOrganizationId(db, item) === orgId ||
            userIdSet.has(item.ownerId) ||
            clientIdSet.has(item.clientId)
        )
        .map(([id]) => id);
      const collectionIdSet = new Set(collectionIds);
      const shareIds = Object.entries(db.analyticsShares || {})
        .filter(([id, item]) => item.organizationId === orgId || collectionIdSet.has(item.collectionId))
        .map(([id]) => id);
      const nextDb = JSON.parse(JSON.stringify(db));
      nextDb.users = nextDb.users || {};
      nextDb.organizations = nextDb.organizations || {};
      nextDb.clients = nextDb.clients || {};
      nextDb.collections = nextDb.collections || {};
      nextDb.analyticsShares = nextDb.analyticsShares || {};
      for (const id of userIds) delete nextDb.users[id];
      delete nextDb.organizations[orgId];
      for (const id of clientIds) delete nextDb.clients[id];
      for (const id of collectionIds) delete nextDb.collections[id];
      for (const id of shareIds) delete nextDb.analyticsShares[id];
      nextDb.analyticsEvents = (nextDb.analyticsEvents || []).filter(
        (item) =>
          item.organizationId !== orgId && !collectionIdSet.has(item.collectionId) && !shareIds.includes(item.shareId)
      );
      const deletedAt = new Date().toISOString();
      const audit = {
        eventId: crypto.randomBytes(12).toString("hex"),
        organizationId: orgId,
        organizationName,
        adminUsername: admin.username || "",
        actorUserId: user.id,
        deletedAt,
        counts: {
          users: userIds.length,
          clients: clientIds.length,
          collections: collectionIds.length,
          analyticsShares: shareIds.length
        }
      };
      write(nextDb, { organizationDeletion: audit });
      if (!(await waitForDatabaseWrite(res))) return;
      for (const [token, session] of sessions) if (userIdSet.has(session.userId)) sessions.delete(token);
      await creatorNotifications?.enqueue("organization_deleted", {
        organizationId: orgId,
        organizationName,
        details: { deletedAt, counts: audit.counts },
        eventKey: "organization-deleted:" + orgId + ":" + deletedAt
      });
      return send(res, 200, { ok: true, organizationId: orgId, organizationName, deletedAt, counts: audit.counts });
    } catch (error) {
      console.error("Organization deletion error:", error.message);
      return send(res, 503, {
        error: "Не удалось удалить организацию. Данные не должны считаться удалёнными до успешного ответа сервера."
      });
    }
  }

  const orgTrialExtendMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/trial\/extend$/);
  if (req.method === "POST" && orgTrialExtendMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const orgId = decodeURIComponent(orgTrialExtendMatch[1]),
      admin = db.users?.[orgId];
    if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
    const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin)),
      previousExpiry = org.accessExpiresAt,
      previousExtendedDays = Number(org.trialExtendedDays) || 0;
    let client = null;
    try {
      if (org.accessType !== "trial" || !org.trialStartedAt || !org.accessExpiresAt)
        throw new Error("У организации нет активного пробного периода");
      const input = await body(req),
        requestedDays = Number(input.days);
      client = await pgStore.pool.connect();
      await client.query("BEGIN");
      const registry = await client.query(
        "SELECT id,first_trial_at,max_trial_days,payload FROM trial_registry WHERE organization_id=$1 FOR UPDATE",
        [orgId]
      );
      if (!registry.rowCount) throw new Error("Запись о праве на пробный период не найдена");
      const row = registry.rows[0],
        stored = row.payload || {},
        extendedDays = Number(stored.extendedDays ?? org.trialExtendedDays ?? 0);
      const extension = extendTrialPeriod({
        startedAt: row.first_trial_at,
        expiresAt: stored.expiresAt || org.accessExpiresAt,
        extendedDays,
        requestedDays,
        maxDays: Number(row.max_trial_days) || 14,
        now: Date.now(),
        timeZone: orgSettingsFor(db, admin).timeZone
      });
      org.accessExpiresAt = extension.expiresAt;
      org.trialExtendedDays = extension.extendedDays;
      await recordAccessEvent(
        orgId,
        "trial_access_extended",
        user.id,
        "Создатель продлил пробный период",
        {
          previousExpiresAt: previousExpiry,
          expiresAt: extension.expiresAt,
          addedDays: extension.addedDays,
          totalExtendedDays: extension.extendedDays,
          maxTrialDays: Number(row.max_trial_days) || 14
        },
        null,
        "trial"
      );
      await client.query("UPDATE trial_registry SET payload=$2::jsonb WHERE id=$1", [
        row.id,
        JSON.stringify({
          ...stored,
          extendedDays: extension.extendedDays,
          lastExtendedAt: new Date().toISOString(),
          expiresAt: extension.expiresAt
        })
      ]);
      write(db);
      await pendingDbWrite;
      await client.query("COMMIT");
      return send(res, 200, {
        ok: true,
        expiresAt: extension.expiresAt,
        addedDays: extension.addedDays,
        extendedDays: extension.extendedDays,
        remainingDays: extension.remainingDays
      });
    } catch (error) {
      org.accessExpiresAt = previousExpiry;
      org.trialExtendedDays = previousExtendedDays;
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("Trial extension error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось продлить пробный период" });
    } finally {
      client?.release();
    }
  }

  const orgTariffChangeMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/tariff-change$/);
  if (req.method === "POST" && orgTariffChangeMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgTariffChangeMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const input = await body(req),
        targetId = String(input.tariffId || ""),
        target = db.tariffs?.[targetId],
        org = ensureOrganization(db, orgId, orgSettingsFor(db, admin)),
        currentId = org.tariffId || null,
        current = db.tariffs?.[currentId];
      if (!target || target.status !== "active" || target.publishOnSite !== true)
        return send(res, 400, { error: "Выберите опубликованный действующий тариф" });
      if (!current || currentId === targetId) return send(res, 400, { error: "Выберите тариф, отличный от текущего" });
      const expiresAt = org.accessExpiresAt ? new Date(org.accessExpiresAt) : null;
      if (org.accessType === "trial" || org.accessType === "free") {
        org.tariffId = targetId;
        await pgStore.pool.query("DELETE FROM organization_tariff_changes WHERE organization_id=$1", [orgId]);
        await recordTariffAssignment(
          orgId,
          currentId,
          targetId,
          user.id,
          "Смена тарифа без доплаты в бесплатный период",
          org.accessExpiresAt || null
        );
        write(db);
        return send(res, 200, {
          ok: true,
          mode: "immediate_free",
          tariffId: targetId,
          tariffName: target.name,
          accessExpiresAt: org.accessExpiresAt || null
        });
      }
      if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())
        return send(res, 400, { error: "Для смены оплаченного тарифа требуется действующий срок доступа" });
      // A lower user limit defines a downgrade. It must not depend on order history:
      // the existing access expiration date is sufficient to schedule it.
      if (Number(target.userLimit) < Number(current.userLimit)) {
        await pgStore.pool.query(
          "INSERT INTO organization_tariff_changes(organization_id,previous_tariff_id,new_tariff_id,effective_at,actor_user_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organization_id) DO UPDATE SET previous_tariff_id=EXCLUDED.previous_tariff_id,new_tariff_id=EXCLUDED.new_tariff_id,effective_at=EXCLUDED.effective_at,actor_user_id=EXCLUDED.actor_user_id,created_at=NOW()",
          [orgId, currentId, targetId, expiresAt.toISOString(), user.id]
        );
        await pgStore.pool.query(
          "INSERT INTO organization_tariff_history(id,organization_id,previous_tariff_id,new_tariff_id,action,reason,actor_user_id,effective_at,payload) VALUES($1,$2,$3,$4,'downgrade_scheduled','Запланировано понижение тарифа',$5,NOW(),$6::jsonb)",
          [
            crypto.randomBytes(12).toString("hex"),
            orgId,
            currentId,
            targetId,
            user.id,
            JSON.stringify({ effectiveAt: expiresAt.toISOString() })
          ]
        );
        await recordSystemEvent(
          orgId,
          "tariff_downgrade_scheduled",
          "Запланировано понижение тарифа до «" + target.name + "»",
          { previousTariffId: currentId, newTariffId: targetId, effectiveAt: expiresAt.toISOString() },
          "tariff-downgrade:" + orgId + ":" + targetId + ":" + expiresAt.toISOString(),
          user.id
        );
        return send(res, 200, {
          ok: true,
          mode: "downgrade_scheduled",
          tariffId: targetId,
          tariffName: target.name,
          effectiveAt: expiresAt.toISOString()
        });
      }
      const paid = await pgStore.pool.query(
        "SELECT period_months,access_starts_at,access_expires_at FROM orders WHERE organization_id=$1 AND status='paid' AND access_starts_at IS NOT NULL AND access_expires_at IS NOT NULL ORDER BY paid_at DESC LIMIT 1",
        [orgId]
      );
      let period, startsAt, paidExpiresAt;
      if (paid.rowCount) {
        period = Number(paid.rows[0].period_months);
        startsAt = paid.rows[0].access_starts_at;
        paidExpiresAt = paid.rows[0].access_expires_at;
      } else {
        period = Number(org.paidPeriodMonths || input.periodMonths);
        if (![1, 3, 6, 12].includes(period))
          return send(res, 400, {
            error:
              "Для этой организации не сохранён оплаченный период. Укажите, на сколько месяцев был предоставлен оплаченный доступ."
          });
        paidExpiresAt = org.accessExpiresAt;
        startsAt = org.accessStartsAt || subtractCalendarMonths(paidExpiresAt, period);
        org.paidPeriodMonths = period;
        org.accessStartsAt = startsAt;
      }
      const { calculateUpgrade } = require("./tariff-change"),
        oldPrice = Number(current.periodPrices?.[String(period)] || 0),
        newPrice = Number(target.periodPrices?.[String(period)] || 0);
      if (newPrice > oldPrice) {
        const calc = calculateUpgrade({
          oldTariff: current,
          newTariff: target,
          periodMonths: period,
          startsAt,
          expiresAt: paidExpiresAt
        });
        const email = String(orgSettingsFor(db, admin).email || admin.username || "")
          .trim()
          .toLowerCase();
        if (!isValidEmail(email))
          return send(res, 400, { error: "У организации должен быть указан корректный Email для заказа доплаты" });
        const orderId = "order_" + crypto.randomBytes(12).toString("hex"),
          key = "tariff-upgrade:" + orgId + ":" + currentId + ":" + targetId + ":" + Math.floor(Date.now() / 60000);
        const snapshot = {
          schemaVersion: 2,
          tariffId: targetId,
          tariffName: target.name,
          periodMonths: period,
          amount: calc.amount,
          paymentType: "one_time",
          orderPurpose: "tariff_upgrade",
          organizationId: orgId,
          previousTariffId: currentId,
          proration: calc,
          userLimit: target.userLimit,
          availableTemplates: target.availableTemplates || [],
          analyticsLevel: target.analyticsLevel,
          snapshotAt: new Date().toISOString()
        };
        const inserted = await pgStore.pool.query(
          "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id,access_starts_at,access_expires_at) VALUES($1,$2,$3,$4,$5,'one_time',$6,'pending',$7::jsonb,$8,$9,$10) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id",
          [orderId, key, email, targetId, period, calc.amount, JSON.stringify(snapshot), orgId, startsAt, paidExpiresAt]
        );
        if (!inserted.rowCount) return send(res, 409, { error: "Заказ доплаты для этой смены уже существует" });
        await pgStore.pool.query(
          "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment) VALUES($1,$2,NULL,'pending','tariff_upgrade','Создан заказ доплаты за переход на более дорогой тариф')",
          [crypto.randomBytes(12).toString("hex"), orderId]
        );
        await recordSystemEvent(
          orgId,
          "tariff_upgrade_order_created",
          "Создан заказ доплаты для перехода на тариф «" + target.name + "»",
          {
            orderId,
            previousTariffId: currentId,
            newTariffId: targetId,
            amount: calc.amount,
            periodMonths: period,
            expiresAt: org.accessExpiresAt
          },
          "tariff-upgrade-order:" + orderId,
          user.id
        );
        write(db);
        return send(res, 201, {
          ok: true,
          mode: "upgrade_payment_required",
          orderId,
          amount: calc.amount,
          tariffName: target.name,
          accessExpiresAt: org.accessExpiresAt,
          calculation: calc,
          periodMonths: period
        });
      }
    } catch (error) {
      console.error("Organization tariff change error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось сменить тариф" });
    }
  }
  const orgTariffChangeCancelMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/tariff-change\/cancel$/);
  if (req.method === "POST" && orgTariffChangeCancelMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgTariffChangeCancelMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const result = await pgStore.pool.query(
        "DELETE FROM organization_tariff_changes WHERE organization_id=$1 RETURNING previous_tariff_id,new_tariff_id,effective_at",
        [orgId]
      );
      if (!result.rowCount) return send(res, 404, { error: "Запланированное понижение не найдено" });
      const item = result.rows[0];
      await pgStore.pool.query(
        "INSERT INTO organization_tariff_history(id,organization_id,previous_tariff_id,new_tariff_id,action,reason,actor_user_id,effective_at,payload) VALUES($1,$2,$3,$4,'downgrade_cancelled','Создатель отменил запланированное понижение тарифа',$5,NOW(),$6::jsonb)",
        [
          crypto.randomBytes(12).toString("hex"),
          orgId,
          item.previous_tariff_id,
          item.new_tariff_id,
          user.id,
          JSON.stringify({ effectiveAt: item.effective_at })
        ]
      );
      await recordSystemEvent(
        orgId,
        "tariff_downgrade_cancelled",
        "Создатель отменил запланированное понижение тарифа",
        { previousTariffId: item.previous_tariff_id, newTariffId: item.new_tariff_id, effectiveAt: item.effective_at },
        "tariff-downgrade-cancelled:" + orgId + ":" + new Date(item.effective_at).toISOString(),
        user.id
      );
      return send(res, 200, { ok: true });
    } catch (error) {
      console.error("Tariff downgrade cancellation error:", error.message);
      return send(res, 503, { error: "Не удалось отменить запланированное понижение" });
    }
  }
  const orgTariffHistoryMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/tariff-history$/);
  if (req.method === "GET" && orgTariffHistoryMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgTariffHistoryMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const result = await pgStore.pool.query(
        "SELECT id,previous_tariff_id,new_tariff_id,action,reason,actor_user_id,effective_at,payload FROM organization_tariff_history WHERE organization_id=$1 ORDER BY effective_at DESC,id DESC",
        [orgId]
      );
      return send(
        res,
        200,
        result.rows.map((row) => ({
          id: row.id,
          previousTariffId: row.previous_tariff_id,
          previousTariffName: db.tariffs?.[row.previous_tariff_id]?.name || null,
          newTariffId: row.new_tariff_id,
          newTariffName: db.tariffs?.[row.new_tariff_id]?.name || null,
          action: row.action,
          reason: row.reason || "",
          actorUserId: row.actor_user_id,
          actorName:
            db.users?.[row.actor_user_id]?.name || db.users?.[row.actor_user_id]?.username || "Системное действие",
          effectiveAt: row.effective_at,
          payload: row.payload || {}
        }))
      );
    } catch (error) {
      console.error("Organization tariff history error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить историю тарифов" });
    }
  }
  const orgAccessHistoryMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/access-history$/);
  if (req.method === "GET" && orgAccessHistoryMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgAccessHistoryMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const result = await pgStore.pool.query(
        "SELECT id,event_type,access_type,reason,actor_user_id,occurred_at,payload FROM organization_access_history WHERE organization_id=$1 ORDER BY occurred_at DESC,id DESC LIMIT 100",
        [orgId]
      );
      return send(
        res,
        200,
        result.rows.map((row) => ({
          id: row.id,
          eventType: row.event_type,
          accessType: row.access_type,
          reason: row.reason || "",
          actorUserId: row.actor_user_id,
          actorName:
            db.users?.[row.actor_user_id]?.name || db.users?.[row.actor_user_id]?.username || "Системное действие",
          occurredAt: row.occurred_at,
          payload: row.payload || {}
        }))
      );
    } catch (error) {
      console.error("Organization access history error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить историю доступа" });
    }
  }
  const orgFreeAccessMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/free-access$/);
  if (req.method === "POST" && orgFreeAccessMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgFreeAccessMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const input = await body(req),
        tariffId = String(input.tariffId || ""),
        tariff = db.tariffs?.[tariffId],
        reason = String(input.reason || "")
          .trim()
          .slice(0, 1000),
        localExpiry = String(input.expiresAt || "").trim();
      if (!tariff || tariff.status !== "active") return send(res, 400, { error: "Выберите действующий тариф" });
      if (!reason) return send(res, 400, { error: "Укажите причину предоставления бесплатного доступа" });
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localExpiry))
        return send(res, 400, { error: "Укажите дату и время окончания бесплатного доступа" });
      const [date, time] = localExpiry.split("T"),
        [hour, minute] = time.split(":").map(Number),
        timeZone = orgSettingsFor(db, admin).timeZone || DEFAULT_TIME_ZONE;
      const expiresAt = localDateTimeToISOString(date, hour, minute, 0, 0, timeZone);
      if (new Date(expiresAt).getTime() <= Date.now())
        return send(res, 400, { error: "Дата окончания бесплатного доступа должна быть в будущем" });
      const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin)),
        oldId = org.tariffId || null,
        previousExpiresAt = org.accessExpiresAt || null;
      org.tariffId = tariffId;
      org.accessExpiresAt = expiresAt;
      org.accessType = "free";
      org.freeAccessReason = reason;
      org.freeAccessGrantedAt = new Date().toISOString();
      org.freeAccessGrantedBy = user.id;
      org.freeAccessTerminatedAt = null;
      delete org.freeAccessTerminationReason;
      await recordTariffAssignment(orgId, oldId, tariffId, user.id, reason, expiresAt);
      await recordAccessEvent(
        orgId,
        "free_access_granted",
        user.id,
        reason,
        { tariffId, expiresAt, previousExpiresAt, accessType: "free" },
        null,
        "free"
      );
      write(db);
      return send(res, 200, {
        ok: true,
        tariffId,
        tariffName: tariff.name,
        accessExpiresAt: expiresAt,
        accessType: "free"
      });
    } catch (error) {
      console.error("Free access assignment error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось предоставить бесплатный доступ" });
    }
  }
  const orgFreeTerminationMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/free-access\/terminate$/);
  if (req.method === "POST" && orgFreeTerminationMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgFreeTerminationMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin)),
        input = await body(req),
        reason = String(input.reason || "")
          .trim()
          .slice(0, 1000);
      if (
        org.accessType !== "free" ||
        org.freeAccessTerminatedAt ||
        !org.accessExpiresAt ||
        new Date(org.accessExpiresAt).getTime() <= Date.now()
      )
        return send(res, 409, { error: "У организации нет активного бесплатного доступа" });
      if (!reason) return send(res, 400, { error: "Укажите причину досрочного прекращения" });
      if (input.confirmed !== true)
        return send(res, 400, { error: "Подтвердите досрочное прекращение бесплатного доступа" });
      const now = new Date().toISOString();
      org.accessExpiresAt = now;
      org.freeAccessTerminatedAt = now;
      org.freeAccessTerminationReason = reason;
      await recordAccessEvent(
        orgId,
        "free_access_terminated",
        user.id,
        reason,
        { tariffId: org.tariffId, expiresAt: now, gracePeriodDays: 3 },
        null,
        "free"
      );
      const notificationId = crypto.randomBytes(12).toString("hex");
      await pgStore.pool.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
        [
          notificationId,
          orgId,
          "free_access_terminated",
          "Бесплатный доступ досрочно прекращён",
          "Создатель TourBoard досрочно прекратил бесплатный доступ вашей организации. Начался трёхдневный льготный период. Причина: " +
            reason,
          JSON.stringify({ reason, expiresAt: now, gracePeriodDays: 3 })
        ]
      );
      write(db);
      await pendingDbWrite;
      if (subscriptionNotifications) {
        const settings = orgSettingsFor(db, admin);
        await subscriptionNotifications.enqueue(orgId, org, settings, "terminated", now, now);
        await subscriptionNotifications.deliverPending();
      }
      await creatorNotifications?.enqueue("paid_access_terminated", {
        organizationId: orgId,
        organizationName: orgSettingsFor(db, admin).companyName || "Организация",
        details: { reason, mode: "grace" },
        eventKey: "access-terminated:" + orgId + ":" + now
      });
      return send(res, 200, {
        ok: true,
        accessExpiresAt: now,
        graceEndsAt: new Date(Date.parse(now) + 3 * 24 * 60 * 60 * 1000).toISOString(),
        notificationCreated: true
      });
    } catch (error) {
      console.error("Free access termination error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось прекратить бесплатный доступ" });
    }
  }

  const paidTerminationRoute = u.pathname.match(/^\/api\/organizations\/([^/]+)\/access\/terminate$/);
  if (req.method === "POST" && paidTerminationRoute) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(paidTerminationRoute[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin)),
        input = await body(req),
        reason = String(input.reason || "")
          .trim()
          .slice(0, 1000),
        mode = String(input.mode || "grace");
      if (org.accessType === "free" || org.accessType === "trial")
        return send(res, 409, { error: "Это действие доступно только для оплаченного доступа" });
      if (!org.accessExpiresAt || new Date(org.accessExpiresAt).getTime() <= Date.now())
        return send(res, 409, { error: "У организации нет активного оплаченного периода" });
      if (!reason) return send(res, 400, { error: "Укажите причину досрочного прекращения" });
      if (!["immediate", "grace"].includes(mode))
        return send(res, 400, { error: "Выберите способ прекращения доступа" });
      if (input.confirmed !== true) return send(res, 400, { error: "Подтвердите досрочное прекращение доступа" });
      if (org.paidAccessTerminationMode) return send(res, 409, { error: "Досрочное прекращение уже оформлено" });
      const now = new Date().toISOString(),
        originalExpiresAt = org.accessExpiresAt;
      org.paidAccessOriginalExpiresAt = originalExpiresAt;
      org.paidAccessTerminatedAt = now;
      org.paidAccessTerminationMode = mode;
      org.paidAccessTerminationReason = reason;
      org.accessExpiresAt = now;
      if (mode === "immediate") {
        org.accessSuspensionMode = "immediate";
        org.accessSuspendedImmediatelyAt = now;
      }
      const gracePeriodDays = mode === "grace" ? 3 : 0;
      await recordAccessEvent(
        orgId,
        "paid_access_terminated",
        user.id,
        reason,
        { tariffId: org.tariffId, mode, originalExpiresAt, terminatedAt: now, gracePeriodDays },
        null,
        "paid"
      );
      const notificationId = crypto.randomBytes(12).toString("hex"),
        title =
          mode === "immediate" ? "Оплаченный доступ немедленно приостановлен" : "Оплаченный доступ досрочно прекращён",
        noticeBody =
          mode === "immediate"
            ? "Доступ организации немедленно приостановлен. Причина: " + reason
            : "Начался трёхдневный льготный период. Причина: " + reason;
      await pgStore.pool.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
        [
          notificationId,
          orgId,
          "paid_access_terminated",
          title,
          noticeBody,
          JSON.stringify({ reason, mode, originalExpiresAt, terminatedAt: now, gracePeriodDays })
        ]
      );
      write(db);
      if (subscriptionNotifications) {
        const settings = orgSettingsFor(db, admin);
        await subscriptionNotifications.enqueue(
          orgId,
          org,
          settings,
          mode === "immediate" ? "terminated_immediate" : "terminated",
          now,
          now
        );
        await subscriptionNotifications.deliverPending();
      }
      await creatorNotifications?.enqueue("paid_access_terminated", {
        organizationId: orgId,
        organizationName: orgSettingsFor(db, admin).companyName || "Организация",
        details: { reason, mode },
        eventKey: "access-terminated:" + orgId + ":" + now
      });
      return send(res, 200, {
        ok: true,
        mode,
        graceEndsAt: mode === "grace" ? new Date(Date.parse(now) + 3 * 24 * 60 * 60 * 1000).toISOString() : null,
        notificationCreated: true
      });
    } catch (error) {
      console.error("Paid access termination error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось прекратить оплаченный доступ" });
    }
  }
  const paidRestoreRoute = u.pathname.match(/^\/api\/organizations\/([^/]+)\/access\/restore$/);
  if (req.method === "POST" && paidRestoreRoute) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(paidRestoreRoute[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin)),
        input = await body(req),
        reason = String(input.reason || "")
          .trim()
          .slice(0, 1000);
      if (!org.paidAccessTerminationMode)
        return send(res, 409, { error: "Для организации нет активной записи о досрочном прекращении доступа" });
      if (!reason) return send(res, 400, { error: "Укажите причину восстановления" });
      if (input.confirmed !== true) return send(res, 400, { error: "Подтвердите восстановление доступа" });
      const now = new Date().toISOString(),
        originalExpiresAt = org.paidAccessOriginalExpiresAt || org.accessExpiresAt,
        hasRemainingPaidTime = !!(originalExpiresAt && new Date(originalExpiresAt).getTime() > Date.now());
      org.accessExpiresAt = originalExpiresAt || null;
      delete org.paidAccessOriginalExpiresAt;
      delete org.paidAccessTerminatedAt;
      delete org.paidAccessTerminationMode;
      delete org.paidAccessTerminationReason;
      delete org.accessSuspensionMode;
      delete org.accessSuspendedImmediatelyAt;
      await recordAccessEvent(
        orgId,
        "paid_access_restored",
        user.id,
        reason,
        { tariffId: org.tariffId, originalExpiresAt, hasRemainingPaidTime, restoredAt: now },
        null,
        "paid"
      );
      const notificationId = crypto.randomBytes(12).toString("hex"),
        title = hasRemainingPaidTime ? "Доступ организации восстановлен" : "Досрочная блокировка снята",
        noticeBody = hasRemainingPaidTime
          ? "Восстановлена оставшаяся часть оплаченного доступа. Причина: " + reason
          : "Досрочная блокировка снята, но оплаченный период завершён. Для полного доступа требуется продление. Причина: " +
            reason;
      await pgStore.pool.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
        [
          notificationId,
          orgId,
          "paid_access_restored",
          title,
          noticeBody,
          JSON.stringify({ reason, originalExpiresAt, hasRemainingPaidTime, restoredAt: now })
        ]
      );
      write(db);
      await pendingDbWrite;
      if (subscriptionNotifications) {
        const settings = orgSettingsFor(db, admin);
        await subscriptionNotifications.enqueue(
          orgId,
          org,
          settings,
          hasRemainingPaidTime ? "restored" : "restored_expired",
          org.accessExpiresAt,
          now
        );
        await subscriptionNotifications.deliverPending();
      }
      await creatorNotifications?.enqueue("paid_access_restored", {
        organizationId: orgId,
        organizationName: orgSettingsFor(db, admin).companyName || "Организация",
        details: { reason, hasRemainingPaidTime, expiresAt: org.accessExpiresAt },
        eventKey: "access-restored:" + orgId + ":" + now
      });
      return send(res, 200, {
        ok: true,
        hasRemainingPaidTime,
        accessExpiresAt: org.accessExpiresAt,
        notificationCreated: true
      });
    } catch (error) {
      console.error("Paid access restoration error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось восстановить доступ" });
    }
  }
  const orgTariffMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/tariff$/);
  if (req.method === "POST" && orgTariffMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orgId = decodeURIComponent(orgTariffMatch[1]),
        admin = db.users?.[orgId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const input = await body(req),
        tariffId = String(input.tariffId || ""),
        tariff = db.tariffs?.[tariffId];
      if (!tariff || tariff.status !== "active") return send(res, 400, { error: "Выберите действующий тариф" });
      let expiresAt = null;
      if (input.accessExpiresAt) {
        expiresAt = localDateEndToISOString(input.accessExpiresAt, orgSettingsFor(db, admin).timeZone);
      }
      const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin)),
        oldId = org.tariffId || null,
        previousExpiresAt = org.accessExpiresAt || null,
        wasExpired = !!(previousExpiresAt && new Date(previousExpiresAt).getTime() <= Date.now());
      org.tariffId = tariffId;
      org.accessExpiresAt = expiresAt;
      org.accessType = "paid";
      await recordTariffAssignment(orgId, oldId, tariffId, user.id, "Ручное назначение тарифа", expiresAt);
      await recordAccessEvent(
        orgId,
        wasExpired && (!expiresAt || new Date(expiresAt).getTime() > Date.now())
          ? "paid_access_restored"
          : "paid_access_updated",
        user.id,
        wasExpired ? "Восстановление доступа после продления" : "Изменение тарифа или срока доступа",
        { tariffId, expiresAt, previousExpiresAt }
      );
      write(db);
      const count = organizationUserCount(db, admin.id),
        limit = organizationUserLimit(db, admin.id);
      return send(res, 200, {
        ok: true,
        tariffId,
        tariffName: tariff.name,
        accessExpiresAt: expiresAt,
        userCount: count,
        userLimit: limit,
        overLimit: count > limit
      });
    } catch (error) {
      console.error("Organization tariff assignment error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось назначить тариф" });
    }
  }
  const organizationLimitMatch = u.pathname.match(/^\/api\/organizations\/([^/]+)\/limit$/);
  if (req.method === "POST" && organizationLimitMatch) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const organizationId = decodeURIComponent(organizationLimitMatch[1]),
        admin = db.users?.[organizationId];
      if (!admin || admin.role !== "admin") return send(res, 404, { error: "Организация не найдена" });
      const input = await body(req),
        unlimited = input.unlimited === true,
        raw = input.userLimit;
      if (!unlimited && (!Number.isInteger(raw) || raw < 1 || raw > 10000))
        return send(res, 400, { error: "Лимит должен быть целым числом от 1 до 10 000" });
      const org = ensureOrganization(db, admin.id, orgSettingsFor(db, admin));
      if (org.tariffId)
        return send(res, 409, {
          error: "Лимит пользователей определяется назначенным тарифом. Измените тариф организации."
        });
      org.userLimit = unlimited ? null : raw;
      write(db);
      const userCount = organizationUserCount(db, admin.id);
      return send(res, 200, {
        ok: true,
        userLimit: org.userLimit,
        unlimited: org.userLimit === null,
        userCount,
        overLimit: org.userLimit !== null && userCount > org.userLimit
      });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/organizations") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const input = await body(req),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        name = String(input.adminName || "Администратор")
          .trim()
          .slice(0, 150);
      if (!String(input.companyName || "").trim()) return send(res, 400, { error: "Укажите название организации" });
      if (!validateUsername(username))
        return send(res, 400, { error: "Логин администратора: 3–40 символов или корректный Email" });
      if (!passwordValid(input.password))
        return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
      if (Object.values(db.users || {}).some((x) => x.username === username))
        return send(res, 409, { error: "Такой логин уже существует" });
      const tariff = db.tariffs?.[String(input.tariffId || "")];
      if (!tariff || tariff.status !== "active")
        return send(res, 400, { error: "Для новой организации необходимо выбрать действующий тариф" });
      const settings = validSettings(input, organizationKeys, {
        ...defaultOrganization,
        companyName: String(input.companyName).trim()
      });
      const trialRequested = input.trialPeriod !== false,
        trialEmail = trialRequested ? normalizeTrialEmail(settings.email || username) : null;
      if (trialRequested && !settings.email) settings.email = trialEmail;
      const trial = trialRequested ? createTrialPeriod(new Date(), settings.timeZone) : null;
      let accessExpiresAt = trial ? trial.expiresAt : null,
        accessStartsAt = null,
        paidPeriodMonths = null;
      if (!trial) {
        paidPeriodMonths = Number(input.periodMonths);
        if (![1, 3, 6, 12].includes(paidPeriodMonths))
          return send(res, 400, { error: "Укажите оплаченный период: 1, 3, 6 или 12 месяцев" });
        if (input.accessExpiresAt) {
          accessExpiresAt = localDateEndToISOString(input.accessExpiresAt, settings.timeZone);
          accessStartsAt = subtractCalendarMonths(accessExpiresAt, paidPeriodMonths);
        } else {
          accessStartsAt = new Date().toISOString();
          accessExpiresAt = require("./order-provisioning").addCalendarMonths(accessStartsAt, paidPeriodMonths);
        }
      }
      const id = "admin_" + crypto.randomBytes(12).toString("hex"),
        now = new Date().toISOString();
      let trialRegistryId = null;
      if (trialRequested) {
        trialRegistryId = crypto.randomBytes(12).toString("hex");
        const registry = await pgStore.pool.query(
          "INSERT INTO trial_registry(id,normalized_email,organization_id,first_trial_at,max_trial_days,payload) VALUES($1,$2,$3,$4,14,$5::jsonb) ON CONFLICT(normalized_email) DO NOTHING RETURNING id",
          [
            trialRegistryId,
            trialEmail,
            id,
            trial.startedAt,
            JSON.stringify({
              initialDays: 7,
              maxDays: 14,
              originalExpiresAt: trial.expiresAt,
              expiresAt: trial.expiresAt,
              extendedDays: 0
            })
          ]
        );
        if (!registry.rowCount)
          return send(res, 409, {
            error: "Пробный период для этого email уже использовался. Повторно предоставить его нельзя."
          });
      }
      const admin = {
        id,
        username,
        passwordHash: await passwordHash(input.password),
        role: "admin",
        managerId: null,
        adminId: null,
        organizationId: id,
        name,
        settings: { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), name },
        createdAt: now
      };
      db.users = db.users || {};
      db.users[id] = admin;
      db.organizations = db.organizations || {};
      db.organizations[id] = {
        id,
        adminId: id,
        userLimit: null,
        tariffId: tariff.id,
        accessExpiresAt,
        accessType: trialRequested ? "trial" : "paid",
        ...(!trialRequested ? { accessStartsAt, paidPeriodMonths } : {}),
        ...(trialRequested
          ? {
              trialStartedAt: trial.startedAt,
              trialOriginalExpiresAt: trial.expiresAt,
              trialExtendedDays: 0,
              trialRegistryId
            }
          : {}),
        settings: { ...settings, allowManagerSocials: !!input.allowManagerSocials }
      };
      try {
        await recordTariffAssignment(
          id,
          null,
          tariff.id,
          user.id,
          trialRequested ? "Начало пробного периода" : "Создание организации",
          accessExpiresAt
        );
        await recordAccessEvent(
          id,
          trialRequested ? "trial_access_granted" : "paid_access_created",
          user.id,
          trialRequested ? "Начало пробного периода на 7 дней" : "Создание организации",
          {
            tariffId: tariff.id,
            expiresAt: accessExpiresAt,
            accessType: trialRequested ? "trial" : "paid",
            ...(!trialRequested ? { periodMonths: paidPeriodMonths, startsAt: accessStartsAt } : {}),
            ...(trialRequested ? { trialStartedAt: trial.startedAt, trialMaxDays: 14 } : {})
          }
        );
        await recordSystemEvent(
          id,
          "organization_created",
          "Создатель создал организацию «" + settings.companyName + "»",
          {
            organizationName: settings.companyName,
            adminName: name,
            tariffId: tariff.id,
            accessType: trialRequested ? "trial" : "paid"
          },
          null,
          user.id
        );
        write(db);
        await pendingDbWrite;
      } catch (error) {
        if (trialRequested && trialRegistryId)
          await pgStore.pool
            .query("DELETE FROM trial_registry WHERE id=$1 AND organization_id=$2", [trialRegistryId, id])
            .catch(() => {});
        if (db.users) delete db.users[id];
        if (db.organizations) delete db.organizations[id];
        throw error;
      }
      try {
        await creatorNotifications?.enqueue("new_organization", {
          organizationId: id,
          organizationName: settings.companyName,
          details: {
            adminName: name,
            adminEmail: username,
            tariffName: tariff.name,
            accessType: trialRequested ? "trial" : "paid"
          },
          eventKey: "new-organization:" + id
        });
      } catch (error) {
        console.error("Creator new organization notification error:", error.message);
      }
      if (trialRequested && subscriptionNotifications) {
        try {
          await subscriptionNotifications.enqueue(
            id,
            db.organizations[id],
            settings,
            "trial_started",
            accessExpiresAt,
            new Date()
          );
          await subscriptionNotifications.deliverPending();
        } catch (error) {
          console.error("Trial start notification error:", error.message);
        }
      }
      return send(res, 201, {
        id,
        organization: db.organizations[id],
        trial: trialRequested ? { startedAt: trial.startedAt, expiresAt: accessExpiresAt, days: 7, maxDays: 14 } : null
      });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/managers") {
    const user = requireAdmin(req, res);
    if (!user) return;
    return send(
      res,
      200,
      Object.values(db.users || {})
        .filter((x) => x.role === "manager" && x.adminId === user.id && !x.disabled)
        .map(safeUser)
    );
  }
  const managerDeleteMatch = u.pathname.match(/^\/api\/managers\/([^/]+)$/);
  if (req.method === "DELETE" && managerDeleteMatch) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const managerId = decodeURIComponent(managerDeleteMatch[1]),
      manager = db.users?.[managerId];
    if (!manager || manager.role !== "manager" || manager.adminId !== admin.id || manager.disabled)
      return send(res, 404, { error: "Менеджер не найден" });
    const input = await body(req),
      replacementManagerId = input.replacementManagerId ? String(input.replacementManagerId) : null;
    if (replacementManagerId) {
      const replacement = db.users?.[replacementManagerId];
      if (
        !replacement ||
        replacement.role !== "manager" ||
        replacement.adminId !== admin.id ||
        replacement.disabled ||
        replacement.id === manager.id
      )
        return send(res, 400, {
          error: "Выберите действующего менеджера этой организации для передачи сделок и задач"
        });
    }
    const organizationId = orgIdFor(admin);
    const activeWork = await pgStore.pool.query(
      "SELECT (SELECT COUNT(*)::int FROM crm_deals WHERE organization_id=$1 AND manager_id=$2 AND stage NOT IN ('completed','refused')) AS deals,(SELECT COUNT(*)::int FROM crm_tasks WHERE organization_id=$1 AND assignee_id=$2 AND completed_at IS NULL) AS tasks",
      [organizationId, manager.id]
    );
    const activeDeals = activeWork.rows[0]?.deals || 0,
      openTasks = activeWork.rows[0]?.tasks || 0;
    if ((activeDeals > 0 || openTasks > 0) && !replacementManagerId)
      return send(res, 409, {
        error: "Перед отключением менеджера переназначьте его активные сделки и задачи другому менеджеру",
        activeDeals,
        openTasks,
        requiresReplacement: true
      });
    const client = await pgStore.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE crm_deals SET manager_id=$1,version=version+1,updated_at=NOW() WHERE organization_id=$2 AND manager_id=$3 AND stage NOT IN ('completed','refused')",
        [replacementManagerId, organizationId, manager.id]
      );
      await client.query(
        "UPDATE crm_tasks SET assignee_id=$1,version=version+1,updated_at=NOW() WHERE organization_id=$2 AND assignee_id=$3 AND completed_at IS NULL",
        [replacementManagerId, organizationId, manager.id]
      );
      await client.query(
        "UPDATE users SET payload=jsonb_set(jsonb_set(jsonb_set(COALESCE(payload,'{}'::jsonb),'{disabled}','true'::jsonb),'{disabledAt}',to_jsonb(NOW()::text)),'{disabledBy}',to_jsonb($1::text)) WHERE id=$2 AND organization_id=$3",
        [admin.id, manager.id, organizationId]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("CRM manager reassignment failed:", error.message);
      return send(res, 503, { error: "Не удалось безопасно передать сделки и задачи менеджера" });
    } finally {
      client.release();
    }
    for (const item of Object.values(db.collections || {})) {
      if (item.ownerId === manager.id) {
        item.ownerId = admin.id;
        item.createdBy = admin.id;
        item.adminId = admin.id;
        item.organizationId = item.organizationId || organizationId;
        item.managerId = null;
      }
    }
    for (const share of Object.values(db.analyticsShares || {})) {
      if (share.managerId === manager.id) share.managerId = replacementManagerId;
    }
    manager.disabled = true;
    manager.disabledAt = new Date().toISOString();
    manager.disabledBy = admin.id;
    manager.reassignedTo = replacementManagerId;
    for (const [token, session] of sessions) {
      if (session.userId === manager.id) sessions.delete(token);
    }
    write(db);
    try {
      await pendingDbWrite;
    } catch (error) {
      console.error("Manager disable app-state persistence error:", error.message);
      return send(res, 503, { error: "Менеджер отключён, но обновление данных организации завершилось с ошибкой" });
    }
    return send(res, 200, { ok: true, disabled: true, reassignedTo: replacementManagerId });
  }
  if (req.method === "POST" && u.pathname === "/api/managers") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    try {
      const input = await body(req),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        name = String(input.name || "")
          .trim()
          .slice(0, 150);
      if (!validateUsername(username)) return send(res, 400, { error: "Логин: 3–40 символов или корректный Email" });
      if (!passwordValid(input.password))
        return send(res, 400, { error: "Пароль должен содержать не менее 10 символов" });
      if (Object.values(db.users || {}).some((x) => x.username === username))
        return send(res, 409, { error: "Такой логин уже существует" });
      const id = "manager_" + crypto.randomBytes(12).toString("hex");
      let managerId = "M-" + crypto.randomBytes(4).toString("hex").toUpperCase();
      while (Object.values(db.users || {}).some((x) => x.managerId === managerId))
        managerId = "M-" + crypto.randomBytes(4).toString("hex").toUpperCase();
      const manager = {
        id,
        username,
        passwordHash: await passwordHash(input.password),
        role: "manager",
        managerId,
        adminId: admin.id,
        name,
        settings: { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), name },
        createdAt: new Date().toISOString()
      };
      if (
        organizationUserLimit(db, admin.id) !== null &&
        organizationUserCount(db, admin.id) >= organizationUserLimit(db, admin.id)
      )
        return send(res, 409, {
          error: "Достигнут лимит пользователей организации. Обратитесь к Создателю для увеличения лимита."
        });
      db.users[id] = manager;
      write(db);
      return send(res, 201, { user: safeUser(manager) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/extension/parser-reports") {
    const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "")
      .split(",")[0]
      .trim();
    if (!parserReportAllowed(ip)) return send(res, 429, { error: "Слишком много отчётов" });
    try {
      const input = await body(req),
        user = currentUser(req);
      const organizationId = user?.role === "manager" ? user.adminId : user?.role === "admin" ? user.id : null;
      const saved = await recordParserReport(pgStore.pool, input, organizationId);
      return send(res, saved ? 201 : 400, saved ? { ok: true } : { error: "Некорректный отчёт" });
    } catch (error) {
      console.error("Extension parser report error:", error.message);
      return send(res, 400, { error: "Не удалось принять отчёт" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/creator/parser-reports") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      return send(res, 200, {
        reports: await listParserReports(pgStore.pool, { includeResolved: u.searchParams.get("all") === "1" })
      });
    } catch (error) {
      console.error("Creator parser reports error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить сбои расширения" });
    }
  }
  if (req.method === "POST" && /^\/api\/creator\/parser-reports\/[^/]+\/resolve$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const ok = await resolveParserReport(pgStore.pool, decodeURIComponent(u.pathname.split("/")[4]));
      return send(res, ok ? 200 : 404, ok ? { ok: true } : { error: "Сбой не найден или уже отмечен" });
    } catch (error) {
      console.error("Creator parser report resolve error:", error.message);
      return send(res, 503, { error: "Не удалось отметить сбой" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/extension/branding") {
    const user = currentUser(req);
    if (!user)
      return send(res, 200, { authenticated: false, companyName: "TourBoard", logo: "/logo/tourboard-logo.png" });
    const organizationOwner = user.role === "manager" ? db.users?.[user.adminId] || user : user;
    const organization = orgSettingsFor(db, organizationOwner);
    return send(res, 200, {
      authenticated: true,
      companyName: organization.companyName || "TourBoard",
      logo: organization.logo || "/logo/tourboard-logo.png",
      user: { ...safeUser(user), displayName: String(user.settings?.name || user.name || user.username || "").trim() }
    });
  }
  if (req.method === "GET" && /^\/api\/creator\/orders\/[^/]+$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const orderId = decodeURIComponent(u.pathname.split("/").pop());
      await refreshTbankRefundStatus(orderId);
      const result = await pgStore.pool.query(
        "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at,paid_at,access_starts_at,access_expires_at,organization_id,payment_provider,provider_payment_id,refund_status,refund_amount,refunded_at,refund_error,updated_at FROM orders WHERE id=$1",
        [orderId]
      );
      if (!result.rowCount) return send(res, 404, { error: "Заказ не найден" });
      const history = await pgStore.pool.query(
        "SELECT id,previous_status,new_status,source,comment,actor_user_id,created_at FROM order_status_history WHERE order_id=$1 ORDER BY created_at ASC,id ASC",
        [orderId]
      );
      const row = result.rows[0];
      const admin = row.organization_id ? db.users?.[row.organization_id] : null;
      return send(res, 200, {
        order: {
          ...row,
          amount: Number(row.amount),
          period_months: Number(row.period_months),
          snapshot: row.snapshot || {},
          passwordSetupPending: !!(admin && !admin.passwordHash)
        },
        history: history.rows
      });
    } catch (error) {
      console.error("Creator order detail error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить карточку заказа" });
    }
  }

  if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/refund$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]);
    const client = await pgStore.pool.connect();
    let order = null;
    try {
      await client.query("BEGIN");
      const locked = await client.query(
        "SELECT id,amount,status,organization_id,payment_provider,provider_payment_id,refund_status FROM orders WHERE id=$1 FOR UPDATE",
        [orderId]
      );
      if (!locked.rowCount) {
        await client.query("ROLLBACK");
        return send(res, 404, { error: "Заказ не найден" });
      }
      order = locked.rows[0];
      if (order.status !== "paid" || order.payment_provider !== "tbank" || !order.provider_payment_id) {
        await client.query("ROLLBACK");
        return send(res, 409, { error: "Возврат доступен только для оплаченного заказа Т-Банка" });
      }
      if (order.refund_status === "refunded") {
        await client.query("COMMIT");
        return send(res, 200, {
          ok: true,
          alreadyRefunded: true,
          refundStatus: "refunded",
          message: "Этот заказ уже возвращён."
        });
      }
      if (["processing", "unknown"].includes(order.refund_status)) {
        await client.query("ROLLBACK");
        return send(res, 409, {
          error:
            "Результат предыдущего запроса ещё не подтверждён. Сначала проверьте статус возврата; повторять запрос нельзя."
        });
      }
      await client.query(
        "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1",
        [orderId]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("T-Bank refund preparation error:", error.message);
      return send(res, 503, { error: "Не удалось подготовить возврат" });
    } finally {
      client.release();
    }
    let refund;
    try {
      const config = tbankConfig();
      refund = await cancelTbankPayment({
        terminalKey: config.terminalKey,
        password: config.password,
        paymentId: order.provider_payment_id,
        amount: Math.round(Number(order.amount) * 100),
        apiUrl: config.apiUrl
      });
    } catch (error) {
      const state = error.ambiguous ? "unknown" : "failed",
        message = String(error.message || "Ошибка возврата").slice(0, 500);
      await pgStore.pool
        .query(
          "UPDATE orders SET refund_status=$2,refund_error=$3,updated_at=NOW() WHERE id=$1 AND refund_status='processing'",
          [orderId, state, message]
        )
        .catch((dbError) => console.error("T-Bank refund state persistence error:", dbError.message));
      console.error("T-Bank refund error:", message);
      return send(res, 502, {
        error: error.ambiguous
          ? "Т-Банк не дал однозначного ответа. Статус будет дополнительно проверен; повторять возврат нельзя."
          : "Т-Банк отклонил возврат: " + message,
        refundStatus: state
      });
    }
    if (!refund.finalized) {
      await pgStore.pool.query(
        "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1 AND refund_status<>'refunded'",
        [orderId]
      );
      const latest = await pgStore.pool.query("SELECT refund_status FROM orders WHERE id=$1", [orderId]);
      if (latest.rows[0]?.refund_status === "refunded")
        return send(res, 200, { ok: true, refundStatus: "refunded", message: "Возврат уже подтверждён Т-Банком." });
      return send(res, 200, {
        ok: true,
        refundStatus: "processing",
        message: "Т-Банк принял запрос на возврат. Ожидаем окончательного подтверждения от банка."
      });
    }
    let finalization;
    const finalize = await pgStore.pool.connect();
    try {
      await finalize.query("BEGIN");
      const current = await finalize.query(
        "SELECT id,amount,status,organization_id,refund_status FROM orders WHERE id=$1 FOR UPDATE",
        [orderId]
      );
      if (!current.rowCount) throw new Error("Заказ не найден при сохранении возврата");
      finalization = await applyConfirmedTbankRefund(finalize, current.rows[0], "tbank_refund", user.id);
      await finalize.query("COMMIT");
    } catch (error) {
      await finalize.query("ROLLBACK").catch(() => {});
      await pgStore.pool
        .query(
          "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status='processing'",
          [orderId, String(error.message || "Ошибка сохранения результата").slice(0, 500)]
        )
        .catch(() => {});
      console.error("T-Bank refund finalization error:", error.message);
      return send(res, 503, {
        error:
          "Банк подтвердил возврат, но TourBoard не смог сохранить результат. Статус можно восстановить проверкой в Т-Банке; повторять операцию нельзя.",
        refundStatus: "unknown"
      });
    } finally {
      finalize.release();
    }
    const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(current.rows[0]).catch((error) => {
      console.error("Refunded tariff restoration error:", error.message);
      return false;
    });
    if (!tariffRestored)
      await suspendOrganizationAfterTbankRefund(finalization.organizationId, finalization.hasOtherActiveAccess).catch(
        (error) => console.error("Refund access suspension persistence error:", error.message)
      );
    return send(res, 200, {
      ok: true,
      refundStatus: "refunded",
      message: finalization.hasOtherActiveAccess
        ? "Возврат выполнен. Доступ сохранён: у организации есть другой действующий оплаченный заказ."
        : "Возврат выполнен. Доступ организации приостановлен."
    });
  }
  if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/refund-status$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]);
    try {
      const order = await refreshTbankRefundStatus(orderId);
      if (!order) return send(res, 404, { error: "Заказ не найден" });
      return send(res, 200, {
        ok: true,
        refundStatus: order.refund_status || "none",
        refundAmount: order.refund_amount || null,
        refundedAt: order.refunded_at || null,
        refundError: order.refund_error || null,
        providerStatus: order.provider_status || null,
        message:
          order.refund_status === "refunded"
            ? "Возврат подтверждён Т-Банком."
            : order.refund_status === "processing"
              ? "Банк обрабатывает возврат."
              : order.refund_status === "failed"
                ? "Банк не подтвердил возврат."
                : order.refund_error || "Статус получен из Т-Банка."
      });
    } catch (error) {
      console.error("T-Bank refund status check error:", error.message);
      return send(res, 502, { error: "Не удалось проверить статус возврата в Т-Банке" });
    }
  }
  if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/confirm$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    let client = null,
      transactionOpen = false,
      setupToken = null,
      setupEmail = "",
      emailSent = false,
      orderId = "";
    try {
      orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]);
      client = await pgStore.pool.connect();
      await client.query("BEGIN");
      transactionOpen = true;
      const locked = await client.query(
        "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id,access_starts_at,access_expires_at FROM orders WHERE id=$1 FOR UPDATE",
        [orderId]
      );
      if (!locked.rowCount) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return send(res, 404, { error: "Заказ не найден" });
      }
      const order = locked.rows[0];
      if (order.status === "paid") {
        await client.query("COMMIT");
        transactionOpen = false;
        return send(res, 200, { ok: true, alreadyPaid: true, emailSent: false, message: "Заказ уже подтверждён." });
      }
      if (order.status !== "pending") {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return send(res, 409, { error: "Подтвердить можно только заказ со статусом «Ожидает оплаты»" });
      }
      const snapshot = order.snapshot || {},
        purpose = String(snapshot.orderPurpose || ""),
        buyerEmail = String(order.buyer_email || "")
          .trim()
          .toLowerCase(),
        periodMonths = Number(order.period_months) || 1;
      const db = read();
      db.users = db.users || {};
      db.organizations = db.organizations || {};
      let admin =
        purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade"
          ? db.users?.[order.organization_id || snapshot.organizationId]
          : Object.values(db.users).find((item) => String(item.username || "").toLowerCase() === buyerEmail);
      let isNewAccount = false;
      if (admin && admin.role !== "admin") {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return send(res, 409, {
          error: "Этот Email уже используется другой учётной записью. Проверьте заказ вручную."
        });
      }
      if (!admin) {
        if (purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade") {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, { error: "Организация для этого заказа не найдена" });
        }
        const id = "admin_" + crypto.createHash("sha256").update(order.id).digest("hex").slice(0, 24);
        const existingId = Object.values(db.users).find((item) => item.id === id);
        if (existingId && String(existingId.username || "").toLowerCase() !== buyerEmail) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, { error: "Не удалось безопасно создать учётную запись для заказа" });
        }
        admin = existingId || {
          id,
          username: buyerEmail,
          role: "admin",
          managerId: null,
          adminId: null,
          organizationId: id,
          name: "Администратор",
          settings: { ...Object.fromEntries(personalKeys.map((key) => [key, ""])), name: "Администратор" },
          createdAt: new Date().toISOString()
        };
        if (!existingId) {
          db.users[id] = admin;
          isNewAccount = true;
        }
      }
      const orgId = admin.id;
      let org = db.organizations[orgId];
      if (!org) {
        if (!isNewAccount) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, { error: "Для существующей учётной записи не найдена организация" });
        }
        const localPart =
          buyerEmail
            .split("@")[0]
            .replace(/[^a-zA-Z0-9а-яА-Я_-]/g, " ")
            .trim()
            .slice(0, 80) || "клиента";
        const settings = {
          ...defaultOrganization,
          companyName: "Организация " + localPart,
          logo: "",
          address: "",
          website: "",
          phone: "",
          email: buyerEmail,
          telegram: "",
          whatsapp: "",
          max: "",
          vk: "",
          welcomeText: ""
        };
        org = db.organizations[orgId] = {
          id: orgId,
          adminId: orgId,
          userLimit: null,
          tariffId: order.tariff_id,
          accessType: "paid",
          settings
        };
      }
      const processed = org.processedOrderResults || {};
      let accessStartsAt,
        accessExpiresAt,
        oldTariffId = org.tariffId || null;
      if (processed[order.id]) {
        accessStartsAt = processed[order.id].accessStartsAt;
        accessExpiresAt = processed[order.id].accessExpiresAt;
      } else {
        const now = new Date(),
          currentExpiry = new Date(org.accessExpiresAt || 0),
          hasFuturePaid = org.accessType === "paid" && Number.isFinite(currentExpiry.getTime()) && currentExpiry > now;
        if (purpose === "tariff_downgrade") {
          accessStartsAt = order.access_starts_at || snapshot.effectiveAt || org.accessExpiresAt;
          accessExpiresAt = order.access_expires_at || addCalendarMonths(accessStartsAt, periodMonths);
          await client.query(
            "INSERT INTO organization_tariff_changes(organization_id,previous_tariff_id,new_tariff_id,effective_at,actor_user_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organization_id) DO UPDATE SET previous_tariff_id=EXCLUDED.previous_tariff_id,new_tariff_id=EXCLUDED.new_tariff_id,effective_at=EXCLUDED.effective_at,actor_user_id=EXCLUDED.actor_user_id,created_at=NOW()",
            [
              orgId,
              snapshot.previousTariffId || oldTariffId,
              order.tariff_id,
              snapshot.effectiveAt || accessStartsAt,
              user.id
            ]
          );
        } else if (purpose === "tariff_upgrade") {
          accessStartsAt = order.access_starts_at || org.accessStartsAt || now.toISOString();
          accessExpiresAt = order.access_expires_at || org.accessExpiresAt || null;
          org.tariffId = order.tariff_id;
        } else {
          accessStartsAt = hasFuturePaid ? currentExpiry.toISOString() : now.toISOString();
          accessExpiresAt = addCalendarMonths(accessStartsAt, periodMonths);
          if (!oldTariffId || oldTariffId === order.tariff_id || purpose === "auto_renewal")
            org.tariffId = order.tariff_id;
          else if (!purpose) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return send(res, 409, {
              error: "Для действующей организации смена тарифа оформляется через раздел тарифа в личном кабинете."
            });
          }
        }
        if (purpose !== "tariff_downgrade") {
          org.accessType = "paid";
          org.accessExpiresAt = accessExpiresAt;
          org.accessStartsAt = accessStartsAt;
          org.processedOrderResults = {
            ...processed,
            [order.id]: { accessStartsAt, accessExpiresAt, tariffId: org.tariffId }
          };
        }
      }
      admin.organizationId = orgId;
      admin.adminId = null;
      admin.username = buyerEmail;
      if (!admin.passwordHash) setupEmail = buyerEmail;
      write(db);
      await pendingDbWrite;
      if (!processed[order.id]) {
        if (purpose !== "tariff_downgrade") {
          if (oldTariffId !== org.tariffId)
            await recordTariffAssignment(
              orgId,
              oldTariffId,
              org.tariffId,
              user.id,
              purpose === "tariff_upgrade" ? "Подтверждена доплата за повышение тарифа" : "Подтверждён заказ",
              accessExpiresAt
            );
          await recordAccessEvent(
            orgId,
            purpose === "tariff_upgrade"
              ? "paid_tariff_upgraded"
              : purpose === "auto_renewal"
                ? "paid_access_renewed"
                : "paid_access_created",
            user.id,
            "Создатель подтвердил оплату заказа",
            { orderId: order.id, tariffId: org.tariffId, periodMonths, accessStartsAt, accessExpiresAt },
            "manual-order-paid:" + order.id,
            "paid"
          );
        } else {
          await client.query(
            "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'tariff_downgrade_paid',$3,$4,$5::jsonb,$6) ON CONFLICT(event_key) DO NOTHING",
            [
              crypto.randomBytes(12).toString("hex"),
              orgId,
              "Оплачен заказ на понижение тарифа",
              {
                orderId: order.id,
                previousTariffId: oldTariffId,
                newTariffId: order.tariff_id,
                effectiveAt: snapshot.effectiveAt,
                amount: Number(order.amount)
              },
              user.id,
              JSON.stringify({
                orderId: order.id,
                previousTariffId: oldTariffId,
                newTariffId: order.tariff_id,
                effectiveAt: snapshot.effectiveAt,
                amount: Number(order.amount)
              }),
              "tariff-downgrade-paid:" + order.id
            ]
          );
        }
      }
      if (setupEmail) setupToken = await issueAccountSetupToken(client, order.id, admin.id);
      await client.query(
        "UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,NOW()),access_starts_at=$2,access_expires_at=$3,organization_id=$4,updated_at=NOW() WHERE id=$1",
        [order.id, accessStartsAt, accessExpiresAt, orgId]
      );
      await client.query(
        "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment,actor_user_id) VALUES($1,$2,'pending','paid','creator_manual',$3,$4)",
        [
          crypto.randomBytes(12).toString("hex"),
          order.id,
          purpose === "tariff_upgrade"
            ? "Создатель подтвердил доплату и применил новый тариф"
            : purpose === "tariff_downgrade"
              ? "Создатель подтвердил оплату понижения тарифа"
              : "Создатель вручную подтвердил оплату",
          user.id
        ]
      );
      await client.query(
        "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'order_paid',$3,$4,$5::jsonb,$6) ON CONFLICT(event_key) DO NOTHING",
        [
          crypto.randomBytes(12).toString("hex"),
          orgId,
          "Создатель подтвердил заказ «" + order.id + "»",
          user.id,
          JSON.stringify({
            orderId: order.id,
            buyerEmail,
            tariffId: order.tariff_id,
            amount: Number(order.amount),
            periodMonths,
            accessStartsAt,
            accessExpiresAt
          }),
          "order-paid:" + order.id
        ]
      );
      if (purpose === "auto_renewal")
        await client.query(
          "UPDATE organization_auto_renewals SET status='active',pending_order_id=NULL,next_charge_at=$2,updated_at=NOW() WHERE organization_id=$1",
          [orgId, accessExpiresAt]
        );
      await client.query("COMMIT");
      transactionOpen = false;
      if (setupToken) {
        try {
          await sendAccountSetupEmail(setupEmail, setupToken);
          emailSent = true;
        } catch (error) {
          console.error("Account setup email error:", error.code || "", error.message);
        }
      }
      return send(res, 200, {
        ok: true,
        alreadyPaid: false,
        organizationId: orgId,
        accessStartsAt,
        accessExpiresAt,
        emailSent,
        setupEmail: setupEmail || null,
        message: emailSent
          ? "Оплата подтверждена. Ссылка для создания пароля отправлена клиенту."
          : setupToken
            ? "Оплата подтверждена, но письмо не отправлено. Используйте повторную отправку ссылки из карточки заказа."
            : "Оплата подтверждена, доступ организации обновлён."
      });
    } catch (error) {
      if (client && transactionOpen) await client.query("ROLLBACK").catch(() => {});
      console.error("Manual order confirmation error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось подтвердить заказ" });
    } finally {
      if (client) client.release();
    }
  }
  if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/resend-setup-link$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    let client = null;
    try {
      const orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]),
        db = read();
      client = await pgStore.pool.connect();
      await client.query("BEGIN");
      const result = await client.query(
        "SELECT id,buyer_email,status,organization_id FROM orders WHERE id=$1 FOR UPDATE",
        [orderId]
      );
      if (!result.rowCount) {
        await client.query("ROLLBACK");
        return send(res, 404, { error: "Заказ не найден" });
      }
      const order = result.rows[0],
        admin = db.users?.[order.organization_id];
      if (order.status !== "paid" || !admin) {
        await client.query("ROLLBACK");
        return send(res, 409, { error: "Ссылка доступна только для оплаченного заказа с созданной организацией" });
      }
      if (admin.passwordHash) {
        await client.query("ROLLBACK");
        return send(res, 409, { error: "Клиент уже создал пароль. Повторная ссылка не требуется." });
      }
      const token = await issueAccountSetupToken(client, orderId, admin.id);
      await client.query("COMMIT");
      try {
        await sendAccountSetupEmail(order.buyer_email, token);
        return send(res, 200, {
          ok: true,
          emailSent: true,
          message: "Ссылка для создания пароля отправлена повторно."
        });
      } catch (error) {
        console.error("Account setup resend error:", error.code || "", error.message);
        return send(res, 503, { error: "Не удалось отправить письмо. Повторите попытку позже." });
      }
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("Account setup resend error:", error.message);
      return send(res, 503, { error: "Не удалось повторно отправить ссылку" });
    } finally {
      if (client) client.release();
    }
  }
  if (req.method === "GET" && u.pathname === "/api/creator/orders") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const status = String(u.searchParams.get("status") || "").trim(),
        query = String(u.searchParams.get("q") || "")
          .trim()
          .slice(0, 200);
      const from = String(u.searchParams.get("from") || "").trim(),
        to = String(u.searchParams.get("to") || "").trim();
      const validDate = (value) =>
        !value ||
        (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
          !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
          new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value);
      if (!validDate(from) || !validDate(to)) return send(res, 400, { error: "Укажите корректный период фильтра" });
      if (from && to && from > to) return send(res, 400, { error: "Начало периода не может быть позже окончания" });
      const allowedStatuses = ["pending", "paid", "failed", "cancelled"];
      if (status && !allowedStatuses.includes(status)) return send(res, 400, { error: "Неизвестный статус заказа" });
      const conditions = [],
        params = [];
      if (status) {
        params.push(status);
        conditions.push("status=$" + params.length);
      }
      if (query) {
        params.push("%" + query + "%");
        conditions.push(
          "(id ILIKE $" +
            params.length +
            " OR buyer_email ILIKE $" +
            params.length +
            " OR COALESCE(snapshot->>'tariffName','') ILIKE $" +
            params.length +
            ")"
        );
      }
      if (from) {
        params.push(from);
        conditions.push("created_at >= $" + params.length + "::date");
      }
      if (to) {
        params.push(to);
        conditions.push("created_at < ($" + params.length + "::date + INTERVAL '1 day')");
      }
      const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
      const page = Math.max(1, Math.min(100000, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1)),
        pageSize = 50,
        offset = (page - 1) * pageSize;
      const countResult = await pgStore.pool.query("SELECT COUNT(*)::int AS total FROM orders" + where, params);
      const ordersResult = await pgStore.pool.query(
        "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at,paid_at,access_starts_at,access_expires_at,organization_id,payment_provider,refund_status,refund_amount,refunded_at FROM orders" +
          where +
          " ORDER BY created_at DESC,id DESC LIMIT $" +
          (params.length + 1) +
          " OFFSET $" +
          (params.length + 2),
        [...params, pageSize, offset]
      );
      return send(res, 200, {
        orders: ordersResult.rows.map((row) => ({
          ...row,
          amount: Number(row.amount),
          period_months: Number(row.period_months),
          snapshot: row.snapshot || {}
        })),
        total: countResult.rows[0]?.total || 0,
        page,
        pageSize,
        statuses: allowedStatuses
      });
    } catch (error) {
      console.error("Creator orders list error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить список заказов" });
    }
  }
  if (
    (req.method === "GET" && u.pathname === "/api/creator/events") ||
    (req.method === "GET" && u.pathname === "/api/creator/events/export.xlsx")
  ) {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const organizationId = String(u.searchParams.get("organizationId") || "").trim();
      const eventType = String(u.searchParams.get("eventType") || "").trim();
      const from = String(u.searchParams.get("from") || "").trim(),
        to = String(u.searchParams.get("to") || "").trim();
      const validDate = (value) =>
        !value ||
        (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
          !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
          new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value);
      if (!validDate(from) || !validDate(to)) return send(res, 400, { error: "Укажите корректный период фильтра" });
      if (from && to && from > to) return send(res, 400, { error: "Начало периода не может быть позже окончания" });
      const conditions = [],
        params = [];
      if (organizationId) {
        params.push(organizationId);
        conditions.push("e.organization_id=$" + params.length);
      }
      if (eventType) {
        params.push(eventType);
        conditions.push("e.event_type=$" + params.length);
      }
      if (from) {
        params.push(from);
        conditions.push("e.occurred_at >= $" + params.length + "::date");
      }
      if (to) {
        params.push(to);
        conditions.push("e.occurred_at < ($" + params.length + "::date + INTERVAL '1 day')");
      }
      const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
      const fromSql =
        " FROM system_events e LEFT JOIN organizations o ON o.id=e.organization_id LEFT JOIN users org_admin ON org_admin.id=e.organization_id AND org_admin.role='admin' LEFT JOIN users actor ON actor.id=e.actor_user_id";
      const select =
        "SELECT e.id,e.organization_id,e.event_type,e.description,e.actor_user_id,e.occurred_at,e.payload,COALESCE(NULLIF(o.payload->'settings'->>'companyName',''),NULLIF(org_admin.payload->>'name',''),NULLIF(org_admin.payload->>'username',''),NULLIF(e.payload->>'organizationName',''),e.organization_id,'—') AS organization_name,COALESCE(NULLIF(actor.payload->>'name',''),NULLIF(actor.payload->>'username',''),CASE WHEN e.actor_user_id IS NULL THEN 'Система' END,'Неизвестный пользователь') AS actor_name";
      const exportMode = u.pathname === "/api/creator/events/export.xlsx";
      if (exportMode) {
        const result = await pgStore.pool.query(
          select + fromSql + where + " ORDER BY e.occurred_at DESC,e.id DESC",
          params
        );
        const file = createCreatorEventsXlsx(result.rows);
        await pendingDbWrite;
        const filename = "tourboard-event-journal-" + new Date().toISOString().slice(0, 10) + ".xlsx";
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=" + filename,
          "Cache-Control": "no-store",
          "Content-Length": file.length
        });
        return res.end(file);
      }
      const page = Math.max(1, Math.min(100000, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1)),
        pageSize = 50,
        offset = (page - 1) * pageSize;
      const [countResult, eventsResult, typeResult, organizationResult] = await Promise.all([
        pgStore.pool.query("SELECT COUNT(*)::int AS total" + fromSql + where, params),
        pgStore.pool.query(
          select +
            fromSql +
            where +
            " ORDER BY e.occurred_at DESC,e.id DESC LIMIT $" +
            (params.length + 1) +
            " OFFSET $" +
            (params.length + 2),
          [...params, pageSize, offset]
        ),
        pgStore.pool.query("SELECT DISTINCT event_type FROM system_events ORDER BY event_type"),
        pgStore.pool.query(
          "SELECT DISTINCT e.organization_id AS id,COALESCE(NULLIF(o.payload->'settings'->>'companyName',''),NULLIF(org_admin.payload->>'name',''),NULLIF(org_admin.payload->>'username',''),NULLIF(e.payload->>'organizationName',''),e.organization_id,'—') AS name" +
            fromSql +
            " WHERE e.organization_id IS NOT NULL ORDER BY 2"
        )
      ]);
      return send(res, 200, {
        events: eventsResult.rows,
        total: countResult.rows[0]?.total || 0,
        page,
        pageSize,
        eventTypes: typeResult.rows.map((row) => row.event_type),
        organizations: organizationResult.rows
      });
    } catch (error) {
      console.error("Creator event journal error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить журнал событий" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/creator/notification-settings") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    const settings = user.settings || {},
      categories = settings.creatorNotifications || {};
    return send(res, 200, {
      email: settings.notificationEmail || "",
      paidPeriodEnded: categories.paidPeriodEnded !== false,
      paymentFailed: categories.paymentFailed !== false,
      newOrganization: categories.newOrganization !== false,
      newOrder: categories.newOrder !== false,
      paymentReceived: categories.paymentReceived !== false
    });
  }
  if (req.method === "POST" && u.pathname === "/api/creator/notification-settings") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
    try {
      const input = await body(req),
        email = String(input.email || "")
          .trim()
          .toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return send(res, 400, { error: "Укажите корректный email для уведомлений" });
      const stored = db.users?.[user.id];
      if (!stored) return send(res, 404, { error: "Учётная запись Создателя не найдена" });
      stored.settings = {
        ...(stored.settings || {}),
        notificationEmail: email,
        creatorNotifications: {
          paidPeriodEnded: input.paidPeriodEnded !== false,
          paymentFailed: input.paymentFailed !== false,
          newOrganization: input.newOrganization !== false,
          newOrder: input.newOrder !== false,
          paymentReceived: input.paymentReceived !== false
        }
      };
      write(db);
      return send(res, 200, { ok: true, email, ...stored.settings.creatorNotifications });
    } catch (error) {
      return send(res, 400, { error: error.message || "Не удалось сохранить настройки уведомлений" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/account") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role !== "creator") return send(res, 403, { error: "Изменять логин и пароль может только Создатель" });
    try {
      const input = await body(req),
        currentPassword = String(input.currentPassword || ""),
        username = String(input.username || "")
          .trim()
          .toLowerCase(),
        newPassword = String(input.newPassword || "");
      if (!(await passwordVerify(currentPassword, user.passwordHash)))
        return send(res, 401, { error: "Текущий пароль указан неверно" });
      if (!validateUsername(username)) return send(res, 400, { error: "Логин: 3–40 символов или корректный Email" });
      if (Object.values(db.users || {}).some((x) => x.id !== user.id && x.username === username))
        return send(res, 409, { error: "Такой логин уже существует" });
      if (newPassword && !passwordValid(newPassword))
        return send(res, 400, { error: "Новый пароль должен содержать не менее 10 символов" });
      const stored = db.users[user.id];
      stored.username = username;
      if (newPassword) stored.passwordHash = await passwordHash(newPassword);
      write(db);
      for (const [token, session] of sessions) {
        if (session.userId === user.id) sessions.delete(token);
      }
      setSession(res, stored);
      return send(res, 200, { ok: true, user: safeUser(stored) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/account/password") {
    const user = requireUser(req, res);
    if (!user) return;
    if (user.role === "creator")
      return send(res, 403, { error: "Для Создателя изменение пароля доступно в настройках учётной записи" });
    try {
      const input = await body(req),
        currentPassword = String(input.currentPassword || ""),
        newPassword = String(input.newPassword || ""),
        confirmPassword = String(input.confirmPassword || "");
      if (!(await passwordVerify(currentPassword, user.passwordHash)))
        return send(res, 401, { error: "Текущий пароль указан неверно" });
      if (!passwordValid(newPassword))
        return send(res, 400, { error: "Новый пароль должен содержать от 10 до 200 символов" });
      if (newPassword !== confirmPassword) return send(res, 400, { error: "Новые пароли не совпадают" });
      const stored = db.users?.[user.id];
      if (!stored) return send(res, 404, { error: "Пользователь не найден" });
      stored.passwordHash = await passwordHash(newPassword);
      write(db);
      for (const [token, session] of sessions) {
        if (session.userId === user.id) sessions.delete(token);
      }
      setSession(res, stored);
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/settings") {
    const user = requireUser(req, res);
    if (!user) return;
    const settings = { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), ...(user.settings || {}) };
    const managerOrganizationSettings = orgSettingsFor(db, db.users?.[user.adminId] || user);
    settings.allowManagerSocials = user.role === "manager" ? !!managerOrganizationSettings.allowManagerSocials : true;
    settings.allowManagerWelcomeText =
      user.role === "manager" ? !!managerOrganizationSettings.allowManagerWelcomeText : true;
    return send(res, 200, settings);
  }
  if (req.method === "POST" && u.pathname === "/api/settings") {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const input = await body(req);
      const allowedInput = { ...input };
      if (user.role === "manager") {
        const orgSettings = orgSettingsFor(db, db.users?.[user.adminId] || user);
        if (!orgSettings.allowManagerSocials)
          ["telegram", "whatsapp", "max", "vk"].forEach((k) => (allowedInput[k] = ""));
        if (!orgSettings.allowManagerWelcomeText) allowedInput.welcomeText = "";
      }
      db.users[user.id].settings = validSettings(allowedInput, personalKeys, {
        ...Object.fromEntries(personalKeys.map((k) => [k, ""])),
        ...(db.users[user.id].settings || {})
      });
      write(db);
      return send(res, 200, { ok: true, settings: db.users[user.id].settings });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/organization/auto-renew") {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const result = await pgStore.pool.query(
        "SELECT ar.enabled,ar.period_months,ar.next_charge_at,ar.status,ar.last_price,ar.consented_at,t.name AS tariff_name,t.period_prices FROM organization_auto_renewals ar LEFT JOIN tariffs t ON t.id=ar.tariff_id WHERE ar.organization_id=$1",
        [user.id]
      );
      const row = result.rows[0],
        org = db.organizations?.[user.id],
        tariff = db.tariffs?.[org?.tariffId],
        period = Number(u.searchParams.get("periodMonths") || row?.period_months || 1),
        prices = row?.period_prices || tariff?.periodPrices || {},
        price = Number(prices[String(period)] || 0);
      return send(res, 200, {
        enabled: !!row?.enabled,
        periodMonths: period,
        nextChargeAt: row?.next_charge_at || null,
        status: row?.status || "disabled",
        lastPrice: row?.last_price === null || row?.last_price === undefined ? null : Number(row.last_price),
        currentPrice: price,
        tariffName: row?.tariff_name || tariff?.name || null,
        consentedAt: row?.consented_at || null
      });
    } catch (error) {
      console.error("Auto-renew settings read error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить настройки автопродления" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/organization/auto-renew") {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const input = await body(req),
        enabled = input.enabled === true;
      if (!enabled) {
        const pending = await pgStore.pool.query(
          "SELECT pending_order_id FROM organization_auto_renewals WHERE organization_id=$1",
          [user.id]
        );
        await pgStore.pool.query(
          "UPDATE organization_auto_renewals SET enabled=FALSE,status='disabled',next_charge_at=NULL,pending_order_id=NULL,updated_at=NOW() WHERE organization_id=$1",
          [user.id]
        );
        if (pending.rows[0]?.pending_order_id)
          await pgStore.pool.query(
            "UPDATE orders SET status='cancelled',updated_at=NOW() WHERE id=$1 AND status='pending' AND payment_type='auto_renew'",
            [pending.rows[0].pending_order_id]
          );
        return send(res, 200, {
          ok: true,
          enabled: false,
          message: "Автопродление отключено. Текущий оплаченный период сохраняется."
        });
      }
      const org = db.organizations?.[user.id],
        tariff = db.tariffs?.[org?.tariffId];
      if (
        !org ||
        org.accessType === "free" ||
        org.accessType === "trial" ||
        !org.accessExpiresAt ||
        new Date(org.accessExpiresAt).getTime() <= Date.now()
      )
        return send(res, 409, { error: "Автопродление можно включить только для действующего оплаченного тарифа" });
      const periodMonths = normalizeRenewalPeriod(input.periodMonths);
      if (!tariff || tariff.status !== "active")
        return send(res, 409, { error: "Текущий тариф недоступен для автопродления" });
      const price = renewalPrice(tariff.periodPrices || { "1": tariff.monthlyPrice }, periodMonths),
        consentedAt = new Date().toISOString();
      await pgStore.pool.query(
        "INSERT INTO organization_auto_renewals(organization_id,tariff_id,period_months,enabled,status,next_charge_at,last_price,consented_at,consented_by,pending_order_id,updated_at) VALUES($1,$2,$3,TRUE,'active',$4,$5,$6,$7,NULL,NOW()) ON CONFLICT(organization_id) DO UPDATE SET tariff_id=EXCLUDED.tariff_id,period_months=EXCLUDED.period_months,enabled=TRUE,status='active',next_charge_at=EXCLUDED.next_charge_at,last_price=EXCLUDED.last_price,consented_at=EXCLUDED.consented_at,consented_by=EXCLUDED.consented_by,pending_order_id=NULL,updated_at=NOW()",
        [user.id, org.tariffId, periodMonths, org.accessExpiresAt, price, consentedAt, user.id]
      );
      await recordSystemEvent(
        user.id,
        "auto_renew_enabled",
        "Администратор организации включил автопродление",
        { tariffId: org.tariffId, periodMonths, amount: price, nextChargeAt: org.accessExpiresAt },
        "auto-renew-enabled:" + user.id + ":" + consentedAt,
        user.id
      );
      return send(res, 200, {
        ok: true,
        enabled: true,
        periodMonths,
        nextChargeAt: org.accessExpiresAt,
        currentPrice: price,
        message: "Согласие на автопродление сохранено. Реальные списания пока не подключены."
      });
    } catch (error) {
      console.error("Auto-renew settings update error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось сохранить настройки автопродления" });
    }
  }

  if (req.method === "GET" && u.pathname === "/api/organization/tariff-change") {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const org = ensureOrganization(db, user.id, orgSettingsFor(db, user)),
        current = db.tariffs?.[org.tariffId] || null;
      const tariffsResult = await pgStore.pool.query(
        "SELECT id,name,period_prices,user_limit,available_templates,analytics_level,crm_enabled,status FROM tariffs WHERE status='active' AND publish_on_site=TRUE ORDER BY name"
      );
      const tariffs = tariffsResult.rows.map((row) => ({
        id: row.id,
        name: row.name,
        periodPrices: row.period_prices || {},
        userLimit: row.user_limit,
        availableTemplates: row.available_templates || [],
        analyticsLevel: row.analytics_level,
        crmEnabled: row.crm_enabled === true,
        status: row.status
      }));
      const pendingResult = await pgStore.pool.query(
        "SELECT id,tariff_id,period_months,amount,status,snapshot,created_at FROM orders WHERE organization_id=$1 AND status='pending' AND snapshot->>'orderPurpose' IN ('tariff_upgrade','tariff_downgrade') ORDER BY created_at DESC LIMIT 1",
        [user.id]
      );
      const scheduledResult = await pgStore.pool.query(
        "SELECT new_tariff_id,effective_at FROM organization_tariff_changes WHERE organization_id=$1",
        [user.id]
      );
      const paidResult = await pgStore.pool.query(
        "SELECT period_months FROM orders WHERE organization_id=$1 AND status='paid' AND access_starts_at IS NOT NULL AND access_expires_at IS NOT NULL ORDER BY paid_at DESC LIMIT 1",
        [user.id]
      );
      const period = Number(paidResult.rows[0]?.period_months || org.paidPeriodMonths || 1);
      const pending = pendingResult.rows[0] || null;
      return send(res, 200, {
        currentTariffId: org.tariffId || null,
        currentTariff: current
          ? {
              id: current.id,
              name: current.name,
              userLimit: current.userLimit,
              periodPrices: current.periodPrices || {}
            }
          : null,
        accessType: org.accessType || null,
        accessExpiresAt: org.accessExpiresAt || null,
        periodMonths: period,
        tariffs,
        pendingOrder: pending
          ? {
              id: pending.id,
              tariffId: pending.tariff_id,
              tariffName: pending.snapshot?.tariffName || null,
              periodMonths: Number(pending.period_months),
              amount: Number(pending.amount),
              status: pending.status,
              orderPurpose: pending.snapshot?.orderPurpose,
              createdAt: pending.created_at
            }
          : null,
        scheduledChange: scheduledResult.rows[0]
          ? { tariffId: scheduledResult.rows[0].new_tariff_id, effectiveAt: scheduledResult.rows[0].effective_at }
          : null
      });
    } catch (error) {
      console.error("Organization tariff options error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить доступные тарифы" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/organization/tariff-change") {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const input = await body(req),
        orgId = user.id,
        admin = user,
        org = ensureOrganization(db, orgId, orgSettingsFor(db, admin)),
        targetId = String(input.tariffId || ""),
        target = db.tariffs?.[targetId],
        currentId = org.tariffId || null,
        current = db.tariffs?.[currentId];
      const existingSchedule = await pgStore.pool.query(
        "SELECT new_tariff_id,effective_at FROM organization_tariff_changes WHERE organization_id=$1",
        [orgId]
      );
      if (existingSchedule.rowCount)
        return send(res, 409, {
          error: "Для организации уже запланирована смена тарифа. Дождитесь её применения или обратитесь к Создателю."
        });
      if (!target || target.status !== "active") return send(res, 400, { error: "Выберите действующий тариф" });
      if (!current || currentId === targetId) return send(res, 400, { error: "Выберите тариф, отличный от текущего" });
      const expiresAt = org.accessExpiresAt ? new Date(org.accessExpiresAt) : null;
      if (org.accessType === "trial" || org.accessType === "free") {
        org.tariffId = targetId;
        await pgStore.pool.query("DELETE FROM organization_tariff_changes WHERE organization_id=$1", [orgId]);
        await recordTariffAssignment(
          orgId,
          currentId,
          targetId,
          user.id,
          "Смена тарифа без доплаты в бесплатный период",
          org.accessExpiresAt || null
        );
        write(db);
        await pgStore.pool.query(
          "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,'tariff_changed_free','Тариф изменён', $3,$4::jsonb)",
          [
            crypto.randomBytes(12).toString("hex"),
            orgId,
            "В бесплатный период тариф изменён на «" + target.name + "».",
            JSON.stringify({ previousTariffId: currentId, newTariffId: targetId })
          ]
        );
        return send(res, 200, { ok: true, mode: "immediate_free", tariffId: targetId, tariffName: target.name });
      }
      if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())
        return send(res, 400, { error: "Для смены оплаченного тарифа требуется действующий срок доступа" });
      const paid = await pgStore.pool.query(
        "SELECT period_months,access_starts_at,access_expires_at FROM orders WHERE organization_id=$1 AND status='paid' AND access_starts_at IS NOT NULL AND access_expires_at IS NOT NULL ORDER BY paid_at DESC LIMIT 1",
        [orgId]
      );
      let period, startsAt, paidExpiresAt;
      if (paid.rowCount) {
        period = Number(paid.rows[0].period_months);
        startsAt = paid.rows[0].access_starts_at;
        paidExpiresAt = paid.rows[0].access_expires_at;
      } else {
        period = Number(org.paidPeriodMonths || input.periodMonths);
        if (![1, 3, 6, 12].includes(period))
          return send(res, 400, {
            error: "Не удалось определить оплаченный период организации. Обратитесь к Создателю."
          });
        paidExpiresAt = org.accessExpiresAt;
        startsAt = org.accessStartsAt || subtractCalendarMonths(paidExpiresAt, period);
      }
      if (![1, 3, 6, 12].includes(period))
        return send(res, 400, { error: "Для смены тарифа не удалось определить оплаченный период" });
      const oldPrice = Number(current.periodPrices?.[String(period)] || 0),
        newPrice = Number(target.periodPrices?.[String(period)] || 0);
      let amount = 0,
        mode = "",
        orderPurpose = "",
        calculation = null,
        accessStartsAt = startsAt,
        accessExpiresAt = paidExpiresAt;
      if (Number(target.userLimit) < Number(current.userLimit)) {
        mode = "downgrade_payment_required";
        orderPurpose = "tariff_downgrade";
        amount = newPrice;
        accessStartsAt = expiresAt.toISOString();
        accessExpiresAt = addCalendarMonths(accessStartsAt, period);
      } else if (newPrice > oldPrice) {
        mode = "upgrade_payment_required";
        orderPurpose = "tariff_upgrade";
        const { calculateUpgrade } = require("./tariff-change");
        calculation = calculateUpgrade({
          oldTariff: current,
          newTariff: target,
          periodMonths: period,
          startsAt,
          expiresAt: paidExpiresAt
        });
        amount = Number(calculation.amount) || 0;
      } else {
        return send(res, 400, {
          error:
            "Выбранный тариф не является повышением или понижением относительно текущего. Выберите тариф с другим лимитом пользователей или более высокой стоимостью."
        });
      }
      if (!Number.isFinite(amount) || amount <= 0)
        return send(res, 400, { error: "Стоимость выбранного тарифа для этого периода не настроена" });
      const email = String(orgSettingsFor(db, admin).email || admin.username || "")
        .trim()
        .toLowerCase();
      if (!isValidEmail(email))
        return send(res, 400, { error: "Укажите корректный Email организации в настройках кабинета" });
      const orderId = "order_" + crypto.randomBytes(12).toString("hex"),
        key =
          "tariff-change:" +
          orgId +
          ":" +
          currentId +
          ":" +
          targetId +
          ":" +
          period +
          ":" +
          Math.floor(Date.now() / 60000);
      const effectiveAt = orderPurpose === "tariff_downgrade" ? expiresAt.toISOString() : null;
      const snapshot = {
        schemaVersion: 2,
        tariffId: targetId,
        tariffName: target.name,
        periodMonths: period,
        amount,
        paymentType: "one_time",
        orderPurpose,
        organizationId: orgId,
        previousTariffId: currentId,
        userLimit: target.userLimit,
        availableTemplates: target.availableTemplates || [],
        analyticsLevel: target.analyticsLevel,
        effectiveAt,
        proration: calculation,
        snapshotAt: new Date().toISOString()
      };
      const inserted = await pgStore.pool.query(
        "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id,access_starts_at,access_expires_at) VALUES($1,$2,$3,$4,$5,'one_time',$6,'pending',$7::jsonb,$8,$9,$10) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id",
        [
          orderId,
          key,
          email,
          targetId,
          period,
          amount,
          JSON.stringify(snapshot),
          orgId,
          accessStartsAt,
          accessExpiresAt
        ]
      );
      if (!inserted.rowCount)
        return send(res, 409, { error: "Заказ на выбранную смену тарифа уже создан. Обновите страницу кабинета." });
      await pgStore.pool.query(
        "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment) VALUES($1,$2,NULL,'pending','organization_tariff_change',$3)",
        [
          crypto.randomBytes(12).toString("hex"),
          orderId,
          orderPurpose === "tariff_downgrade" ? "Создан заказ на понижение тарифа" : "Создан заказ на повышение тарифа"
        ]
      );
      const title = "Создан заказ на смену тарифа",
        noticeBody =
          "Заказ №" +
          orderId +
          " на тариф «" +
          target.name +
          "» создан. Сумма: " +
          amount.toLocaleString("ru-RU") +
          " ₽. " +
          (orderPurpose === "tariff_downgrade"
            ? "Понижение будет применено после окончания текущего оплаченного периода при подтверждении оплаты."
            : "После подтверждения оплаты будет применён новый тариф.");
      await pgStore.pool.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,'tariff_change_order_created',$3,$4,$5::jsonb)",
        [
          crypto.randomBytes(12).toString("hex"),
          orgId,
          title,
          noticeBody,
          JSON.stringify({
            orderId,
            tariffId: targetId,
            tariffName: target.name,
            previousTariffId: currentId,
            amount,
            periodMonths: period,
            orderPurpose,
            effectiveAt
          })
        ]
      );
      await recordSystemEvent(
        orgId,
        "tariff_change_order_created",
        title,
        {
          orderId,
          previousTariffId: currentId,
          newTariffId: targetId,
          amount,
          periodMonths: period,
          orderPurpose,
          effectiveAt
        },
        "tariff-change-order:" + orderId,
        user.id
      );
      return send(res, 201, {
        ok: true,
        mode,
        orderId,
        amount,
        tariffName: target.name,
        periodMonths: period,
        effectiveAt,
        calculation
      });
    } catch (error) {
      console.error("Admin tariff change error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось создать заказ на смену тарифа" });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/organization") {
    const user = requireAdmin(req, res);
    if (!user) return;
    const adminId = orgIdFor(user),
      userCount = organizationUserCount(db, adminId),
      userLimit = organizationUserLimit(db, adminId);
    return send(res, 200, {
      ...orgSettingsFor(db, user),
      userUsage: {
        userCount,
        userLimit,
        unlimited: userLimit === null,
        remaining: userLimit === null ? null : Math.max(0, userLimit - userCount),
        overLimit: userLimit !== null && userCount > userLimit
      }
    });
  }
  if (req.method === "POST" && u.pathname === "/api/organization") {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const input = await body(req);
      const settings = validSettings(input, organizationKeys, orgSettingsFor(db, user));
      organizationBoolKeys.forEach((k) => (settings[k] = !!input[k]));
      const org = ensureOrganization(db, user.id, settings);
      org.settings = settings;
      db.organization = settings;
      write(db);
      return send(res, 200, { ok: true, settings });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/public/settings") {
    const id = u.searchParams.get("collectionId"),
      item = db.collections?.[id];
    if (!item) return send(res, 404, { error: "Подборка не найдена" });
    return send(res, 200, publicSettings(db, item));
  }
  if (req.method === "GET" && u.pathname === "/api/clients") {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Раздел доступен Менеджеру и Администратору" });
    const adminId = user.role === "admin" ? user.id : user.adminId;
    const clients = Object.values(db.clients || {})
      .filter((x) => x.adminId === adminId)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return send(
      res,
      200,
      clients.map((x) => ({ id: x.id, name: x.name, phone: x.phone, email: x.email, createdAt: x.createdAt }))
    );
  }
  if (req.method === "POST" && u.pathname === "/api/clients") {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Раздел доступен Менеджеру и Администратору" });
    try {
      const input = await body(req),
        name = String(input.name || "")
          .trim()
          .slice(0, 150),
        phone = String(input.phone || "")
          .trim()
          .slice(0, 80),
        email = String(input.email || "")
          .trim()
          .slice(0, 150);
      if (!name && !phone && !email)
        return send(res, 400, { error: "Заполните хотя бы одно поле: имя, телефон или Email" });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return send(res, 400, { error: "Проверьте Email клиента" });
      const adminId = user.role === "admin" ? user.id : user.adminId;
      if (!adminId || !db.users?.[adminId] || db.users[adminId].role !== "admin")
        return send(res, 400, { error: "Не удалось определить организацию клиента" });
      db.clients = db.clients || {};
      const id = "client_" + crypto.randomBytes(12).toString("hex"),
        client = { id, adminId, name, phone, email, createdBy: user.id, createdAt: new Date().toISOString() };
      db.clients[id] = client;
      write(db);
      return send(res, 201, { id, name, phone, email, createdAt: client.createdAt });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "PATCH" && u.pathname.startsWith("/api/clients/")) {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Раздел доступен Менеджеру и Администратору" });
    const clientId = decodeURIComponent(u.pathname.split("/").pop()),
      client = db.clients?.[clientId];
    if (!client) return send(res, 404, { error: "Клиент не найден" });
    const adminId = user.role === "admin" ? user.id : user.adminId;
    if (client.adminId !== adminId) return send(res, 403, { error: "Нет доступа к этому клиенту" });
    try {
      const input = await body(req);
      if (input.collectionId) {
        const collection = db.collections?.[String(input.collectionId)];
        if (!collection || collection.clientId !== clientId || !collectionOwnerAllowed(user, collection))
          return send(res, 403, { error: "Клиент не связан с доступной вам подборкой" });
      }
      const name = Object.prototype.hasOwnProperty.call(input, "name")
        ? String(input.name || "")
            .trim()
            .slice(0, 150)
        : client.name || "";
      const phone = Object.prototype.hasOwnProperty.call(input, "phone")
        ? String(input.phone || "")
            .trim()
            .slice(0, 80)
        : client.phone || "";
      const email = Object.prototype.hasOwnProperty.call(input, "email")
        ? String(input.email || "")
            .trim()
            .slice(0, 150)
        : client.email || "";
      if (!name && !phone && !email)
        return send(res, 400, { error: "Заполните хотя бы одно поле: имя, телефон или Email" });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return send(res, 400, { error: "Проверьте Email клиента" });
      client.name = name;
      client.phone = phone;
      client.email = email;
      client.updatedAt = new Date().toISOString();
      write(db);
      await pendingDbWrite;
      return send(res, 200, {
        id: client.id,
        name: client.name,
        phone: client.phone,
        email: client.email,
        updatedAt: client.updatedAt
      });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "DELETE" && u.pathname.startsWith("/api/clients/")) {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Раздел доступен Менеджеру и Администратору" });
    const clientId = decodeURIComponent(u.pathname.split("/").pop()),
      client = db.clients?.[clientId];
    if (!client) return send(res, 404, { error: "Клиент не найден" });
    const adminId = user.role === "admin" ? user.id : user.adminId;
    if (client.adminId !== adminId) return send(res, 403, { error: "Нет доступа к этому клиенту" });
    const history = await pgStore.pool.query(
      `SELECT EXISTS(
      SELECT 1 FROM crm_deals WHERE client_id=$1 AND organization_id=$2
      UNION ALL SELECT 1 FROM crm_tasks WHERE client_id=$1 AND organization_id=$2
      UNION ALL SELECT 1 FROM crm_events WHERE client_id=$1 AND organization_id=$2
      UNION ALL SELECT 1 FROM crm_deal_collections WHERE client_id=$1 AND organization_id=$2
      UNION ALL SELECT 1 FROM analytics_shares WHERE client_id=$1 AND organization_id=$2
    ) AS present`,
      [clientId, adminId]
    );
    if (history.rows[0]?.present) {
      if (user.role !== "admin")
        return send(res, 403, { error: "Архивировать клиента с историей может только Администратор" });
      const tx = await pgStore.pool.connect();
      try {
        await tx.query("BEGIN");
        await tx.query(
          `INSERT INTO crm_client_profiles(id,organization_id,client_id,archived_at)
      VALUES($1,$2,$3,NOW())
      ON CONFLICT(client_id) DO UPDATE SET archived_at=COALESCE(crm_client_profiles.archived_at,NOW()),version=crm_client_profiles.version+1,updated_at=NOW()`,
          ["crm_profile_" + crypto.randomBytes(12).toString("hex"), adminId, clientId]
        );
        await tx.query(
          "INSERT INTO crm_events(id,organization_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,'client_archived',$4,'user',$5::jsonb)",
          [
            "crm_event_" + crypto.randomBytes(12).toString("hex"),
            adminId,
            clientId,
            user.id,
            JSON.stringify({ reason: "legacy_client_delete" })
          ]
        );
        await tx.query("COMMIT");
        return send(res, 200, { ok: true, id: clientId, archived: true });
      } catch (error) {
        await tx.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        tx.release();
      }
    }
    for (const collection of Object.values(db.collections || {})) {
      if (collection.clientId === clientId) {
        collection.clientId = null;
        collection.updatedAt = new Date().toISOString();
      }
    }
    for (const share of Object.values(db.analyticsShares || {})) {
      if (share.clientId === clientId) share.clientId = null;
    }
    delete db.clients[clientId];
    write(db);
    return send(res, 200, { ok: true, id: clientId, archived: false });
  }
  if (req.method === "POST" && /^\/api\/collections\/[^/]+\/shares$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const collectionId = decodeURIComponent(u.pathname.split("/")[3]),
        item = db.collections?.[collectionId];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db))
        return send(res, 403, { error: "Нет прав на создание ссылки для этой подборки" });
      const client = db.clients?.[item.clientId];
      if (!client || client.adminId !== (item.adminId || user.adminId || user.id))
        return send(res, 400, { error: "У подборки должен быть привязанный клиент" });
      const input = await body(req),
        source = String(input.source || "");
      if (!["telegram", "whatsapp", "max", "vk", "email"].includes(source))
        return send(res, 400, { error: "Неизвестный канал отправки" });
      const token = crypto.randomBytes(24).toString("hex"),
        owner = db.users?.[item.ownerId],
        shareId = "share_" + crypto.randomBytes(12).toString("hex");
      const share = {
        id: shareId,
        tokenHash: analyticsTokenHash(token),
        collectionId,
        clientId: item.clientId,
        managerId: owner?.role === "manager" ? owner.id : item.managerId || null,
        ownerId: item.ownerId,
        actorUserId: user.id,
        adminId: item.adminId,
        organizationId: collectionOrganizationId(db, item),
        source,
        createdAt: new Date().toISOString()
      };
      db.analyticsShares = db.analyticsShares || {};
      db.analyticsShares[shareId] = share;
      recordAnalyticsEvent(db, share, "share_created");
      write(db);
      if (share.clientId && share.organizationId) {
        try {
          await pendingDbWrite;
          const shareAdmin = Object.values(db.users || {}).find(
            (x) => x.role === "admin" && orgIdFor(x) === share.organizationId
          );
          const crmAccess = shareAdmin ? crmAccessState(read(), shareAdmin, { hasCrmData: true }) : null;
          if (crmAccess?.allowed && crmAccess.canWrite) {
            await recordCollectionSent(pgStore.pool, {
              organizationId: share.organizationId,
              clientId: share.clientId,
              shareId,
              collectionId,
              title: item.title,
              actorId: user.id,
              channel: source,
              managerId: owner?.role === "manager" ? owner.id : null
            });
          }
        } catch (crmError) {
          console.error("CRM collection link event error:", crmError.message);
        }
      }
      return send(res, 201, {
        id: shareId,
        source,
        trackingUrl: `${PUBLIC_URL}/s/${token}`,
        createdAt: share.createdAt
      });
    } catch (e) {
      return send(res, 400, { error: e.message || "Не удалось создать отслеживаемую ссылку" });
    }
  }
  if (req.method === "POST" && /^\/api\/collections\/[^/]+\/email$/.test(u.pathname)) {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const id = decodeURIComponent(u.pathname.split("/")[3]),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db))
        return send(res, 403, { error: "Нет прав на отправку этой подборки" });
      const input = await body(req),
        to = String(input.to || "").trim(),
        subject = String(input.subject || "")
          .trim()
          .slice(0, 200);
      let html = String(input.html || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
        return send(res, 400, { error: "Укажите корректный Email получателя" });
      if (!subject) return send(res, 400, { error: "Укажите тему письма" });
      if (!html || html.length > 8000000)
        return send(res, 400, { error: "Письмо пустое или слишком большое (максимум 8 МБ)" });
      const transport = resetMailTransport("offers");
      // Compact the editor-generated computed CSS before transport.
      html = compactEmailHtmlStyles(html);
      html = html.replace(/>\s+</g, "><").replace(/<!--[\s\S]*?-->/g, "");
      // Host inline editor images as public HTTPS files instead of attaching
      // base64/MIME parts. This keeps the .eml small; recipients load images
      // from the application's HTTPS domain.
      const emailImageDir = path.join(__dirname, "public", "email-images");
      fs.mkdirSync(emailImageDir, { recursive: true });
      let imageIndex = 0;
      html = html.replace(
        /\bsrc\s*=\s*(["'])\s*data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\r\n]+)\s*\1/gi,
        (match, quote, type, data) => {
          const bytes = Buffer.from(data.replace(/\\s+/g, ""), "base64");
          if (!bytes.length || bytes.length > 5 * 1024 * 1024) return 'src="#"';
          const ext = type === "jpeg" ? "jpg" : type;
          const filename = `email-${Date.now()}-${crypto.randomBytes(12).toString("hex")}-${++imageIndex}.${ext}`;
          fs.writeFileSync(path.join(emailImageDir, filename), bytes, { flag: "wx" });
          return `src="${PUBLIC_URL}/email-images/${filename}"`;
        }
      );
      // Aggregator photos remain HTTPS URLs in the HTML, not email attachments.
      html = html
        .replace(
          /<\s*(script|iframe|object|embed|form|input|button|textarea|video|audio)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
          ""
        )
        .replace(/<\s*(script|iframe|object|embed|form|input|button|textarea|video|audio)[^>]*\/?\s*>/gi, "");
      html = html
        .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/(href|src)\s*=\s*(["'])\s*(javascript:|vbscript:)[\s\S]*?\2/gi, '$1="#"');
      const client = db.clients?.[item.clientId];
      if (!client) return send(res, 400, { error: "У подборки должен быть привязанный клиент" });
      const adminId = user.role === "admin" ? user.id : user.adminId,
        admin = db.users?.[adminId],
        settings = admin ? orgSettingsFor(db, admin) : { ...defaultOrganization, ...(db.organization || {}) };
      const organizationEmail = String(settings.email || "").trim(),
        sameEmail = (a, b) =>
          String(a || "")
            .trim()
            .toLowerCase() ===
          String(b || "")
            .trim()
            .toLowerCase();
      const organizationRecipient = !!organizationEmail && sameEmail(to, organizationEmail),
        sendOrganizationCopy = !!settings.emailCollectionBcc && !!organizationEmail && !organizationRecipient;
      const organizationCopyHtml = html;
      const token = organizationRecipient ? null : crypto.randomBytes(24).toString("hex"),
        trackingUrl = token ? PUBLIC_URL + "/s/" + token : null,
        owner = db.users?.[item.ownerId],
        shareId = token ? "share_" + crypto.randomBytes(12).toString("hex") : null;
      const pendingShare = token
        ? {
            id: shareId,
            tokenHash: analyticsTokenHash(token),
            collectionId: id,
            clientId: item.clientId,
            managerId: owner?.role === "manager" ? owner.id : item.managerId || null,
            ownerId: item.ownerId,
            actorUserId: user.id,
            adminId: item.adminId,
            organizationId: collectionOrganizationId(db, item),
            source: "email",
            createdAt: new Date().toISOString()
          }
        : null;
      if (token) {
        let bookingButtonIndex = 0;
        html = html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (match, attrs, inner) => {
          const label = inner
            .replace(/<[^>]*>/g, " ")
            .replace(/&nbsp;/gi, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (!/забронировать/i.test(label)) return match;
          const hrefMatch = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i),
            originalHref = hrefMatch ? hrefMatch[2] : "";
          const indexMatch = originalHref.match(/[?&]offerIndex=(\d+)/i),
            offerIndex = indexMatch ? Number(indexMatch[1]) : bookingButtonIndex;
          bookingButtonIndex = Math.max(bookingButtonIndex + 1, offerIndex + 1);
          const tracked = trackingUrl + "?booking=1&offerIndex=" + encodeURIComponent(offerIndex);
          if (hrefMatch) return "<a" + attrs.replace(hrefMatch[0], 'href="' + tracked + '"') + ">" + inner + "</a>";
          return '<a href="' + tracked + '"' + attrs + ">" + inner + "</a>";
        });
        html +=
          '<img src="' +
          PUBLIC_URL +
          "/t/p/" +
          token +
          '.gif" width="1" height="1" alt="" style="display:none!important;width:1px;height:1px;border:0">';
      }
      const from = mailFrom("offers"),
        replyTo = organizationEmail || undefined;
      const plainFromHtml = (source) =>
        source
          .replace(/<\/\s*(p|div|tr|h[1-6])\s*>/gi, "\n")
          .replace(/<br\s*\/?\s*>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/\s{2,}/g, " ")
          .trim();
      const text = plainFromHtml(html);
      const info = await transport.sendMail({ from, to, subject, html, text, replyTo });
      if (pendingShare) {
        db.analyticsShares = db.analyticsShares || {};
        db.analyticsShares[shareId] = pendingShare;
        recordAnalyticsEvent(db, pendingShare, "share_created");
        recordAnalyticsEvent(db, pendingShare, "email_sent");
        write(db);
        if (pendingShare.clientId && pendingShare.organizationId) {
          try {
            await pendingDbWrite;
            const crmData = await pgStore.pool.query(
              "SELECT EXISTS(SELECT 1 FROM crm_deals WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_tasks WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_client_profiles WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_payment_plans WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_payments WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_deal_collections WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_events WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_inbox WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_drafts WHERE organization_id=$1 UNION ALL SELECT 1 FROM crm_settings WHERE organization_id=$1) AS present",
              [pendingShare.organizationId]
            );
            const crmAccess = crmAccessState(read(), admin, { hasCrmData: crmData.rows[0]?.present === true });
            if (crmAccess.allowed && crmAccess.canWrite) {
              await recordCollectionSent(pgStore.pool, {
                organizationId: pendingShare.organizationId,
                clientId: pendingShare.clientId,
                shareId,
                collectionId: id,
                title: item.title,
                actorId: user.id,
                recipient: to,
                channel: "email",
                managerId: db.users?.[item.ownerId]?.role === "manager" ? item.ownerId : null
              });
            }
          } catch (crmError) {
            console.error("CRM collection sent event error:", crmError.message);
          }
        }
      }
      let organizationCopySent = true;
      if (sendOrganizationCopy) {
        try {
          await transport.sendMail({
            from,
            to: organizationEmail,
            subject,
            html: organizationCopyHtml,
            text: plainFromHtml(organizationCopyHtml),
            replyTo
          });
        } catch (copyError) {
          organizationCopySent = false;
          console.error("Organization copy email error:", copyError.code || "", copyError.message);
        }
      }
      return send(res, 200, {
        ok: true,
        messageId: info.messageId,
        accepted: info.accepted,
        analyticsSkipped: organizationRecipient,
        organizationCopySent,
        warning: organizationCopySent
          ? undefined
          : "Письмо туристу отправлено, но копию организации отправить не удалось."
      });
    } catch (e) {
      console.error("Collection email error:", e.code || "", e.message);
      return send(res, 502, {
        error:
          e.code === "EAUTH"
            ? "SMTP не принял логин или пароль. Проверьте SMTP_OFFERS_USER и SMTP_OFFERS_PASS (или старые SMTP_USER и SMTP_PASS)."
            : e.code === "ETIMEDOUT" || e.code === "ECONNECTION"
              ? "Не удалось подключиться к SMTP-серверу. Проверьте SMTP_OFFERS_HOST, порт и TLS."
              : e.message || "Не удалось отправить письмо"
      });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/booking-request") {
    try {
      const input = await body(req),
        collectionId = String(input.collectionId || "")
          .trim()
          .slice(0, 100),
        offerIndex = Number(input.offerIndex),
        name = String(input.name || "")
          .trim()
          .slice(0, 150),
        phone = String(input.phone || "")
          .trim()
          .slice(0, 40),
        email = String(input.email || "")
          .trim()
          .slice(0, 150),
        privacyConsent = input.privacyConsent === true;
      if (!collectionId) return send(res, 400, { error: "Не указана подборка" });
      if (!Number.isInteger(offerIndex) || offerIndex < 0) return send(res, 400, { error: "Не выбран вариант" });
      if (name.length < 2) return send(res, 400, { error: "Укажите имя" });
      if (!phone && !email) return send(res, 400, { error: "Укажите телефон или Email для связи" });
      if (phone && phone.replace(/[^0-9]/g, "").length < 5)
        return send(res, 400, { error: "Укажите корректный телефон" });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return send(res, 400, { error: "Укажите корректный Email" });
      if (!privacyConsent)
        return send(res, 400, {
          error: "Для отправки запроса необходимо подтвердить согласие с Политикой обработки персональных данных"
        });
      const item = db.collections?.[collectionId];
      if (!item) return send(res, 404, { error: "Подборка не найдена или ссылка устарела" });
      const offer = item.offers?.[offerIndex];
      if (!offer) return send(res, 404, { error: "Выбранный вариант не найден" });
      const suppliedShareToken = String(input.token || input.shareToken || "").trim();
      const suppliedShare = suppliedShareToken ? findAnalyticsShare(db, suppliedShareToken) : null;
      if (suppliedShareToken && (!suppliedShare || suppliedShare.collectionId !== collectionId))
        return send(res, 404, { error: "Ссылка на подборку недействительна или устарела" });
      const adminId = item.adminId || item.organizationId || db.users?.[item.ownerId]?.adminId,
        admin = db.users?.[adminId];
      if (!admin || admin.role !== "admin")
        return send(res, 400, { error: "Не удалось определить организацию подборки" });
      const organization = orgSettingsFor(db, admin),
        to = String(organization.email || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
        return send(res, 400, { error: "У организации не указан корректный Email. Обратитесь к менеджеру" });
      const client = db.clients?.[item.clientId] || {},
        owner = db.users?.[item.ownerId];
      const manager =
        owner?.role === "manager"
          ? owner
          : owner?.role === "admin"
            ? owner
            : item.managerId
              ? Object.values(db.users || {}).find((x) => x.managerId === item.managerId && x.role === "manager")
              : admin;
      const managerName = manager ? manager.name || manager.username || "Администратор" : "Администратор";
      const val = (v) => String(v ?? "").trim() || "Не указано";
      const guestParts = [];
      if (offer.adults) guestParts.push(val(offer.adults) + " взрослых");
      const childCount = Number(offer.children || 0);
      if (childCount > 0) {
        const mod10 = childCount % 10,
          mod100 = childCount % 100;
        const childNoun =
          mod10 === 1 && mod100 !== 11
            ? "ребёнок"
            : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)
              ? "ребёнка"
              : "детей";
        const childAges = Array.isArray(offer.childAges)
          ? offer.childAges.map((x) => String(x ?? "").trim()).filter(Boolean)
          : [];
        guestParts.push(childCount + " " + childNoun + (childAges.length ? " (" + childAges.join(", ") + ")" : ""));
      }
      const guests = guestParts.join(" · ") || "Не указано";
      const booking = [
        ["Объект", val(offer.hotel || offer.name)],
        ["Адрес", val(offer.address || offer.location)],
        ["Дата заезда", val(offer.date)],
        ["Количество ночей", offer.nights ? val(offer.nights) + " ночей" : "Не указано"],
        ["Состав гостей", guests],
        ["Номер", val(offer.room)],
        ["Питание", val(offer.meal)],
        ["Цена", val(offer.price)]
      ];
      const escHtml = (v) =>
        String(v ?? "").replace(
          /[&<>"']/g,
          (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
        );
      const table = (rows) =>
        rows
          .map(
            ([label, value]) =>
              '<tr><td style="padding:9px 12px;color:#68788c;border-bottom:1px solid #e7edf4;width:38%">' +
              escHtml(label) +
              '</td><td style="padding:9px 12px;font-weight:600;border-bottom:1px solid #e7edf4">' +
              escHtml(value) +
              "</td></tr>"
          )
          .join("");
      const consentId = "consent_" + crypto.randomBytes(12).toString("hex"),
        consentedAt = new Date().toISOString();
      const contactRows = [
        ["Имя", name],
        ["Телефон", phone || "Не указан"],
        ["Email", email || "Не указан"],
        ["Согласие на обработку персональных данных", "Подтверждено"],
        ["Дата и время согласия", consentedAt]
      ];
      const html =
        '<div style="font-family:Arial,sans-serif;color:#20344d;max-width:700px;margin:auto"><h2 style="color:#1769b2">Новый запрос на бронирование</h2><p>Клиент оставил запрос со страницы обратной связи TourBoard.</p><h3>Подборка</h3><p><strong>' +
        escHtml(val(item.title)) +
        "</strong></p><p>Менеджер, который отправлял подборку: <strong>" +
        escHtml(managerName) +
        '</strong></p><h3>Выбранный вариант и данные бронирования</h3><table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">' +
        table(booking) +
        '</table><h3>Клиент в сервисе TourBoard</h3><table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">' +
        table([
          ["Имя", val(client.name)],
          ["Телефон", val(client.phone)],
          ["Почта", val(client.email)]
        ]) +
        '</table><h3>Контактные данные и согласие из запроса</h3><table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">' +
        table(contactRows) +
        '</table><p style="margin-top:24px;color:#78879a;font-size:12px">Письмо сформировано автоматически сервисом TourBoard.</p></div>';
      const plain =
        "Новый запрос на бронирование\n\nПодборка: " +
        val(item.title) +
        "\nМенеджер, который отправлял подборку: " +
        managerName +
        "\n\n" +
        booking.map(([k, v]) => k + ": " + v).join("\n") +
        "\n\nКлиент в сервисе TourBoard:\nИмя: " +
        val(client.name) +
        "\nТелефон: " +
        val(client.phone) +
        "\nПочта: " +
        val(client.email) +
        "\n\nКонтактные данные и согласие из запроса:\n" +
        contactRows.map(([k, v]) => k + ": " + v).join("\n");
      const requestId = String(input.requestId || req.headers["idempotency-key"] || crypto.randomUUID())
        .trim()
        .slice(0, 120);
      const requestDedupeKey = "booking-request:" + requestId;
      const existingInbox = await pgStore.pool.query(
        "SELECT id,status FROM crm_inbox WHERE organization_id=$1 AND request_id=$2",
        [adminId, requestId]
      );
      if (existingInbox.rowCount)
        return send(res, 200, {
          ok: true,
          duplicate: true,
          requestId,
          status: existingInbox.rows[0].status,
          message: "Запрос уже зарегистрирован"
        });
      await pgStore.pool.query(
        "INSERT INTO booking_consents(id,organization_id,request_id,collection_id,offer_index,client_name,phone,email,privacy_consent,policy_version,policy_url,consented_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$10,$11) ON CONFLICT(organization_id,request_id) WHERE request_id IS NOT NULL DO NOTHING",
        [
          consentId,
          adminId,
          requestId,
          collectionId,
          offerIndex,
          name,
          phone || null,
          email || null,
          "2.0",
          "https://tourboard.online/privacy",
          consentedAt
        ]
      );
      const requestPayload = {
        requestId,
        collectionId,
        offerIndex,
        client: { name, phone, email },
        existingClientId: item.clientId || null,
        managerId: manager?.role === "manager" ? manager.id : null,
        offer: { ...offer, selectedOfferIndex: offerIndex, copiedAt: consentedAt },
        consent: { id: consentId, consentedAt, policyVersion: "2.0", policyUrl: "https://tourboard.online/privacy" },
        collectionTitle: item.title || ""
      };
      try {
        const access = crmAccessState(read(), admin, { hasCrmData: true });
        const inboxStatus = access.allowed && access.canWrite ? "pending" : "deferred";
        const shareToken = requestPayload.shareToken,
          share = shareToken ? findAnalyticsShare(db, shareToken) : null;
        const inboxInsert = await pgStore.pool.query(
          "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,share_id,payload,status,attempts,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,0,CASE WHEN $7='pending' THEN NOW() ELSE NULL END) ON CONFLICT(organization_id,request_id) DO NOTHING RETURNING id",
          [
            "crm_inbox_" + crypto.randomBytes(12).toString("hex"),
            adminId,
            requestId,
            requestDedupeKey,
            share?.id || null,
            JSON.stringify(requestPayload),
            inboxStatus
          ]
        );
        if (!inboxInsert.rowCount)
          return send(res, 200, { ok: true, duplicate: true, requestId, message: "Запрос уже зарегистрирован" });
      } catch (inboxError) {
        console.error("CRM inbox persistence error:", inboxError.message);
      }

      const transport = resetMailTransport("offers"),
        from = mailFrom("offers");
      const info = await transport.sendMail({
        from,
        to,
        subject: "Запрос на бронирование — " + val(item.title).slice(0, 120),
        html,
        text: plain,
        replyTo: to
      });
      return send(res, 200, { ok: true, message: "Запрос отправлен", messageId: info.messageId });
    } catch (e) {
      console.error("Booking request email error:", e.code || "", e.message);
      return send(res, 502, {
        error:
          e.code === "EAUTH"
            ? "SMTP не принял логин или пароль. Проверьте SMTP_OFFERS_USER и SMTP_OFFERS_PASS (или старые SMTP_USER и SMTP_PASS)."
            : e.code === "ETIMEDOUT" || e.code === "ECONNECTION"
              ? "Не удалось подключиться к SMTP-серверу. Проверьте SMTP_HOST, порт и TLS."
              : e.message || "Не удалось отправить запрос"
      });
    }
  }
  if (req.method === "GET" && u.pathname === "/api/collections") {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationId = orgIdFor(user.role === "admin" ? user : db.users?.[user.adminId] || user);
    const archived = u.searchParams.get("status") === "archived";
    const items = Object.values(db.collections || {})
      .filter(
        (x) =>
          (archived ? !!x.archivedAt : !x.archivedAt) &&
          (user.role === "creator" ||
            (collectionOrganizationId(db, x) === organizationId && (user.role === "admin" || x.ownerId === user.id)))
      )
      .sort((a, b) =>
        String(b.archivedAt || b.updatedAt || b.createdAt).localeCompare(
          String(a.archivedAt || a.updatedAt || a.createdAt)
        )
      );
    return send(
      res,
      200,
      items.map((item) => safeCollectionList(item, db))
    );
  }
  if (req.method === "POST" && u.pathname.startsWith("/api/collections/") && u.pathname.endsWith("/restore")) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = decodeURIComponent(u.pathname.split("/")[3] || ""),
      item = db.collections?.[id];
    if (!item) return send(res, 404, { error: "Подборка не найдена" });
    if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
    delete item.archivedAt;
    item.updatedAt = new Date().toISOString();
    write(db);
    return send(res, 200, { ok: true });
  }
  if (req.method === "DELETE" && u.pathname.startsWith("/api/collections/")) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = decodeURIComponent(u.pathname.split("/").pop()),
      item = db.collections[id];
    if (!item) return send(res, 404, { error: "Подборка не найдена" });
    if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
    delete db.collections[id];
    write(db);
    return send(res, 200, { ok: true });
  }
  if (req.method === "POST" && u.pathname === "/api/collections") {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const input = await body(req),
        id = crypto.randomBytes(6).toString("hex"),
        allowedTemplates = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium"];
      if (["admin", "manager"].includes(user.role) && !input.clientId)
        return send(res, 400, { error: "Выберите клиента для подборки" });
      const clientId = validateCollectionClient(db, user, input.clientId),
        organizationAdminId = user.role === "admin" ? user.id : user.adminId,
        allowedByTariff = organizationTemplates(db, organizationAdminId),
        requestedTemplate = String(input.template || "modern");
      if (allowedByTariff && !allowedByTariff.has(requestedTemplate))
        return send(res, 403, { error: "Выбранный шаблон не входит в ваш тариф" });
      const item = {
        id,
        title: String(input.title || "Моя подборка").slice(0, 150),
        clientId,
        template: allowedTemplates.includes(requestedTemplate) ? requestedTemplate : "modern",
        offers: Array.isArray(input.offers) ? input.offers : [],
        ownerId: user.id,
        adminId: user.role === "admin" ? user.id : user.adminId,
        organizationId: orgIdFor(user.role === "admin" ? user : db.users?.[user.adminId] || user),
        managerId: user.managerId || null,
        createdBy: user.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      db.collections = db.collections || {};
      db.collections[id] = item;
      write(db);
      const crm = await linkSavedCollectionToCrm(user, item);
      return send(res, 201, { id, url: `${PUBLIC_URL}/c/${id}`, collection: item, crm });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "GET" && u.pathname.startsWith("/api/collections/")) {
    const id = decodeURIComponent(u.pathname.split("/").pop()),
      item = db.collections?.[id];
    if (!item) return send(res, 404, { error: "Подборка не найдена" });
    const organizationId = collectionOrganizationId(db, item),
      admin = db.users?.[organizationId];
    const organization = admin?.role === "admin" ? orgSettingsFor(db, admin) : null;
    const allowedTemplates = organizationTemplates(db, organizationId);
    if (item.template === "tearoff") {
      item.template = "cards-scroll";
      write(db);
    }
    return send(res, 200, {
      ...item,
      availableTemplates: allowedTemplates ? [...allowedTemplates] : null,
      organizationLogo: String(organization?.logo || "").trim() || "/logo/tourboard-logo.png"
    });
  }
  if (req.method === "PATCH" && u.pathname.startsWith("/api/collections/") && u.pathname !== "/api/collections/") {
    const user = requireUser(req, res);
    if (!user) return;
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "Изменять шаблон могут Менеджер и Администратор" });
    const id = decodeURIComponent(u.pathname.split("/").pop()),
      item = db.collections?.[id];
    if (!item) return send(res, 404, { error: "Подборка не найдена" });
    if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
    try {
      const input = await body(req),
        allowedTemplates = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium"];
      if (!allowedTemplates.includes(input.template)) return send(res, 400, { error: "Неизвестный шаблон" });
      const organizationAdminId = user.role === "admin" ? user.id : user.adminId,
        allowedByTariff = organizationTemplates(db, organizationAdminId);
      if (allowedByTariff && !allowedByTariff.has(input.template) && input.template !== item.template)
        return send(res, 403, { error: "Этот шаблон недоступен по тарифу организации" });
      item.template = input.template;
      item.updatedAt = new Date().toISOString();
      write(db);
      return send(res, 200, { ok: true, template: item.template, updatedAt: item.updatedAt });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && u.pathname.startsWith("/api/collections/")) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = decodeURIComponent(u.pathname.split("/").pop());
    try {
      const input = await body(req),
        item = db.collections?.[id];
      if (!item) return send(res, 404, { error: "Подборка не найдена" });
      if (!collectionOwnerAllowed(user, item, db)) return send(res, 403, { error: "Нет прав на эту подборку" });
      delete item.archivedAt;
      item.title = String(input.title || item.title).slice(0, 150);
      if (Object.prototype.hasOwnProperty.call(input, "clientId")) {
        if (["admin", "manager"].includes(user.role) && !input.clientId)
          return send(res, 400, { error: "Выберите клиента для подборки" });
        item.clientId = validateCollectionClient(db, user, input.clientId);
      }
      const allowedTemplates = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium"];
      if (allowedTemplates.includes(input.template)) {
        const organizationAdminId = user.role === "admin" ? user.id : user.adminId,
          allowedByTariff = organizationTemplates(db, organizationAdminId);
        if (allowedByTariff && !allowedByTariff.has(input.template) && input.template !== item.template)
          return send(res, 403, { error: "Этот шаблон недоступен по тарифу организации" });
        item.template = input.template;
      }
      item.offers = Array.isArray(input.offers) ? input.offers : item.offers;
      item.updatedAt = new Date().toISOString();
      write(db);
      const crm = await linkSavedCollectionToCrm(user, item);
      return send(res, 200, { ...item, crm });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "GET" && u.pathname === "/crm") {
    const user = currentUser(req);
    if (!user) return sendPage(res, "login.html");
    if (!["admin", "manager"].includes(user.role))
      return send(res, 403, { error: "CRM доступна Администратору и Менеджеру" });
    return sendPage(res, "crm.html");
  }
  if (
    req.method === "GET" &&
    (u.pathname === "/cabinet" || u.pathname === "/edit" || u.pathname.startsWith("/edit/"))
  ) {
    const hasAdmin = Object.values(db.users || {}).some((x) => x.role === "admin"),
      user = currentUser(req);
    return sendPage(res, user ? "cabinet.html" : hasAdmin ? "login.html" : "setup.html");
  }
  if (req.method === "GET" && u.pathname === "/") return sendPage(res, "site.html", "/");

  if (req.method === "POST" && u.pathname === "/api/public/trial") {
    let client = null;
    try {
      const input = await body(req),
        email = normalizeTrialEmail(input.email);
      if (
        Object.values(db.users || {}).some(
          (item) =>
            String(item.username || "")
              .trim()
              .toLowerCase() === email
        )
      )
        return send(res, 409, {
          error: "Для этой почты уже существует учётная запись. Войдите в TourBoard или используйте другую почту."
        });
      const tariffResult = await pgStore.pool.query(
        "SELECT id,name,user_limit,available_templates,analytics_level FROM tariffs WHERE name='Агентство (Тестовый период)' AND status='active' ORDER BY updated_at DESC LIMIT 1"
      );
      if (!tariffResult.rowCount)
        return send(res, 503, {
          error: "Оформление тестового периода временно недоступно. Напишите нам на info@tourboard.online."
        });
      const tariffRow = tariffResult.rows[0],
        tariff = {
          id: tariffRow.id,
          name: tariffRow.name,
          userLimit: Number(tariffRow.user_limit),
          availableTemplates: tariffRow.available_templates || [],
          analyticsLevel: tariffRow.analytics_level
        };
      const settings = {
        ...defaultOrganization,
        companyName: "Моя организация",
        address: "",
        website: "",
        phone: "",
        telegram: "",
        whatsapp: "",
        max: "",
        vk: "",
        email,
        timeZone: DEFAULT_TIME_ZONE
      };
      const trial = createTrialPeriod(new Date(), settings.timeZone),
        id = "admin_" + crypto.randomBytes(12).toString("hex"),
        now = new Date().toISOString();
      const registry = await pgStore.pool.query(
        "INSERT INTO trial_registry(id,normalized_email,organization_id,first_trial_at,max_trial_days,payload) VALUES($1,$2,$3,$4,14,$5::jsonb) ON CONFLICT(normalized_email) DO NOTHING RETURNING id",
        [
          crypto.randomBytes(12).toString("hex"),
          email,
          id,
          trial.startedAt,
          JSON.stringify({
            initialDays: 7,
            maxDays: 14,
            originalExpiresAt: trial.expiresAt,
            expiresAt: trial.expiresAt,
            extendedDays: 0,
            source: "public_site"
          })
        ]
      );
      if (!registry.rowCount)
        return send(res, 409, {
          error: "Пробный период для этой почты уже использовался. Повторно оформить его нельзя."
        });
      const admin = {
        id,
        username: email,
        passwordHash: null,
        role: "admin",
        managerId: null,
        adminId: null,
        organizationId: id,
        name: "Администратор",
        settings: { ...Object.fromEntries(personalKeys.map((key) => [key, ""])), name: "Администратор", email },
        createdAt: now
      };
      db.users = db.users || {};
      db.users[id] = admin;
      db.organizations = db.organizations || {};
      db.organizations[id] = {
        id,
        adminId: id,
        userLimit: null,
        tariffId: tariff.id,
        accessExpiresAt: trial.expiresAt,
        accessType: "trial",
        trialStartedAt: trial.startedAt,
        trialOriginalExpiresAt: trial.expiresAt,
        trialExtendedDays: 0,
        trialRegistryId: registry.rows[0].id,
        settings: { ...settings, allowManagerSocials: false }
      };
      try {
        await recordTariffAssignment(
          id,
          null,
          tariff.id,
          null,
          "Самостоятельное оформление тестового периода на сайте",
          trial.expiresAt
        );
        await recordAccessEvent(
          id,
          "trial_access_granted",
          null,
          "Самостоятельное оформление тестового периода на сайте",
          {
            tariffId: tariff.id,
            expiresAt: trial.expiresAt,
            accessType: "trial",
            trialStartedAt: trial.startedAt,
            trialMaxDays: 14,
            source: "public_site"
          },
          null,
          "trial"
        );
        await recordSystemEvent(
          id,
          "public_trial_registered",
          "Пользователь оформил тестовый период на сайте",
          { email, tariffId: tariff.id, tariffName: tariff.name, expiresAt: trial.expiresAt, source: "public_site" },
          "public-trial:" + email
        );
        write(db);
        await pendingDbWrite;
        try {
          await creatorNotifications?.enqueue("new_organization", {
            organizationId: id,
            organizationName: settings.companyName,
            details: {
              adminName: "Администратор",
              adminEmail: email,
              tariffName: tariff.name,
              accessType: "trial",
              source: "public_site"
            },
            eventKey: "new-organization:" + id
          });
        } catch (noticeError) {
          console.error("Creator public trial notification error:", noticeError.message);
        }
        client = await pgStore.pool.connect();
        await client.query("BEGIN");
        const setupToken = await issueAccountSetupToken(client, null, id);
        await client.query("COMMIT");
        try {
          await sendAccountSetupEmail(email, setupToken);
        } catch (mailError) {
          console.error("Public trial setup email error:", mailError.code || "", mailError.message);
          return send(res, 201, {
            ok: true,
            emailSent: false,
            expiresAt: trial.expiresAt,
            message: "Тестовый период создан, но письмо пока не удалось отправить. Нажмите «Отправить ссылку повторно»."
          });
        }
        if (subscriptionNotifications) {
          try {
            await subscriptionNotifications.enqueue(
              id,
              db.organizations[id],
              settings,
              "trial_started",
              trial.expiresAt,
              new Date()
            );
            await subscriptionNotifications.deliverPending();
          } catch (noticeError) {
            console.error("Public trial notification error:", noticeError.message);
          }
        }
        return send(res, 201, {
          ok: true,
          emailSent: true,
          expiresAt: trial.expiresAt,
          days: 7,
          message: "Тестовый период на 7 дней оформлен. Ссылка для создания пароля отправлена на вашу почту."
        });
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        await pgStore.pool
          .query("DELETE FROM trial_registry WHERE id=$1 AND organization_id=$2", [registry.rows[0].id, id])
          .catch(() => {});
        delete db.users[id];
        delete db.organizations[id];
        write(db);
        throw error;
      }
    } catch (error) {
      console.error("Public trial registration error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось оформить тестовый период" });
    } finally {
      client?.release();
    }
  }
  if (req.method === "POST" && u.pathname === "/api/public/trial/resend-setup-link") {
    let client = null;
    try {
      const input = await body(req),
        email = normalizeTrialEmail(input.email),
        now = Date.now(),
        last = trialSetupResendRequests.get(email) || 0;
      if (now - last < 120000)
        return send(res, 429, { error: "Повторно отправить ссылку можно не чаще одного раза в 2 минуты." });
      const admin = Object.values(db.users || {}).find(
        (item) =>
          item.role === "admin" &&
          String(item.username || "")
            .trim()
            .toLowerCase() === email
      );
      if (!admin || admin.passwordHash || db.organizations?.[admin.id]?.accessType !== "trial")
        return send(res, 400, { error: "Для этой почты не найдена незавершённая регистрация тестового периода." });
      const eligible = await pgStore.pool.query(
        "SELECT id FROM trial_registry WHERE normalized_email=$1 AND organization_id=$2",
        [email, admin.id]
      );
      if (!eligible.rowCount)
        return send(res, 400, { error: "Не найдена регистрация тестового периода для этой почты." });
      trialSetupResendRequests.set(email, now);
      client = await pgStore.pool.connect();
      await client.query("BEGIN");
      const token = await issueAccountSetupToken(client, null, admin.id);
      await client.query("COMMIT");
      try {
        await sendAccountSetupEmail(email, token);
        return send(res, 200, {
          ok: true,
          emailSent: true,
          message: "Новая ссылка для создания пароля отправлена на вашу почту."
        });
      } catch (mailError) {
        console.error("Public trial resend email error:", mailError.code || "", mailError.message);
        return send(res, 503, { error: "Не удалось отправить письмо. Попробуйте позже." });
      }
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("Public trial resend error:", error.message);
      return send(res, 400, { error: error.message || "Не удалось отправить ссылку" });
    } finally {
      client?.release();
    }
  }

  if (req.method === "POST" && u.pathname === "/api/payments/tbank/notification") {
    try {
      const notification = await body(req);
      await processTbankNotification(notification);
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("OK");
    } catch (error) {
      console.error("T-Bank notification error:", error.message);
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("ERROR");
    }
  }
  const publicOrderPaymentMatch = u.pathname.match(/^\/api\/orders\/([^/]+)\/payment$/);
  if (req.method === "POST" && publicOrderPaymentMatch) {
    try {
      const orderId = decodeURIComponent(publicOrderPaymentMatch[1]);
      const order = await pgStore.pool.query("SELECT id,organization_id,snapshot FROM orders WHERE id=$1", [orderId]);
      if (!order.rowCount) return send(res, 404, { error: "Заказ не найден" });
      if (order.rows[0].organization_id || order.rows[0].snapshot?.orderPurpose)
        return send(res, 403, { error: "Этот заказ оплачивается из личного кабинета организации" });
      const payment = await createTbankPaymentForOrder(orderId);
      return send(res, 200, {
        ok: true,
        paymentUrl: payment.paymentUrl,
        paymentId: payment.paymentId,
        reused: payment.reused
      });
    } catch (error) {
      console.error("Public T-Bank payment init error:", error.message);
      return send(res, error.statusCode || 503, { error: error.message || "Не удалось начать оплату" });
    }
  }
  const adminOrderPaymentMatch = u.pathname.match(/^\/api\/organization\/orders\/([^/]+)\/payment$/);
  if (req.method === "POST" && adminOrderPaymentMatch) {
    const user = currentUser(req);
    if (!user) return send(res, 401, { error: "Требуется авторизация" });
    if (user.role !== "admin") return send(res, 403, { error: "Доступно только администратору" });
    try {
      const orderId = decodeURIComponent(adminOrderPaymentMatch[1]);
      const order = await pgStore.pool.query("SELECT id,organization_id,snapshot FROM orders WHERE id=$1", [orderId]);
      if (
        !order.rowCount ||
        order.rows[0].organization_id !== user.id ||
        !["tariff_upgrade", "tariff_downgrade"].includes(String(order.rows[0].snapshot?.orderPurpose || ""))
      )
        return send(res, 404, { error: "Заказ на смену тарифа не найден" });
      const payment = await createTbankPaymentForOrder(orderId);
      return send(res, 200, {
        ok: true,
        paymentUrl: payment.paymentUrl,
        paymentId: payment.paymentId,
        reused: payment.reused
      });
    } catch (error) {
      console.error("Organization T-Bank payment init error:", error.message);
      return send(res, error.statusCode || 503, { error: error.message || "Не удалось начать оплату" });
    }
  }
  const orderPaymentStatusMatch = u.pathname.match(/^\/api\/orders\/([^/]+)\/status$/);
  if (req.method === "GET" && orderPaymentStatusMatch) {
    try {
      const orderId = decodeURIComponent(orderPaymentStatusMatch[1]);
      const result = await pgStore.pool.query(
        "SELECT id,status,amount,buyer_email,snapshot,organization_id,paid_at FROM orders WHERE id=$1",
        [orderId]
      );
      if (!result.rowCount) return send(res, 404, { error: "Заказ не найден" });
      const order = result.rows[0];
      return send(res, 200, {
        id: order.id,
        status: order.status,
        amount: Number(order.amount),
        tariffName: order.snapshot?.tariffName || "",
        paidAt: order.paid_at || null,
        organizationCreated: !!order.organization_id
      });
    } catch (error) {
      console.error("Order payment status error:", error.message);
      return send(res, 503, { error: "Не удалось проверить статус заказа" });
    }
  }
  if (req.method === "POST" && u.pathname === "/api/orders") {
    let client = null,
      transactionOpen = false;
    try {
      const input = await body(req),
        buyerEmail = normalizeOrderEmail(input.email),
        idempotencyKey = normalizeIdempotencyKey(req.headers["idempotency-key"] || input.idempotencyKey),
        tariffId = String(input.tariffId || "").trim(),
        periodMonths = Number(input.periodMonths || 1);
      if (!tariffId || tariffId.length > 100) return send(res, 400, { error: "Выберите тариф" });
      if (![1, 3, 6, 12].includes(periodMonths))
        return send(res, 400, { error: "Выберите период 1, 3, 6 или 12 месяцев" });
      client = await pgStore.pool.connect();
      await client.query("BEGIN");
      transactionOpen = true;
      const existing = await client.query(
        "SELECT id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at FROM orders WHERE idempotency_key=$1",
        [idempotencyKey]
      );
      if (existing.rowCount) {
        const row = existing.rows[0];
        if (row.buyer_email !== buyerEmail || row.tariff_id !== tariffId || row.period_months !== periodMonths) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, { error: "Этот ключ запроса уже использован для другого заказа" });
        }
        await client.query("COMMIT");
        transactionOpen = false;
        return send(res, 200, serializeOrder(row));
      }
      const tariffResult = await client.query(
        "SELECT id,name,monthly_price,period_prices,user_limit,available_templates,analytics_level FROM tariffs WHERE id=$1 AND status='active' AND publish_on_site=TRUE FOR SHARE",
        [tariffId]
      );
      if (!tariffResult.rowCount) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return send(res, 404, { error: "Опубликованный активный тариф не найден" });
      }
      const tariffRow = tariffResult.rows[0],
        tariff = {
          id: tariffRow.id,
          name: tariffRow.name,
          monthlyPrice: Number(tariffRow.monthly_price),
          periodPrices: tariffRow.period_prices || { 1: Number(tariffRow.monthly_price) },
          userLimit: tariffRow.user_limit,
          availableTemplates: tariffRow.available_templates || [],
          analyticsLevel: tariffRow.analytics_level
        };
      const createdAt = new Date().toISOString(),
        snapshot = createOrderSnapshot(tariff, periodMonths, createdAt),
        orderId = "order_" + crypto.randomBytes(12).toString("hex");
      const inserted = await client.query(
        "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot) VALUES($1,$2,$3,$4,$5,'one_time',$6,'pending',$7::jsonb) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at",
        [orderId, idempotencyKey, buyerEmail, tariffId, periodMonths, snapshot.amount, JSON.stringify(snapshot)]
      );
      if (!inserted.rowCount) {
        const duplicate = await client.query(
          "SELECT id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at FROM orders WHERE idempotency_key=$1",
          [idempotencyKey]
        );
        const row = duplicate.rows[0];
        if (
          !row ||
          row.buyer_email !== buyerEmail ||
          row.tariff_id !== tariffId ||
          row.period_months !== periodMonths
        ) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, { error: "Этот ключ запроса уже использован для другого заказа" });
        }
        await client.query("COMMIT");
        transactionOpen = false;
        return send(res, 200, serializeOrder(row));
      }
      const order = inserted.rows[0];
      await client.query(
        "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment) VALUES($1,$2,NULL,$3,$4,$5)",
        [crypto.randomBytes(12).toString("hex"), order.id, order.status, "checkout", "Заказ создан"]
      );
      await client.query(
        "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,NULL,'order_created',$2,NULL,$3::jsonb,$4) ON CONFLICT(event_key) DO NOTHING",
        [
          crypto.randomBytes(12).toString("hex"),
          "Клиент оформил заказ на тариф «" + tariff.name + "» на " + periodMonths + " мес.",
          {
            orderId: order.id,
            buyerEmail,
            tariffId,
            tariffName: tariff.name,
            amount: snapshot.amount,
            periodMonths,
            paymentType: "one_time"
          },
          "order-created:" + order.id
        ]
      );
      await client.query("COMMIT");
      transactionOpen = false;
      try {
        await creatorNotifications?.enqueue("new_order", {
          organizationId: null,
          organizationName: "Заказ " + order.id,
          details: { orderId: order.id, buyerEmail, tariffName: tariff.name, periodMonths, amount: snapshot.amount },
          eventKey: "new-order:" + order.id
        });
      } catch (noticeError) {
        console.error("Creator new order notification error:", noticeError.message);
      }
      return send(res, 201, serializeOrder(order));
    } catch (error) {
      if (client && transactionOpen) await client.query("ROLLBACK").catch(() => {});
      if (
        error.message === "Укажите корректный Email" ||
        error.message === "Для создания заказа передайте корректный ключ Idempotency-Key" ||
        error.message === "Заказ доступен только для тарифа с положительной стоимостью"
      )
        return send(res, 400, { error: error.message });
      console.error("Order creation error:", error.message);
      return send(res, 503, { error: "Не удалось оформить заказ" });
    } finally {
      if (client) client.release();
    }
  }
  if (req.method === "GET" && u.pathname === "/api/public/tariffs") {
    try {
      const result = await pgStore.pool.query(
        "SELECT id,name,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled FROM tariffs WHERE status='active' AND publish_on_site=TRUE ORDER BY user_limit,monthly_price,name"
      );
      return send(
        res,
        200,
        result.rows.map((row) => ({
          id: row.id,
          name: row.name,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
          userLimit: row.user_limit,
          availableTemplates: row.available_templates || [],
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true
        }))
      );
    } catch (error) {
      console.error("Public tariff list error:", error.message);
      return send(res, 503, { error: "Не удалось загрузить тарифы" });
    }
  }
  if (req.method === "GET" && u.pathname === "/privacy") return sendPage(res, "privacy.html", "/privacy");
  if (req.method === "GET" && u.pathname === "/payment-terms") return sendPage(res, "payment-terms.html");
  if (req.method === "GET" && u.pathname === "/tariffs") {
    try {
      const result = await pgStore.pool.query(
        "SELECT id,name,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled FROM tariffs WHERE status='active' AND publish_on_site=TRUE ORDER BY user_limit,monthly_price,name"
      );
      const tariffs = result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        monthlyPrice: Number(row.monthly_price) || 0,
        periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
        userLimit: row.user_limit,
        availableTemplates: row.available_templates || [],
        analyticsLevel: row.analytics_level,
        crmEnabled: row.crm_enabled === true
      }));
      return sendPage(res, "site.html", u.pathname, { tariffs });
    } catch (error) {
      console.error("Public tariff page render error:", error.message);
      return sendPage(res, "site.html", u.pathname, { tariffs: [] });
    }
  }
  if (
    req.method === "GET" &&
    ["/features", "/start", "/examples", "/faq", "/offer", "/crm-dlya-turagentstva"].includes(u.pathname)
  )
    return sendPage(res, "site.html", u.pathname);
  if (req.method === "GET" && u.pathname === "/tariff-request") return sendPage(res, "tariff-request.html");
  if (req.method === "GET" && u.pathname === "/trial-request") return sendPage(res, "trial-request.html");
  if (req.method === "GET" && u.pathname === "/payment-result") return sendPage(res, "payment-result.html");
  if (req.method === "GET" && u.pathname === "/login") return sendPage(res, "login.html");
  if (req.method === "GET" && u.pathname === "/password-recovery") return sendPage(res, "password-recovery.html");
  if (req.method === "GET" && u.pathname === "/create-password") return sendPage(res, "create-password.html");
  if (req.method === "GET" && u.pathname === "/setup")
    return sendPage(res, Object.values(db.users || {}).some((x) => x.role === "creator") ? "login.html" : "setup.html");
  if (req.method === "GET" && /^\/analytics\/[^/]+$/.test(u.pathname)) {
    const user = currentUser(req);
    if (!user) return sendPage(res, "login.html");
    const collectionId = decodeURIComponent(u.pathname.split("/").pop()),
      item = db.collections?.[collectionId];
    if (!item) return sendPage(res, "cabinet.html");
    if (!collectionOwnerAllowed(user, item, db)) {
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8" });
      return res.end("Нет доступа к статистике этой подборки");
    }
    return sendPage(res, "analytics.html");
  }
  if (req.method === "GET" && u.pathname === "/booking") return sendPage(res, "booking.html");
  if (req.method === "GET" && u.pathname === "/social-templates") return sendPage(res, "social-templates.html");
  if (req.method === "GET" && u.pathname.startsWith("/c/")) return sendPage(res, "client.html");
  if (req.method === "GET" && u.pathname === "/404-page")
    return fs.readFile(path.join(__dirname, "public", "404.html"), (err, page) => {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      if (err) return res.end("404 — Страница не найдена");
      return res.end(page);
    });
  let file = u.pathname.replace(/^\/+/, "");
  const full = path.resolve(__dirname, "public", file);
  if (!full.startsWith(path.resolve(__dirname, "public") + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      return fs.readFile(path.join(__dirname, "public", "404.html"), (pageError, page) => {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        if (pageError) return res.end("404 — Страница не найдена");
        return res.end(page);
      });
    }
    res.writeHead(200, {
      "Content-Type":
        {
          ".html": "text/html; charset=utf-8",
          ".css": "text/css; charset=utf-8",
          ".js": "text/javascript; charset=utf-8",
          ".json": "application/json; charset=utf-8"
        }[path.extname(full)] || "application/octet-stream"
    });
    res.end(data);
  });
});
async function provisionCreator() {
  const db = read();
  db.users = db.users || {};
  let creator = Object.values(db.users).find((x) => x.role === "creator");
  if (!creator) {
    const initialPassword = String(process.env.CREATOR_INITIAL_PASSWORD || "");
    if (initialPassword.length < 10)
      throw new Error(
        "Creator account is missing. Set CREATOR_INITIAL_PASSWORD (at least 10 characters) for one-time provisioning, or restore the existing Creator account."
      );
    const id = "creator_master";
    creator = {
      id,
      username: "korzhenevskij.d.i15@gmail.com",
      passwordHash: await passwordHash(initialPassword),
      role: "creator",
      managerId: null,
      adminId: null,
      organizationId: null,
      name: "Создатель",
      settings: {},
      createdAt: new Date().toISOString()
    };
    db.users[id] = creator;
    db.creatorAccountProvisioned = true;
    write(db);
    return;
  }
  if (!db.creatorAccountProvisioned) {
    const desired = "korzhenevskij.d.i15@gmail.com",
      collision = Object.values(db.users).find((x) => x.id !== creator.id && x.username === desired);
    if (collision) throw new Error("Не удалось назначить стандартный логин Создателя: он занят другой учётной записью");
    creator.username = desired;
    db.creatorAccountProvisioned = true;
    write(db);
  }
}
async function start() {
  pgStore = new PostgresStore(process.env.DATABASE_URL);
  const schema = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  const migrationsDir = path.join(__dirname, "db", "migrations");
  const migrations = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql") && /^[0-9]{3}_/.test(name))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), "utf8") }));
  dbCache = await pgStore.initialize(schema, migrations);
  crmHandler = createCrmHandler({ pool: pgStore.pool, read, write, requireCrmUser, send, body });
  try {
    await runCrmWorker({ pool: pgStore.pool, read, crmAccessState });
  } catch (error) {
    console.error("CRM worker startup pass error:", error.message);
  }
  const crmWorkerTimer = setInterval(
    () =>
      runCrmWorker({ pool: pgStore.pool, read, crmAccessState }).catch((error) =>
        console.error("CRM worker error:", error.message)
      ),
    60 * 1000
  );
  crmWorkerTimer.unref();

  subscriptionNotifications = createSubscriptionNotificationService({
    pool: pgStore.pool,
    read,
    orgSettingsFor,
    resetMailTransport,
    mailFrom,
    recordSystemEvent
  });
  creatorNotifications = createCreatorNotificationService({
    pool: pgStore.pool,
    read,
    resetMailTransport,
    mailFrom,
    recordSystemEvent
  });
  fs.writeFileSync(DATA, JSON.stringify(dbCache, null, 2), "utf8");
  await provisionCreator();
  runCollectionRetention();
  const retentionTimer = setInterval(runCollectionRetention, 24 * 60 * 60 * 1000);
  retentionTimer.unref();
  await runSubscriptionLifecycle();
  const subscriptionTimer = setInterval(
    () => runSubscriptionLifecycle().catch((error) => console.error("Subscription lifecycle error:", error.message)),
    SUBSCRIPTION_CHECK_INTERVAL_MS
  );
  subscriptionTimer.unref();
  setInterval(
    () =>
      applyDueTariffChanges({ pool: pgStore?.pool, read, write, recordTariffAssignment, recordSystemEvent }).catch(
        (error) => console.error("Scheduled tariff change error:", error.message)
      ),
    60 * 1000
  ).unref();
  await pendingDbWrite;
  app.listen(PORT, HOST, () => console.log(`TourBoard server: http://${HOST}:${PORT} (PostgreSQL)`));
}
start().catch((e) => {
  console.error("PostgreSQL startup failed:", e.message);
  process.exit(1);
});
