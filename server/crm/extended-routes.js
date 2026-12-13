"use strict";

const crypto = require("crypto");

const DEFAULT_SETTINGS = {
  managers_can_view_all_deals: false,
  manager_permissions: { operator_payments: false, refunds: false, close_operator_settlement: false, manage_inbox: false },
  signal_thresholds: { debt_before_departure_days: 7 },
  loss_reasons: [],
  notifications: {}
};
const SENSITIVE_KEY = /(password|token|passport|сертификат|паспорт|cardnumber|card_number|cvv|cvc|bankaccount|bank_account|paymentdetail|payment_detail)/i;
const TASK_TYPES = new Set(["call", "reminder", "payment", "debt", "birthday", "feedback", "other"]);

function obj(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function id(prefix) { return prefix + "_" + crypto.randomBytes(12).toString("hex"); }
function err(statusCode, message, code) { const e = new Error(message); e.statusCode = statusCode; if (code) e.code = code; return e; }
function cleanDraft(value, depth = 0) {
  if (depth > 8) return null;
  if (Array.isArray(value)) return value.slice(0, 100).map(v => cleanDraft(v, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value).slice(0, 200)) {
      if (SENSITIVE_KEY.test(key)) continue;
      out[String(key).slice(0, 100)] = cleanDraft(val, depth + 1);
    }
    return out;
  }
  if (typeof value === "string") return value.slice(0, 10000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return null;
}

function createCrmExtendedHandler({ pool, requireCrmUser, send, body }) {
  async function auth(req, res, write = false) {
    const first = requireCrmUser(req, res, { hasCrmData: true });
    if (!first) return null;
    const present = await pool.query(
      `SELECT EXISTS (
        SELECT 1 FROM crm_deals WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_tasks WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_client_profiles WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_payment_plans WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_payments WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_events WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_inbox WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_drafts WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_settings WHERE organization_id=$1
      ) AS present`, [first.organizationId]);
    return requireCrmUser(req, res, { hasCrmData: present.rows[0]?.present === true, write }) || null;
  }

  async function canSeeDeal(db, dealId, authUser, lock = false) {
    const result = await db.query(
      `SELECT id,client_id,manager_id,stage,version FROM crm_deals
       WHERE id=$1 AND organization_id=$2 ${lock ? "FOR UPDATE" : ""}`,
      [dealId, authUser.organizationId]
    );
    if (!result.rowCount) return null;
    const deal = result.rows[0];
    if (authUser.user.role === "manager" && deal.manager_id && deal.manager_id !== authUser.user.id) return null;
    return deal;
  }

  function taskVisibilitySql(authUser, taskAlias = "t", dealAlias = "d") {
    if (authUser.user.role !== "manager") return { sql: "TRUE", params: [] };
    return {
      sql: `(${taskAlias}.assignee_id=$2 OR
        (${taskAlias}.assignee_id IS NULL AND ${taskAlias}.deal_id IS NOT NULL AND
          (${dealAlias}.manager_id IS NULL OR ${dealAlias}.manager_id=$2)))`,
      params: [authUser.organizationId, authUser.user.id]
    };
  }

  async function tasks(req, res, u, authUser) {
    if (req.method === "GET") {
      const page = Math.max(1, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1);
      const limit = Math.max(1, Math.min(100, Number.parseInt(u.searchParams.get("limit") || "50", 10) || 50));
      const offset = (page - 1) * limit;
      const status = u.searchParams.get("status") || "open";
      if (!["open", "completed", "all"].includes(status)) return send(res, 400, { error: "Неизвестный фильтр задач" });
      const visibility = taskVisibilitySql(authUser);
      const params = [authUser.organizationId, ...visibility.params.slice(1)];
      let statusSql = status === "open" ? "AND t.completed_at IS NULL" : status === "completed" ? "AND t.completed_at IS NOT NULL" : "";
      const result = await pool.query(
        `SELECT t.id,t.deal_id,t.client_id,t.assignee_id,t.type,t.text,t.due_at,t.completed_at,t.source,
                t.dedupe_key,t.suppressed_at,t.version,t.created_at,t.updated_at,d.manager_id AS deal_manager_id
         FROM crm_tasks t LEFT JOIN crm_deals d ON d.id=t.deal_id AND d.organization_id=t.organization_id
         WHERE t.organization_id=$1 AND ${visibility.sql} ${statusSql}
         ORDER BY t.completed_at NULLS FIRST,t.due_at NULLS LAST,t.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      );
      return send(res, 200, { items: result.rows.map(row => ({ ...row, unassignedDeal: !!row.deal_id && !row.deal_manager_id })), page, limit });
    }

    const input = await body(req);
    const dealId = input.dealId ? String(input.dealId) : null;
    const clientId = input.clientId ? String(input.clientId) : null;
    const assigneeId = input.assigneeId ? String(input.assigneeId) : (dealId && authUser.user.role === "manager" ? authUser.user.id : null);
    const type = String(input.type || "other");
    const text = String(input.text || "").trim().slice(0, 2000);
    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    if (!text || !TASK_TYPES.has(type) || (dueAt && !Number.isFinite(dueAt.getTime()))) return send(res, 400, { error: "Проверьте тип, текст и срок задачи." });
    if (!dealId && !clientId) return send(res, 400, { error: "Задача должна быть связана со сделкой или клиентом." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      let deal = null;
      if (dealId) {
        deal = await canSeeDeal(db, dealId, authUser, true);
        if (!deal) throw err(404, "Сделка не найдена");
      }
      if (clientId) {
        const c = await db.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [clientId, authUser.organizationId]);
        if (!c.rowCount) throw err(404, "Клиент не найден");
      }
      if (assigneeId) {
        const ucheck = await db.query("SELECT id FROM users WHERE id=$1 AND organization_id=$2", [assigneeId, authUser.organizationId]);
        if (!ucheck.rowCount) throw err(400, "Ответственный не найден в организации");
        if (authUser.user.role === "manager" && assigneeId !== authUser.user.id) throw err(403, "Менеджер может назначить задачу только себе");
      }
      const taskId = id("crm_task");
      await db.query(
        "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'manual')",
        [taskId, authUser.organizationId, dealId, clientId || deal?.client_id || null, assigneeId, type, text, dueAt?.toISOString() || null]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'task_created',$5,'user',$6::jsonb)",
        [id("crm_event"), authUser.organizationId, dealId, clientId || deal?.client_id || null, authUser.user.id, JSON.stringify({ taskId, type, dueAt: dueAt?.toISOString() || null })]
      );
      await db.query("COMMIT");
      return send(res, 201, { id: taskId, dealId, clientId: clientId || deal?.client_id || null, assigneeId, type, text, dueAt: dueAt?.toISOString() || null, version: 1 });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally { db.release(); }
  }

  async function updateTask(req, res, taskId, authUser) {
    const input = await body(req);
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const found = await db.query(
        `SELECT t.*,d.manager_id AS deal_manager_id,d.client_id AS deal_client_id
         FROM crm_tasks t LEFT JOIN crm_deals d ON d.id=t.deal_id AND d.organization_id=t.organization_id
         WHERE t.id=$1 AND t.organization_id=$2 FOR UPDATE OF t`,
        [taskId, authUser.organizationId]
      );
      if (!found.rowCount) throw err(404, "Задача не найдена");
      const task = found.rows[0];
      if (authUser.user.role === "manager" &&
          !(task.assignee_id === authUser.user.id || (task.assignee_id == null && task.deal_id && (!task.deal_manager_id || task.deal_manager_id === authUser.user.id)))) {
        throw err(404, "Задача не найдена");
      }
      if (Number(input.version) !== task.version) throw err(409, "Задача изменилась. Обновите данные.", "VERSION_CONFLICT");
      const nextAssignee = Object.prototype.hasOwnProperty.call(input, "assigneeId") ? (input.assigneeId || null) : task.assignee_id;
      if (nextAssignee) {
        const ucheck = await db.query("SELECT id FROM users WHERE id=$1 AND organization_id=$2", [nextAssignee, authUser.organizationId]);
        if (!ucheck.rowCount) throw err(400, "Ответственный не найден");
      }
      if (authUser.user.role === "manager" && nextAssignee && nextAssignee !== authUser.user.id) throw err(403, "Менеджер может назначить задачу только себе");
      if (authUser.user.role === "manager" && task.deal_id && !task.deal_manager_id) {
        await db.query("UPDATE crm_deals SET manager_id=$1,version=version+1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 AND manager_id IS NULL",
          [authUser.user.id, task.deal_id, authUser.organizationId]);
      }
      const nextText = Object.prototype.hasOwnProperty.call(input, "text") ? String(input.text || "").trim().slice(0, 2000) : task.text;
      const nextType = input.type == null ? task.type : String(input.type);
      const dueAt = input.dueAt === undefined ? task.due_at : (input.dueAt ? new Date(input.dueAt) : null);
      if (!nextText || !TASK_TYPES.has(nextType) || (dueAt && !Number.isFinite(new Date(dueAt).getTime()))) throw err(400, "Проверьте поля задачи");
      const completedAt = input.completed === true ? new Date() : input.completed === false ? null : task.completed_at;
      const updated = await db.query(
        "UPDATE crm_tasks SET text=$1,type=$2,due_at=$3,assignee_id=$4,completed_at=$5,version=version+1,updated_at=NOW() WHERE id=$6 AND organization_id=$7 AND version=$8 RETURNING version,updated_at",
        [nextText, nextType, dueAt ? new Date(dueAt).toISOString() : null, nextAssignee, completedAt, taskId, authUser.organizationId, task.version]
      );
      if (!updated.rowCount) throw err(409, "Задача изменилась. Обновите данные.", "VERSION_CONFLICT");
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'task_updated',$5,'user',$6::jsonb)",
        [id("crm_event"), authUser.organizationId, task.deal_id, task.client_id, authUser.user.id, JSON.stringify({ taskId, completed: !!completedAt, assigneeId: nextAssignee })]
      );
      await db.query("COMMIT");
      return send(res, 200, { id: taskId, version: updated.rows[0].version, completedAt, assigneeId: nextAssignee });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally { db.release(); }
  }

  async function today(req, res, authUser) {
    const visibility = taskVisibilitySql(authUser);
    const params = [authUser.organizationId, ...visibility.params.slice(1)];
    const tasksResult = await pool.query(
      `SELECT t.id,t.deal_id,t.client_id,t.assignee_id,t.type,t.text,t.due_at,t.completed_at,t.version,
              d.manager_id AS deal_manager_id
       FROM crm_tasks t LEFT JOIN crm_deals d ON d.id=t.deal_id AND d.organization_id=t.organization_id
       WHERE t.organization_id=$1 AND ${visibility.sql} AND t.completed_at IS NULL
         AND (t.due_at IS NULL OR t.due_at < NOW() + INTERVAL '30 days')
       ORDER BY t.due_at NULLS FIRST LIMIT 100`, params
    );
    const managerFilter = authUser.user.role === "manager" ? "AND d.manager_id=$2" : "";
    const financeParams = authUser.user.role === "manager" ? [authUser.organizationId, authUser.user.id] : [authUser.organizationId];
    const payments = await pool.query(
      `SELECT p.id,p.deal_id,p.amount,p.due_at,p.direction,d.manager_id
       FROM crm_payment_plans p JOIN crm_deals d ON d.id=p.deal_id AND d.organization_id=p.organization_id
       WHERE p.organization_id=$1 AND p.status IN ('expected','partial') AND p.due_at<=NOW()+INTERVAL '14 days'
       ${managerFilter} ORDER BY p.due_at LIMIT 50`, financeParams
    );
    const departures = await pool.query(
      `SELECT id,client_id,manager_id,destination,date_from,date_to,stage,sale_amount,version
       FROM crm_deals d WHERE organization_id=$1 AND stage='awaiting_departure' AND date_from BETWEEN CURRENT_DATE AND CURRENT_DATE+14
       ${managerFilter} ORDER BY date_from LIMIT 50`, financeParams
    );
    const inbox = await pool.query(
      "SELECT COUNT(*)::int AS count FROM crm_inbox WHERE organization_id=$1 AND status IN ('pending','manual_review','failed','deferred')",
      [authUser.organizationId]
    );
    return send(res, 200, { tasks: tasksResult.rows, upcomingPayments: payments.rows, upcomingDepartures: departures.rows, inboxCount: inbox.rows[0].count, signals: [] });
  }

  async function settings(req, res, authUser) {
    if (req.method === "GET") {
      const result = await pool.query("SELECT managers_can_view_all_deals,manager_permissions,signal_thresholds,loss_reasons,notifications,version,updated_at FROM crm_settings WHERE organization_id=$1", [authUser.organizationId]);
      const row = result.rows[0];
      return send(res, 200, row ? { managersCanViewAllDeals: row.managers_can_view_all_deals, managerPermissions: row.manager_permissions, signalThresholds: row.signal_thresholds, lossReasons: row.loss_reasons, notifications: row.notifications, version: row.version, updatedAt: row.updated_at } : { ...DEFAULT_SETTINGS, managersCanViewAllDeals: false, managerPermissions: DEFAULT_SETTINGS.manager_permissions, signalThresholds: DEFAULT_SETTINGS.signal_thresholds, lossReasons: [], notifications: {}, version: 0 });
    }
    if (authUser.user.role !== "admin") return send(res, 403, { error: "Настройки CRM доступны только администратору" });
    const input = await body(req);
    const version = Number(input.version);
    if (!Number.isInteger(version) || version < 0) return send(res, 400, { error: "Не указана версия настроек" });
    const managerPermissions = { ...DEFAULT_SETTINGS.manager_permissions };
    for (const key of Object.keys(managerPermissions)) managerPermissions[key] = obj(input.managerPermissions)[key] === true;
    const thresholds = { debt_before_departure_days: Math.max(0, Math.min(60, Number(obj(input.signalThresholds).debt_before_departure_days ?? 7) || 0)) };
    const lossReasons = Array.isArray(input.lossReasons) ? [...new Set(input.lossReasons.map(x => String(x).trim()).filter(Boolean))].slice(0, 100) : [];
    const notifications = obj(input.notifications);
    const managersCanViewAll = input.managersCanViewAllDeals === true;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const current = await db.query("SELECT version FROM crm_settings WHERE organization_id=$1 FOR UPDATE", [authUser.organizationId]);
      const currentVersion = current.rows[0]?.version || 0;
      if (version !== currentVersion) throw err(409, "Настройки CRM изменились. Обновите страницу.", "VERSION_CONFLICT");
      const nextVersion = currentVersion + 1;
      await db.query(
        `INSERT INTO crm_settings(id,organization_id,managers_can_view_all_deals,manager_permissions,signal_thresholds,loss_reasons,notifications,version)
         VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8)
         ON CONFLICT(organization_id) DO UPDATE SET managers_can_view_all_deals=EXCLUDED.managers_can_view_all_deals,
           manager_permissions=EXCLUDED.manager_permissions,signal_thresholds=EXCLUDED.signal_thresholds,
           loss_reasons=EXCLUDED.loss_reasons,notifications=EXCLUDED.notifications,version=EXCLUDED.version,updated_at=NOW()`,
        [id("crm_settings"), authUser.organizationId, managersCanViewAll, JSON.stringify(managerPermissions), JSON.stringify(thresholds), JSON.stringify(lossReasons), JSON.stringify(notifications), nextVersion]
      );
      await db.query("INSERT INTO crm_events(id,organization_id,type,actor_id,source,payload) VALUES($1,$2,'settings_updated',$3,'user',$4::jsonb)",
        [id("crm_event"), authUser.organizationId, authUser.user.id, JSON.stringify({ version: nextVersion, managersCanViewAllDeals: managersCanViewAll })]);
      await db.query("COMMIT");
      return send(res, 200, { managersCanViewAllDeals: managersCanViewAll, managerPermissions, signalThresholds: thresholds, lossReasons, notifications, version: nextVersion });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally { db.release(); }
  }

  async function drafts(req, res, u, authUser) {
    if (req.method === "GET") {
      const key = u.searchParams.get("draft_key");
      const entityType = u.searchParams.get("entity_type");
      const entityId = u.searchParams.get("entity_id");
      if (key || entityType || entityId) {
        if (key && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) return send(res, 400, { error: "Некорректный draft_key" });
        const result = await pool.query(
          `SELECT id,entity_type,entity_id,draft_key,draft_payload,version,expires_at,updated_at
           FROM crm_drafts WHERE organization_id=$1 AND user_id=$2 AND expires_at>NOW()
             AND ($3::uuid IS NULL OR draft_key=$3::uuid)
             AND ($4::text IS NULL OR entity_type=$4)
             AND ($5::text IS NULL OR entity_id=$5)
           ORDER BY updated_at DESC LIMIT 50`,
          [authUser.organizationId, authUser.user.id, key || null, entityType || null, entityId || null]
        );
        return send(res, 200, key || entityId ? (result.rows[0] || null) : { items: result.rows });
      }
      const result = await pool.query(
        "SELECT id,entity_type,entity_id,draft_key,draft_payload,version,expires_at,updated_at FROM crm_drafts WHERE organization_id=$1 AND user_id=$2 AND expires_at>NOW() ORDER BY updated_at DESC LIMIT 50",
        [authUser.organizationId, authUser.user.id]
      );
      return send(res, 200, { items: result.rows });
    }
    const input = await body(req);
    const entityType = String(input.entityType || "");
    const draftKey = String(input.draftKey || "");
    const entityId = input.entityId ? String(input.entityId) : null;
    if (!["client", "deal", "task"].includes(entityType) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draftKey)) return send(res, 400, { error: "Укажите entityType и корректный UUID draftKey" });
    const payload = cleanDraft(input.payload);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return send(res, 400, { error: "Черновик должен быть объектом" });
    const version = Number(input.version || 0);
    if (!Number.isInteger(version) || version < 0) return send(res, 400, { error: "Некорректная версия черновика" });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const found = await db.query(
        "SELECT * FROM crm_drafts WHERE organization_id=$1 AND user_id=$2 AND ((entity_type=$3 AND draft_key=$4::uuid) OR ($5::text IS NOT NULL AND entity_type=$3 AND entity_id=$5)) FOR UPDATE",
        [authUser.organizationId, authUser.user.id, entityType, draftKey, entityId]
      );
      const row = found.rows[0];
      if ((row?.version || 0) !== version) throw err(409, "Черновик изменился. Обновите данные.", "VERSION_CONFLICT");
      const nextVersion = version + 1;
      let saved;
      if (row) {
        saved = await db.query(
          "UPDATE crm_drafts SET entity_id=$1,draft_payload=$2::jsonb,version=$3,expires_at=NOW()+INTERVAL '30 days',updated_at=NOW() WHERE id=$4 RETURNING id,draft_key,version,expires_at",
          [entityId, JSON.stringify(payload), nextVersion, row.id]
        );
      } else {
        const draftId = id("crm_draft");
        saved = await db.query(
          "INSERT INTO crm_drafts(id,organization_id,user_id,entity_type,entity_id,draft_key,draft_payload,version,expires_at) VALUES($1,$2,$3,$4,$5,$6::uuid,$7::jsonb,1,NOW()+INTERVAL '30 days') RETURNING id,draft_key,version,expires_at",
          [draftId, authUser.organizationId, authUser.user.id, entityType, entityId, draftKey, JSON.stringify(payload)]
        );
      }
      await db.query("COMMIT");
      return send(res, 200, { ...saved.rows[0], entityType, entityId, payload });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.code === "23505") return send(res, 409, { error: "Черновик с таким объектом уже существует", code: "DRAFT_DUPLICATE" });
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally { db.release(); }
  }

  async function deleteDraft(req, res, draftId, authUser) {
    const result = await pool.query("DELETE FROM crm_drafts WHERE id=$1 AND organization_id=$2 AND user_id=$3 RETURNING id",
      [draftId, authUser.organizationId, authUser.user.id]);
    if (!result.rowCount) return send(res, 404, { error: "Черновик не найден" });
    return send(res, 200, { id: draftId, deleted: true });
  }

  async function reports(req, res, u, authUser) {
    const from = u.searchParams.get("from");
    const to = u.searchParams.get("to");
    const validDate = value => !value || /^\d{4}-\d{2}-\d{2}$/.test(value);
    if (!validDate(from) || !validDate(to) || (from && to && from > to)) return send(res, 400, { error: "Проверьте период отчёта" });
    const manager = authUser.user.role === "manager";
    const params = [authUser.organizationId];
    let scope = "";
    if (manager) { params.push(authUser.user.id); scope = " AND d.manager_id=$2"; }
    const dateParams = [...params];
    let dateSql = "";
    if (from) { dateParams.push(from); dateSql += ` AND d.created_at >= $${dateParams.length}::date`; }
    if (to) { dateParams.push(to); dateSql += ` AND d.created_at < ($${dateParams.length}::date + INTERVAL '1 day')`; }
    const summary = await pool.query(
      `SELECT d.stage,COUNT(*)::int AS deals,
        COALESCE(SUM(d.sale_amount),0)::bigint AS sales,
        AVG(d.sale_amount)::numeric(18,2) AS average_sale
       FROM crm_deals d WHERE d.organization_id=$1 ${scope} ${dateSql}
       GROUP BY d.stage ORDER BY d.stage`, dateParams
    );
    const financial = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN d.stage<>'refused' THEN d.sale_amount ELSE d.retention_amount END),0)::bigint AS due_customer,
        COALESCE(SUM(CASE WHEN d.operator_settlement_closed THEN d.operator_final_amount ELSE op.planned END),0)::bigint AS due_operator,
        COALESCE(SUM(CASE WHEN d.operator_settlement_closed AND d.sale_amount IS NOT NULL THEN d.sale_amount-d.operator_final_amount END),0)::bigint AS actual_commission,
        COALESCE(SUM(CASE WHEN NOT d.operator_settlement_closed AND op.planned IS NOT NULL AND d.sale_amount IS NOT NULL THEN d.sale_amount-op.planned END),0)::bigint AS expected_commission
       FROM crm_deals d LEFT JOIN (
         SELECT deal_id,SUM(amount)::bigint AS planned FROM crm_payment_plans
         WHERE organization_id=$1 AND direction='agency_to_operator' AND status<>'cancelled' GROUP BY deal_id
       ) op ON op.deal_id=d.id
       WHERE d.organization_id=$1 ${scope} ${dateSql}`, dateParams
    );
    const result = { period: { from: from || null, to: to || null }, stages: summary.rows, finance: financial.rows[0], scope: manager ? "own" : "organization" };
    if (u.searchParams.get("format") === "csv") {
      if (manager) return send(res, 403, { error: "CSV-экспорт доступен только администратору" });
      const rows = [["Этап", "Сделок", "Сумма продаж, коп."], ...summary.rows.map(r => [r.stage, r.deals, r.sales])];
      const csv = rows.map(row => row.map(value => {
        let v = String(value ?? "");
        if (/^[=+@\-]/.test(v)) v = "'" + v;
        return '"' + v.replace(/"/g, '""') + '"';
      }).join(";")).join("\r\n");
      await pool.query("INSERT INTO crm_events(id,organization_id,type,actor_id,source,payload) VALUES($1,$2,'report_exported',$3,'user',$4::jsonb)",
        [id("crm_event"), authUser.organizationId, authUser.user.id, JSON.stringify({ from, to, rows: summary.rowCount })]);
      res.setHeader?.("Content-Type", "text/csv; charset=utf-8");
      res.setHeader?.("Content-Disposition", 'attachment; filename="tourboard-crm-report.csv"');
      return res.end ? res.end("\uFEFF" + csv) : send(res, 200, { csv });
    }
    return send(res, 200, result);
  }

  return async function handleExtended(req, res, u) {
    if (u.pathname === "/api/crm/today" && req.method === "GET") {
      const a = await auth(req, res, false); return a ? today(req, res, a) : true;
    }
    if (u.pathname === "/api/crm/tasks" && ["GET", "POST"].includes(req.method)) {
      const a = await auth(req, res, req.method === "POST"); return a ? tasks(req, res, u, a) : true;
    }
    const taskMatch = u.pathname.match(/^\/api\/crm\/tasks\/([^/]+)$/);
    if (taskMatch && req.method === "PATCH") {
      const a = await auth(req, res, true); return a ? updateTask(req, res, decodeURIComponent(taskMatch[1]), a) : true;
    }
    if (u.pathname === "/api/crm/settings" && ["GET", "PUT"].includes(req.method)) {
      const a = await auth(req, res, req.method === "PUT"); return a ? settings(req, res, a) : true;
    }
    if (u.pathname === "/api/crm/drafts" && ["GET", "PUT"].includes(req.method)) {
      const a = await auth(req, res, req.method === "PUT"); return a ? drafts(req, res, u, a) : true;
    }
    const draftMatch = u.pathname.match(/^\/api\/crm\/drafts\/([^/]+)$/);
    if (draftMatch && req.method === "DELETE") {
      const a = await auth(req, res, true); return a ? deleteDraft(req, res, decodeURIComponent(draftMatch[1]), a) : true;
    }
    if (u.pathname === "/api/crm/reports/summary" && req.method === "GET") {
      const a = await auth(req, res, false); return a ? reports(req, res, u, a) : true;
    }
    return false;
  };
}

module.exports = { createCrmExtendedHandler, cleanDraft };
