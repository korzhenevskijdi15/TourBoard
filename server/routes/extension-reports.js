"use strict";

// Сбои парсеров расширения Chrome: приём отчётов от расширения и раздел
// «Сбои расширения» в кабинете Создателя (см. ../extension-reports.js).

const { recordParserReport, listParserReports, resolveParserReport } = require("../extension-reports");
const { NOT_HANDLED } = require("./not-handled");

// Не больше 60 отчётов в час с одного IP: приём отчётов открыт без входа.
const REPORTS_PER_HOUR = 60;
const hitsByIp = new Map();
function reportAllowed(ip) {
  const now = Date.now(),
    hour = 3600000;
  const hits = (hitsByIp.get(ip) || []).filter((t) => now - t < hour);
  if (hits.length >= REPORTS_PER_HOUR) {
    hitsByIp.set(ip, hits);
    return false;
  }
  hits.push(now);
  hitsByIp.set(ip, hits);
  if (hitsByIp.size > 5000)
    for (const [key, list] of hitsByIp) if (!list.some((t) => now - t < hour)) hitsByIp.delete(key);
  return true;
}

function createExtensionReportsRoutes(context) {
  return async function handleExtensionReportsRoute(req, res, u) {
    const { body, currentUser, pgStore, requireUser, send } = context;
    if (req.method === "POST" && u.pathname === "/api/extension/parser-reports") {
      const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "")
        .split(",")[0]
        .trim();
      if (!reportAllowed(ip)) return send(res, 429, { error: "Слишком много отчётов" });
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
    return NOT_HANDLED;
  };
}

module.exports = { createExtensionReportsRoutes };
