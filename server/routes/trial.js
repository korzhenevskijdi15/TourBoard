"use strict";

const { isPrimaryAdmin } = require("../services/organization-membership");

// Публичная регистрация пробного периода.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const { DEFAULT_TIME_ZONE } = require("../time-zone");
const { createTrialPeriod, normalizeTrialEmail } = require("../trial-period");

const { NOT_HANDLED } = require("./not-handled");
const { clientIp, createRateLimiter } = require("../services/rate-limit");

// Регистрация открыта без входа и отправляет письмо: не больше 5 заявок в час с одного IP.
const trialSignupsByIp = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });

function createTrialRoutes(context) {
  return async function handleTrialRoute(req, res, u, db) {
    const {
      body,
      creatorNotifications,
      defaultOrganization,
      issueAccountSetupToken,
      personalKeys,
      pgStore,
      recordAccessEvent,
      recordSystemEvent,
      recordTariffAssignment,
      send,
      sendAccountSetupEmail,
      subscriptionNotifications,
      trialActivation,
      trialSetupResendRequests,
      write
    } = context;
    if (req.method === "POST" && u.pathname === "/api/public/trial-reminders/stop") {
      try {
        const input = await body(req);
        if (!(await trialActivation.cancelPendingForOptOut(input.token)))
          return send(res, 400, {
            error: "Ссылка недействительна. Если нужна помощь, напишите нам на info@tourboard.online."
          });
        return send(res, 200, { ok: true, message: "Напоминания о начале работы отключены." });
      } catch (error) {
        console.error("Trial reminder opt-out failed:", error.code || error.name);
        return send(res, 503, { error: "Не удалось отключить напоминания. Попробуйте позже." });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/public/trial") {
      let client = null;
      try {
        const input = await body(req),
          email = normalizeTrialEmail(input.email);
        if (!trialSignupsByIp.take(clientIp(req)))
          return send(res, 429, {
            error:
              "Слишком много заявок с вашего адреса. Попробуйте через час или напишите нам на info@tourboard.online."
          });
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
          await context.pendingDbWrite;
          try {
            await trialActivation?.enroll(id, email);
          } catch (error) {
            // Keep trial registration usable if the optional reminders are unavailable.
            console.error("Trial activation enrollment failed:", error.code || error.name);
          }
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
              message:
                "Тестовый период создан, но письмо пока не удалось отправить. Нажмите «Отправить ссылку повторно»."
            });
          }
          try {
            await trialActivation?.accessSent(id, email);
          } catch (error) {
            console.error("Trial activation scheduling failed:", error.code || error.name);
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
            isPrimaryAdmin(item) &&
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
          try {
            await trialActivation?.accessSent(admin.id, email);
          } catch (error) {
            console.error("Trial activation scheduling after resend failed:", error.code || error.name);
          }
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
    return NOT_HANDLED;
  };
}

module.exports = { createTrialRoutes };
