const http = require("http"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
// Load optional server/.env; SMTP credentials never leave the server.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
} catch {}
const { createMailTransportFactory } = require("./mail");
const { renderPublicSeoContent, getPublicStructuredData } = require("./seo-pages");
const { promisify } = require("util");
const { NOT_HANDLED } = require("./routes/not-handled");
const { createCrmRoutes } = require("./routes/crm");
const { createAnalyticsRoutes } = require("./routes/analytics");
const { createAuthRoutes } = require("./routes/auth");
const { createNotificationsRoutes } = require("./routes/notifications");
const { createCreatorSystemRoutes } = require("./routes/creator-system");
const { createExtensionReportsRoutes } = require("./routes/extension-reports");
const { createTariffsRoutes } = require("./routes/tariffs");
const { createOrganizationsRoutes } = require("./routes/organizations");
const { createTeamRoutes } = require("./routes/team");
const { createOrdersRoutes } = require("./routes/orders");
const { createOrganizationAccountRoutes } = require("./routes/organization-account");
const { createClientsRoutes } = require("./routes/clients");
const { createCollectionsRoutes } = require("./routes/collections");
const { createTrialRoutes } = require("./routes/trial");
const { createPagesRoutes } = require("./routes/pages");
const { PostgresStore } = require("./db/postgres-store");
const { addCalendarMonths, createAccountSetupToken } = require("./order-provisioning");
const {
  initPayment: initTbankPayment,
  verifyToken: verifyTbankToken,
  getPaymentState: getTbankPaymentState
} = require("./tbank-acquiring");
const { organizationAccessState, blocksSubscriptionWrite } = require("./subscription-access");
const { allowedOrigin, validateRequestOrigin } = require("./csrf");
const { crmAccessState } = require("./crm/access");
const { createCrmHandler } = require("./crm/routes");
const { runCrmWorker } = require("./crm/worker");
const { recordCollectionSaved } = require("./crm/collection-sent");
const { DEFAULT_TIME_ZONE, normalizeTimeZone } = require("./time-zone");
const { createSubscriptionNotificationService } = require("./subscription-notifications");
const { createCreatorNotificationService } = require("./creator-notifications");
const { createOrderSnapshot } = require("./order-service");
const { prepareDueRenewalOrders } = require("./auto-renewal");
const { applyDueTariffChanges } = require("./tariff-change");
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

const scrypt = promisify(crypto.scrypt);

const PORT = Number(process.env.PORT || 8787),
  HOST = String(process.env.HOST || "0.0.0.0"),
  DATA = path.join(__dirname, "data.json"),
  PUBLIC_URL = String(process.env.PUBLIC_URL || "https://tourboard.online").replace(/\/$/, "");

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
// Everything the route modules (server/routes/*.js) take from the server.
// Mutable state is exposed through getters so routes always see the current value.
const routeContext = {
  PASSWORD_RESET_CODE_TTL,
  PASSWORD_RESET_TOKEN_TTL,
  PUBLIC_URL,
  analyticsTokenHash,
  applyConfirmedTbankRefund,
  body,
  calculateCpuUsage,
  cleanupPasswordResets,
  clearSession,
  collectionOrganizationId,
  collectionOwnerAllowed,
  compactEmailHtmlStyles,
  createTbankPaymentForOrder,
  get creatorNotifications() {
    return creatorNotifications;
  },
  get crmHandler() {
    return crmHandler;
  },
  currentUser,
  defaultOrganization,
  ensureOrganization,
  findAnalyticsShare,
  issueAccountSetupToken,
  linkSavedCollectionToCrm,
  mailFrom,
  migrateLegacy,
  orgIdFor,
  orgSettingsFor,
  organizationBoolKeys,
  organizationKeys,
  organizationTariff,
  organizationTemplates,
  organizationUserCount,
  organizationUserLimit,
  passwordHash,
  passwordResetCodes,
  passwordResetRequests,
  passwordResetTokens,
  passwordValid,
  passwordVerify,
  get pendingDbWrite() {
    return pendingDbWrite;
  },
  personalKeys,
  get pgStore() {
    return pgStore;
  },
  processTbankNotification,
  publicSettings,
  read,
  readProcCpuCounters,
  readProcMemory,
  recordAccessEvent,
  recordAnalyticsEvent,
  recordSystemEvent,
  recordTariffAssignment,
  refreshTbankRefundStatus,
  requireAdmin,
  requireUser,
  resetEmailFor,
  resetMailTransport,
  restoreOrganizationTariffAfterTbankRefund,
  safeCollectionList,
  safeUser,
  send,
  sendAccountSetupEmail,
  sendPage,
  sessions,
  setSession,
  get subscriptionNotifications() {
    return subscriptionNotifications;
  },
  suspendOrganizationAfterTbankRefund,
  tbankConfig,
  trialSetupResendRequests,
  validSettings,
  validateCollectionClient,
  validateUsername,
  waitForDatabaseWrite,
  write
};
// Route modules are tried in this order until one handles the request. No two modules
// match the same request, and inside a module the routes keep their original order.
const routeHandlers = [
  createCrmRoutes,
  createAnalyticsRoutes,
  createAuthRoutes,
  createNotificationsRoutes,
  createCreatorSystemRoutes,
  createExtensionReportsRoutes,
  createTariffsRoutes,
  createOrganizationsRoutes,
  createTeamRoutes,
  createOrdersRoutes,
  createOrganizationAccountRoutes,
  createClientsRoutes,
  createCollectionsRoutes,
  createTrialRoutes,
  createPagesRoutes
].map((createRoutes) => createRoutes(routeContext));

async function handleRequest(req, res) {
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
  for (const handleRoute of routeHandlers) {
    if ((await handleRoute(req, res, u, db)) !== NOT_HANDLED) return;
  }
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
}

// A failing route must not stop the whole server: the client gets an error answer,
// the error goes to the log and the other requests keep working.
function respondWithRequestError(req, res, error) {
  const badAddress = error instanceof URIError;
  const pathname = String(req.url || "").split("?")[0];
  if (!badAddress) console.error("Request handling error:", req.method, pathname, error);
  if (res.writableEnded) return;
  if (res.headersSent) return res.end();
  res.writeHead(badAddress ? 400 : 500, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify({ error: badAddress ? "Некорректный адрес запроса" : "Внутренняя ошибка сервера" }));
}
const app = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => respondWithRequestError(req, res, error));
});
// Background work (timers, notifications) logs a stray failure instead of stopping the server.
process.on("unhandledRejection", (reason) => console.error("Unhandled promise rejection:", reason));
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
