"use strict";

// CRM: проверка доступа и передача запросов /api/crm/* обработчику из server/crm/routes.js.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const { crmAccessState } = require("../crm/access");

const { NOT_HANDLED } = require("./not-handled");

function createCrmRoutes(context) {
  return async function handleCrmRoute(req, res, u, db) {
    const { crmHandler, currentUser, pgStore, read, send } = context;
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
    return NOT_HANDLED;
  };
}

module.exports = { createCrmRoutes };
