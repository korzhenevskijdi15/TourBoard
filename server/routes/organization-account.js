"use strict";

// Своя организация Администратора: настройки, автопродление, смена тарифа, брендинг для расширения.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const { isPrimaryAdmin } = require("../services/organization-membership");
const { normalizeRenewalPeriod, renewalPrice } = require("../auto-renewal");
const { addCalendarMonths } = require("../order-provisioning");
const { isValidEmail, subtractCalendarMonths } = require("../tariff-change");

const { NOT_HANDLED } = require("./not-handled");
const organizationMail = require("../services/organization-mail");
const { createRateLimiter, clientIp } = require("../services/rate-limit");
const mailAttempts = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });
const mailAttemptsByIp = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 40 });
const busyMailOrganizations = new Set();

function createOrganizationAccountRoutes(context) {
  return async function handleOrganizationAccountRoute(req, res, u, db) {
    const {
      body,
      currentUser,
      ensureOrganization,
      orgIdFor,
      orgSettingsFor,
      organizationBoolKeys,
      organizationKeys,
      organizationUserCount,
      organizationUserLimit,
      personalKeys,
      pgStore,
      recordSystemEvent,
      recordTariffAssignment,
      requireAdmin,
      requireUser,
      safeUser,
      send,
      validSettings,
      write
    } = context;
    if (u.pathname === "/api/organization/mail" && ["GET", "POST", "DELETE"].includes(req.method)) {
      const user = requireAdmin(req, res);
      if (!user) return;
      const orgId = orgIdFor(user);
      if (req.method !== "GET" && !isPrimaryAdmin(user))
        return send(res, 403, { error: "Подключение почты может изменить только основной администратор." });
      if (req.method === "GET") {
        try {
          return send(
            res,
            200,
            organizationMail.publicConnection(
              await organizationMail.getConnection(pgStore.pool, orgId),
              isPrimaryAdmin(user)
            )
          );
        } catch {
          return send(res, 503, { error: "Не удалось загрузить подключение почты." });
        }
      }
      if (busyMailOrganizations.has(orgId)) return send(res, 409, { error: "Дождитесь окончания проверки почты." });
      busyMailOrganizations.add(orgId);
      try {
        if (req.method === "DELETE") return send(res, 200, await organizationMail.disconnect(pgStore.pool, orgId));
        const input = await body(req);
        if (input.action === "mode")
          return send(res, 200, await organizationMail.setEnabled(pgStore.pool, orgId, input.enabled));
        if (!["connect", "check"].includes(input.action)) return send(res, 400, { error: "Неизвестное действие." });
        const ip = clientIp(req);
        const wait = Math.max(mailAttempts.retryAfter(orgId), mailAttemptsByIp.retryAfter(ip));
        if (wait)
          return send(res, 429, { error: "Слишком много попыток. Попробуйте позже." }, { "Retry-After": String(wait) });
        mailAttempts.hit(orgId);
        mailAttemptsByIp.hit(ip);
        const state =
          input.action === "connect"
            ? await organizationMail.connect(pgStore.pool, orgId, input)
            : await organizationMail.check(pgStore.pool, orgId);
        return send(res, 200, state);
      } catch (error) {
        return send(res, error.organizationMail ? error.status : 503, {
          error: error.organizationMail ? error.message : "Не удалось обработать подключение почты.",
          ...(error.organizationMail && error.diagnostic ? { diagnostic: error.diagnostic } : {})
        });
      } finally {
        busyMailOrganizations.delete(orgId);
      }
    }
    if (req.method === "GET" && u.pathname === "/api/extension/branding") {
      const user = currentUser(req);
      if (!user)
        return send(res, 200, { authenticated: false, companyName: "TourBoard", logo: "/logo/tourboard-logo.png" });
      const organizationOwner = db.users?.[orgIdFor(user)] || user;
      const organization = orgSettingsFor(db, organizationOwner);
      return send(res, 200, {
        authenticated: true,
        companyName: organization.companyName || "TourBoard",
        logo: organization.logo || "/logo/tourboard-logo.png",
        user: { ...safeUser(user), displayName: String(user.settings?.name || user.name || user.username || "").trim() }
      });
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
        await write(db);
        return send(res, 200, { ok: true, settings: db.users[user.id].settings, user: safeUser(db.users[user.id]) });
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
          [orgIdFor(user)]
        );
        const row = result.rows[0],
          org = db.organizations?.[orgIdFor(user)],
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
            [orgIdFor(user)]
          );
          await pgStore.pool.query(
            "UPDATE organization_auto_renewals SET enabled=FALSE,status='disabled',next_charge_at=NULL,pending_order_id=NULL,updated_at=NOW() WHERE organization_id=$1",
            [orgIdFor(user)]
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
        const org = db.organizations?.[orgIdFor(user)],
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
          [orgIdFor(user), org.tariffId, periodMonths, org.accessExpiresAt, price, consentedAt, user.id]
        );
        await recordSystemEvent(
          orgIdFor(user),
          "auto_renew_enabled",
          "Администратор организации включил автопродление",
          { tariffId: org.tariffId, periodMonths, amount: price, nextChargeAt: org.accessExpiresAt },
          "auto-renew-enabled:" + orgIdFor(user) + ":" + consentedAt,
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
        const org = ensureOrganization(db, orgIdFor(user), orgSettingsFor(db, user)),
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
          [orgIdFor(user)]
        );
        const scheduledResult = await pgStore.pool.query(
          "SELECT new_tariff_id,effective_at FROM organization_tariff_changes WHERE organization_id=$1",
          [orgIdFor(user)]
        );
        const paidResult = await pgStore.pool.query(
          "SELECT period_months FROM orders WHERE organization_id=$1 AND status='paid' AND access_starts_at IS NOT NULL AND access_expires_at IS NOT NULL ORDER BY paid_at DESC LIMIT 1",
          [orgIdFor(user)]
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
          orgId = orgIdFor(user),
          admin = db.users[orgId],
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
        if (!current || currentId === targetId)
          return send(res, 400, { error: "Выберите тариф, отличный от текущего" });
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
          const { calculateUpgrade } = require("../tariff-change");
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
            orderPurpose === "tariff_downgrade"
              ? "Создан заказ на понижение тарифа"
              : "Создан заказ на повышение тарифа"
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
        const previousSettings = orgSettingsFor(db, user);
        const settings = validSettings(input, organizationKeys, previousSettings);
        // The organization email can be the primary account's recovery address.
        if (!isPrimaryAdmin(user) && settings.email !== String(previousSettings.email || "").trim())
          return send(res, 403, { error: "Email организации может изменить только основной администратор" });
        organizationBoolKeys.forEach((k) => (settings[k] = !!input[k]));
        const org = ensureOrganization(db, orgIdFor(user), settings);
        org.settings = settings;
        if (isPrimaryAdmin(user)) db.organization = settings;
        write(db);
        return send(res, 200, { ok: true, settings });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createOrganizationAccountRoutes };
