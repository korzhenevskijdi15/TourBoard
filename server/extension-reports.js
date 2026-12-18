"use strict";

// Отчёты расширения Chrome о сбоях парсеров (см. extension/shared.js).
// Расширение присылает отчёт, если на сайте туроператора не нашлось нужное поле
// или сохранение предложения упало. Одинаковые отчёты схлопываются в одну строку.

const crypto = require("crypto");

// Сайты, для которых в расширении есть парсеры: отчёты с других адресов не принимаются.
const SITES = new Set([
  "delfin-tour.ru",
  "alean.ru",
  "bagtravels.ru",
  "multitour.ru",
  "tourvisor.ru",
  "pro.tourvisor.ru",
  "ostrovok.ru",
  "anextour.ru",
  "agent.anextour.ru",
  "tuionline.ru",
  "coral.ru",
  "pegast.ru",
  "agency.pegast.ru"
]);
const FIELDS = new Set(["hotel", "price", "room", "date", "nights", "meal"]);

function clean(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// Проверяет и нормализует отчёт. Возвращает null, если он не похож на отчёт расширения.
function parseParserReport(input) {
  const site = clean(input?.site, 100)
    .toLowerCase()
    .replace(/^www\./, "");
  if (!SITES.has(site)) return null;
  const kind = input?.kind === "error" ? "error" : input?.kind === "missing_fields" ? "missing_fields" : "";
  if (!kind) return null;
  const fields = [
    ...new Set((Array.isArray(input?.fields) ? input.fields : []).map((f) => clean(f, 20)).filter((f) => FIELDS.has(f)))
  ].sort();
  if (kind === "missing_fields" && !fields.length) return null;
  const parser = clean(input?.parser, 40).replace(/[^a-z0-9-]/gi, "");
  const message = kind === "error" ? clean(input?.message, 300) : "";
  const version = clean(input?.version, 20).replace(/[^0-9.]/g, "");
  let page = clean(input?.page, 200);
  if (!page.startsWith("/")) page = "";
  page = page.split(/[?#]/)[0];
  return { site, parser, kind, fields, message, version, page };
}

async function recordParserReport(pool, input, organizationId = null) {
  const report = parseParserReport(input);
  if (!report) return null;
  // Один и тот же сбой одной версии расширения — одна строка; новая версия — новая строка,
  // чтобы было видно, починило ли обновление проблему.
  const key = crypto
    .createHash("sha256")
    .update(JSON.stringify([report.site, report.parser, report.kind, report.fields, report.message, report.version]))
    .digest("hex");
  const org = organizationId ? String(organizationId) : null;
  const result = await pool.query(
    `INSERT INTO extension_parser_reports(id,report_key,site,parser,kind,fields,message,extension_version,last_page,last_organization_id,organization_ids)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $10::text IS NULL THEN '{}'::text[] ELSE ARRAY[$10::text] END)
     ON CONFLICT(report_key) DO UPDATE SET
       occurrences=extension_parser_reports.occurrences+1,
       last_seen_at=NOW(),
       last_page=EXCLUDED.last_page,
       last_organization_id=COALESCE(EXCLUDED.last_organization_id,extension_parser_reports.last_organization_id),
       organization_ids=CASE WHEN EXCLUDED.last_organization_id IS NULL OR EXCLUDED.last_organization_id=ANY(extension_parser_reports.organization_ids)
         OR cardinality(extension_parser_reports.organization_ids)>=50
         THEN extension_parser_reports.organization_ids
         ELSE extension_parser_reports.organization_ids||EXCLUDED.last_organization_id END,
       resolved_at=NULL
     RETURNING id,occurrences`,
    [
      "parser_report_" + crypto.randomBytes(10).toString("hex"),
      key,
      report.site,
      report.parser,
      report.kind,
      report.fields,
      report.message,
      report.version,
      report.page,
      org
    ]
  );
  return result.rows[0];
}

async function listParserReports(pool, { includeResolved = false } = {}) {
  const result = await pool.query(
    `SELECT id,site,parser,kind,fields,message,extension_version,last_page,occurrences,
            cardinality(organization_ids) AS organizations,first_seen_at,last_seen_at,resolved_at
       FROM extension_parser_reports
      WHERE $1::boolean OR resolved_at IS NULL
      ORDER BY (resolved_at IS NULL) DESC,last_seen_at DESC
      LIMIT 300`,
    [!!includeResolved]
  );
  return result.rows;
}

async function resolveParserReport(pool, id) {
  const result = await pool.query(
    "UPDATE extension_parser_reports SET resolved_at=NOW() WHERE id=$1 AND resolved_at IS NULL RETURNING id",
    [String(id || "")]
  );
  return result.rowCount > 0;
}

module.exports = { parseParserReport, recordParserReport, listParserReports, resolveParserReport };
