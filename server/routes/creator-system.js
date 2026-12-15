"use strict";

// Инструменты Создателя: мониторинг VPS, контроль базы данных и журнал событий.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const fs = require("fs");
const os = require("os");
const { createCreatorEventsXlsx } = require("../creator-event-export");

const { NOT_HANDLED } = require("./not-handled");

function createCreatorSystemRoutes(context) {
  return async function handleCreatorSystemRoute(req, res, u, db) {
    const { calculateCpuUsage, pgStore, readProcCpuCounters, readProcMemory, requireUser, send } = context;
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
          await context.pendingDbWrite;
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
    return NOT_HANDLED;
  };
}

module.exports = { createCreatorSystemRoutes };
