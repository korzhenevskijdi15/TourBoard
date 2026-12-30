const http = require("http"),
  fs = require("fs"),
  path = require("path");
// Load optional server/.env; SMTP credentials never leave the server.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
} catch {}

const { runtime } = require("./services/runtime");
const { sendStaticFile, sendNotFound } = require("./services/static-files");
const {
  CANONICAL_ORIGIN,
  parseOriginTarget,
  canonicalPublicPath,
  sendPublicSitemap
} = require("./services/public-seo-routes");
const {
  PASSWORD_RESET_CODE_TTL,
  PASSWORD_RESET_TOKEN_TTL,
  cleanupPasswordResets,
  clearSession,
  currentUser,
  issueAccountSetupToken,
  passwordHash,
  passwordResetCodes,
  passwordResetRequests,
  passwordResetTokens,
  passwordValid,
  passwordVerify,
  requireAdmin,
  requireCrmUser,
  requireUser,
  resetEmailFor,
  safeUser,
  sendAccountSetupEmail,
  sessions,
  setSession,
  trialSetupResendRequests,
  validateUsername
} = require("./services/auth");
const {
  analyticsTokenHash,
  collectionOrganizationId,
  collectionOwnerAllowed,
  findAnalyticsShare,
  linkSavedCollectionToCrm,
  recordAnalyticsEvent,
  runCollectionRetention,
  safeCollectionList,
  collectionListStats,
  validateCollectionClient
} = require("./services/collections");
const { DATA, HOST, PORT, PUBLIC_URL } = require("./services/config");
const { read, waitForDatabaseWrite, write } = require("./services/data-store");
const { compactEmailHtmlStyles, mailFrom, resetMailTransport } = require("./services/email");
const { provisionEncryptionKey } = require("./services/organization-mail");
const { recordAccessEvent, recordSystemEvent, recordTariffAssignment } = require("./services/events");
const { applyCors, applySecurityHeaders, body, cookie, send, sendPage } = require("./services/http");
const {
  defaultOrganization,
  ensureOrganization,
  migrateLegacy,
  orgIdFor,
  orgSettingsFor,
  organizationBoolKeys,
  organizationKeys,
  organizationTariff,
  organizationTemplates,
  organizationUserCount,
  organizationUserLimit,
  personalKeys,
  publicSettings,
  validSettings
} = require("./services/organizations");
const { SUBSCRIPTION_CHECK_INTERVAL_MS, runSubscriptionLifecycle } = require("./services/subscriptions");
const { calculateCpuUsage, readProcCpuCounters, readProcMemory } = require("./services/system-monitor");
const {
  applyConfirmedTbankRefund,
  createTbankPaymentForOrder,
  processTbankNotification,
  refreshTbankRefundStatus,
  restoreOrganizationTariffAfterTbankRefund,
  suspendOrganizationAfterTbankRefund,
  tbankConfig
} = require("./services/tbank-payments");
const { NOT_HANDLED } = require("./routes/not-handled");
const { createCrmRoutes } = require("./routes/crm");
const { createAnalyticsRoutes } = require("./routes/analytics");
const { createAuthRoutes } = require("./routes/auth");
const { createNotificationsRoutes } = require("./routes/notifications");
const { createMessengerRoutes, telegramConfig, maxConfig } = require("./routes/messengers");
const { createTelegramTransport } = require("./services/messenger-telegram");
const { createMaxTransport } = require("./services/messenger-max");
const { runMessengerQueue } = require("./services/messenger-queue");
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

const { validateRequestOrigin } = require("./csrf");
const { crmAccessState } = require("./crm/access");
const { createCrmHandler } = require("./crm/routes");
const { runCrmWorker } = require("./crm/worker");

const { createSubscriptionNotificationService } = require("./subscription-notifications");
const { createCreatorNotificationService } = require("./creator-notifications");
const {
  createTrialActivationService,
  INTERVAL_MS: TRIAL_ACTIVATION_INTERVAL_MS
} = require("./services/trial-activation");

