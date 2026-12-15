"use strict";

// Клиенты организации: список, создание, изменение, удаление.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");

const { NOT_HANDLED } = require("./not-handled");

function createClientsRoutes(context) {
  return async function handleClientsRoute(req, res, u, db) {
    const { body, collectionOwnerAllowed, pgStore, requireUser, send, write } = context;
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
        await context.pendingDbWrite;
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
    return NOT_HANDLED;
  };
}

module.exports = { createClientsRoutes };
