"use strict";

// Пользователи организации: создание пользователей Создателем, менеджеры Администратора.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const {
  organizationIdForMember,
  isPrimaryAdmin,
  isOrganizationEmployee
} = require("../services/organization-membership");
const { changeOrganizationRole } = require("../services/data-store");
const { subtractCalendarMonths } = require("../tariff-change");
const { DEFAULT_TIME_ZONE, localDateEndToISOString, normalizeTimeZone } = require("../time-zone");

const { NOT_HANDLED } = require("./not-handled");

function createTeamRoutes(context) {
  return async function handleTeamRoute(req, res, u, db) {
    const {
      body,
      defaultOrganization,
      orgIdFor,
      organizationUserCount,
      organizationUserLimit,
      passwordResetCodes,
      passwordResetTokens,
      passwordHash,
      passwordValid,
      personalKeys,
      pgStore,
      recordAccessEvent,
      recordSystemEvent,
      recordTariffAssignment,
      requireAdmin,
      requireUser,
      safeUser,
      send,
      sessions,
      validateUsername,
      write
    } = context;
    if (req.method === "GET" && u.pathname === "/api/users") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      const users = Object.values(db.users || {})
        .filter((x) => x.role === "admin" || x.role === "manager")
        .map((x) => ({
          ...safeUser(x),
          adminName: isOrganizationEmployee(x)
            ? db.users?.[x.adminId]?.name || db.users?.[x.adminId]?.username || ""
            : ""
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
            accessExpiresAt = require("../order-provisioning").addCalendarMonths(accessStartsAt, periodMonths);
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
        if (!isPrimaryAdmin(admin)) return send(res, 400, { error: "Укажите действующий ID администратора" });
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
          organizationId: admin.id,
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
    if (req.method === "GET" && u.pathname === "/api/managers") {
      const user = requireAdmin(req, res);
      if (!user) return;
      const organizationId = organizationIdForMember(user);
      const employees = Object.values(db.users || {}).filter(
        (x) => isOrganizationEmployee(x) && organizationIdForMember(x) === organizationId && !x.disabled
      );
      // The CRM's assignment selectors continue to receive employees only.
      const owner = db.users?.[organizationId];
      const list =
        u.searchParams.get("includeOwner") === "1" && isPrimaryAdmin(owner) ? [owner, ...employees] : employees;
      return send(res, 200, list.map(safeUser));
    }
    const roleMatch = u.pathname.match(/^\/api\/managers\/([^/]+)\/role$/);
    if (req.method === "PATCH" && roleMatch) {
      let actor = requireAdmin(req, res);
      if (!actor) return;
      try {
        const input = await body(req);
        if (!["admin", "manager"].includes(input.role) || !["admin", "manager"].includes(input.expectedRole))
          return send(res, 400, { error: "Выберите допустимую роль" });
        if (input.confirmed !== true) return send(res, 400, { error: "Подтвердите изменение роли" });
        actor = requireAdmin(req, res);
        if (!actor) return;
        const organizationId = organizationIdForMember(actor);
        const targetId = decodeURIComponent(roleMatch[1]);
        if (targetId === organizationId)
          return send(res, 403, { error: "Роль основного администратора изменить нельзя" });
        const target = db.users?.[targetId];
        if (!isOrganizationEmployee(target) || organizationIdForMember(target) !== organizationId || target.disabled)
          return send(res, 404, { error: "Сотрудник не найден" });
        const result = await changeOrganizationRole({
          organizationId,
          actorId: actor.id,
          targetId,
          role: input.role,
          expectedRole: input.expectedRole
        });
        if (result.status !== 200) return send(res, result.status, { error: result.error });
        if (result.changed) {
          passwordResetCodes.delete(targetId);
          for (const [token, grant] of passwordResetTokens)
            if (grant.userId === targetId) passwordResetTokens.delete(token);
        }
        return send(res, 200, { ok: true, user: safeUser(result.user), changed: result.changed });
      } catch (error) {
        console.error("Organization role change:", error.message);
        return send(res, 503, { error: "Не удалось изменить роль сотрудника" });
      }
    }
    const managerDeleteMatch = u.pathname.match(/^\/api\/managers\/([^/]+)$/);
    if (req.method === "DELETE" && managerDeleteMatch) {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const managerId = decodeURIComponent(managerDeleteMatch[1]),
        manager = db.users?.[managerId];
      const organizationId = orgIdFor(admin);
      if (managerId === organizationId || managerId === admin.id)
        return send(res, 403, { error: "Нельзя удалить основной аккаунт или собственную учётную запись" });
      if (!isOrganizationEmployee(manager) || organizationIdForMember(manager) !== organizationId || manager.disabled)
        return send(res, 404, { error: "Менеджер не найден" });
      const input = await body(req),
        replacementManagerId = input.replacementManagerId ? String(input.replacementManagerId) : null;
      if (replacementManagerId) {
        const replacement = db.users?.[replacementManagerId];
        if (
          !replacement ||
          !isOrganizationEmployee(replacement) ||
          organizationIdForMember(replacement) !== organizationId ||
          replacement.disabled ||
          replacement.id === manager.id
        )
          return send(res, 400, {
            error: "Выберите действующего менеджера этой организации для передачи сделок и задач"
          });
      }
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
          item.adminId = organizationId;
          item.organizationId = item.organizationId || organizationId;
          item.managerId = admin.managerId || null;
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
        await context.pendingDbWrite;
      } catch (error) {
        console.error("Manager disable app-state persistence error:", error.message);
        return send(res, 503, { error: "Менеджер отключён, но обновление данных организации завершилось с ошибкой" });
      }
      return send(res, 200, { ok: true, disabled: true, reassignedTo: replacementManagerId });
    }
    if (req.method === "POST" && u.pathname === "/api/managers") {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const organizationId = orgIdFor(admin);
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
          adminId: organizationId,
          organizationId,
          name,
          settings: { ...Object.fromEntries(personalKeys.map((k) => [k, ""])), name },
          createdAt: new Date().toISOString()
        };
        if (
          organizationUserLimit(db, organizationId) !== null &&
          organizationUserCount(db, organizationId) >= organizationUserLimit(db, organizationId)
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
    return NOT_HANDLED;
  };
}

module.exports = { createTeamRoutes };