const { applyDueTariffChanges } = require("./tariff-change");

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
    return runtime.creatorNotifications;
  },
  get crmHandler() {
    return runtime.crmHandler;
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
    return runtime.pendingDbWrite;
  },
  personalKeys,
  get pgStore() {
    return runtime.pgStore;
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
  collectionListStats,
  safeUser,
  send,
  sendAccountSetupEmail,
  sendPage,
  sessions,
  setSession,
  get subscriptionNotifications() {
    return runtime.subscriptionNotifications;
  },
  suspendOrganizationAfterTbankRefund,
  tbankConfig,
  get trialActivation() {
    return runtime.trialActivation;
  },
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
  createMessengerRoutes,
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
    .replace(/:\d+$/, "");
  const u = parseOriginTarget(req.url);
  if (!u) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    return res.end("Некорректный адрес запроса");
  }
  const db = read();
  if (req.method === "GET" || req.method === "HEAD") {
    const canonical = canonicalPublicPath(u, db.collections);
    if ((canonical && canonical !== u.pathname) || requestHost === "www.tourboard.online") {
      res.writeHead(301, {
        "Location": CANONICAL_ORIGIN + (canonical || u.pathname) + u.search,
        "Cache-Control": "public, max-age=86400"
      });
      return res.end();
    }
  }
  applySecurityHeaders(res);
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
  if ((req.method === "GET" || req.method === "HEAD") && u.pathname === "/sitemap.xml")
    return sendPublicSitemap(req, res, db.collections);
  for (const handleRoute of routeHandlers) {
    if ((await handleRoute(req, res, u, db)) !== NOT_HANDLED) return;
  }
  if (req.method === "GET" && u.pathname === "/404-page") return sendNotFound(res);
  return sendStaticFile(req, res, u.pathname);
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
  runtime.pgStore = new PostgresStore(process.env.DATABASE_URL);
  const schema = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  const migrationsDir = path.join(__dirname, "db", "migrations");
  const migrations = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql") && /^[0-9]{3}_/.test(name))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), "utf8") }));
  runtime.dbCache = await runtime.pgStore.initialize(schema, migrations);
  try {
    if (
      !(await provisionEncryptionKey(runtime.pgStore.pool, path.join(__dirname, ".env"))) &&
      process.env.NODE_ENV !== "test"
    )
      console.warn("Organization mail: encryption key not configured; own-mail connections unavailable.");
  } catch {
    console.warn("Organization mail: unable to initialize encryption key; existing service mail unaffected.");
  }
  runtime.crmHandler = createCrmHandler({ pool: runtime.pgStore.pool, read, write, requireCrmUser, send, body });
  try {
    await runCrmWorker({ pool: runtime.pgStore.pool, read, crmAccessState });
  } catch (error) {
    console.error("CRM worker startup pass error:", error.message);
  }
  const crmWorkerTimer = setInterval(
    () =>
      runCrmWorker({ pool: runtime.pgStore.pool, read, crmAccessState }).catch((error) =>
        console.error("CRM worker error:", error.message)
      ),
    60 * 1000
  );
  crmWorkerTimer.unref();

  runtime.subscriptionNotifications = createSubscriptionNotificationService({
    pool: runtime.pgStore.pool,
    read,
    orgSettingsFor,
    resetMailTransport,
    mailFrom,
    recordSystemEvent
  });
  runtime.creatorNotifications = createCreatorNotificationService({
    pool: runtime.pgStore.pool,
    read,
    resetMailTransport,
    mailFrom,
    recordSystemEvent
  });
  runtime.trialActivation = createTrialActivationService({
    pool: runtime.pgStore.pool,
    read,
    issueAccountSetupToken,
    resetMailTransport,
    mailFrom,
    recordSystemEvent
  });
  fs.writeFileSync(DATA, JSON.stringify(runtime.dbCache, null, 2), "utf8");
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
      applyDueTariffChanges({
        pool: runtime.pgStore?.pool,
        read,
        write,
        recordTariffAssignment,
        recordSystemEvent
      }).catch((error) => console.error("Scheduled tariff change error:", error.message)),
    60 * 1000
  ).unref();
  await runtime.pendingDbWrite;
  const telegram = telegramConfig();
  const max = maxConfig();
  const transports = {};
  if (telegram) transports.telegram = createTelegramTransport(telegram);
  if (max) transports.max = createMaxTransport(max);
  if (Object.keys(transports).length) {
    let messengerRunning = false;
    const processMessengers = async () => {
      if (messengerRunning) return;
      messengerRunning = true;
      try {
        await runMessengerQueue({ pool: runtime.pgStore.pool, read, transports, publicUrl: PUBLIC_URL });
      } catch {
        console.error("Messenger queue pass failed");
      } finally {
        messengerRunning = false;
      }
    };
    setInterval(processMessengers, 15000).unref();
    void processMessengers();
  }
  let activationRunning = false;
  const processTrialActivation = async () => {
    if (activationRunning) return;
    activationRunning = true;
    try {
      await runtime.pendingDbWrite;
      await runtime.trialActivation.deliverPending();
    } catch (error) {
      console.error("Trial activation worker failed:", error.code || error.name);
    } finally {
      activationRunning = false;
    }
  };
  const activationInterval =
    process.env.NODE_ENV === "test" && Number(process.env.TRIAL_ACTIVATION_TEST_INTERVAL_MS) > 0
      ? Math.max(100, Number(process.env.TRIAL_ACTIVATION_TEST_INTERVAL_MS))
      : TRIAL_ACTIVATION_INTERVAL_MS;
  setInterval(processTrialActivation, activationInterval).unref();
  void processTrialActivation();
  app.listen(PORT, HOST, () => console.log(`TourBoard server: http://${HOST}:${PORT} (PostgreSQL)`));
}
start().catch((e) => {
  console.error("PostgreSQL startup failed:", e.message);
  process.exit(1);
});
