"use strict";

// Организации глазами Создателя: список, создание, архив, удаление, доступ, тарифы, пилот CRM.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const { createZip } = require("../organization-archive");
const { organizationAccessState } = require("../subscription-access");
const { isValidEmail, subtractCalendarMonths } = require("../tariff-change");
const { DEFAULT_TIME_ZONE, localDateEndToISOString, localDateTimeToISOString } = require("../time-zone");
const { createTrialPeriod, extendTrialPeriod, normalizeTrialEmail } = require("../trial-period");

const { NOT_HANDLED } = require("./not-handled");

function createOrganizationsRoutes(context) {
  return async function handleOrganizationsRoute(req, res, u, db) {
    const {
      body,
      collectionOrganizationId,
      creatorNotifications,
      defaultOrganization,
      ensureOrganization,
      orgIdFor,
      orgSettingsFor,
      organizationKeys,
      organizationTariff,
      organizationUserCount,
      organizationUserLimit,
      passwordHash,
      passwordValid,
      personalKeys,
      pgStore,
      recordAccessEvent,
      recordSystemEvent,
      recordTariffAssignment,
      requireUser,
      send,
      sessions,
      subscriptionNotifications,
      validSettings,
      validateUsername,
      waitForDatabaseWrite,
      write
    } = context;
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
        if (!admin || admin.role !== "admin" || !organization)
          return send(res, 404, { error: "Организация не найдена" });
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
          await context.pendingDbWrite;
          return send(res, 200, { ok: true, crmPilotAccess: grant });
        }
        const current = organization.crmPilotAccess;
        if (!current || current.enabled !== true)
          return send(res, 409, { error: "Активный пилотный доступ не найден" });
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
        await context.pendingDbWrite;
        return send(res, 200, { ok: true, crmPilotAccess: revoked });
      } catch (error) {
        console.error("CRM pilot access management error:", error.message);
        return send(res, 500, { error: "Не удалось изменить пилотный доступ CRM" });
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
        await context.pendingDbWrite;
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
        await context.pendingDbWrite;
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
        await context.pendingDbWrite;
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
        const { calculateUpgrade } = require("../tariff-change"),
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
            [
              orderId,
              key,
              email,
              targetId,
              period,
              calc.amount,
              JSON.stringify(snapshot),
              orgId,
              startsAt,
              paidExpiresAt
            ]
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
          {
            previousTariffId: item.previous_tariff_id,
            newTariffId: item.new_tariff_id,
            effectiveAt: item.effective_at
          },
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
        await context.pendingDbWrite;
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
            mode === "immediate"
              ? "Оплаченный доступ немедленно приостановлен"
              : "Оплаченный доступ досрочно прекращён",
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
        await context.pendingDbWrite;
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
            accessExpiresAt = require("../order-provisioning").addCalendarMonths(accessStartsAt, paidPeriodMonths);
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
          await context.pendingDbWrite;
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
          trial: trialRequested
            ? { startedAt: trial.startedAt, expiresAt: accessExpiresAt, days: 7, maxDays: 14 }
            : null
        });
      } catch (e) {
        return send(res, 400, { error: e.message });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createOrganizationsRoutes };
