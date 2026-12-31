"use strict";

const crypto = require("crypto");
const { listFinancialSnapshots } = require("./financial-snapshots");
const { createCrmDocumentsHandler } = require("./documents");
const { organizationTimeZone, parseTaskDeadline } = require("./task-deadline");
const { CONTACT_OUTCOMES, recordFirstResponse, responseReport } = require("./first-response");

const DEFAULT_SETTINGS = {
  managers_can_view_all_deals: false,
  manager_permissions: {
    operator_payments: false,
    refunds: false,
    close_operator_settlement: false,
    manage_inbox: false
  },
  signal_thresholds: { debt_before_departure_days: 7 },
  loss_reasons: [],
  notifications: {}
};
const SENSITIVE_KEY =
  /(password|token|passport|сертификат|паспорт|cardnumber|card_number|cvv|cvc|bankaccount|bank_account|paymentdetail|payment_detail)/i;
const TASK_TYPES = new Set(["call", "reminder", "payment", "debt", "birthday", "feedback", "other"]);

const REPORT_STAGE_ORDER = [
  "new_lead",
  "collection_sent",
  "discussion",
  "booking",
  "payment",
  "awaiting_departure",
  "completed",
  "refused"
];
function buildReportStages(rows) {
  const byStage = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.stage, row]));
  const counts = new Map([...byStage].map(([stage, row]) => [stage, Number(row.deals) || 0]));
  return REPORT_STAGE_ORDER.map((stage, index) => {
    const row = byStage.get(stage) || {};
    const count = counts.get(stage) || 0;
    const denominator =
      stage === "refused"
        ? counts.get("new_lead") || 0
        : index > 0
          ? counts.get(REPORT_STAGE_ORDER[index - 1]) || 0
          : 0;
    return {
      stage,
      deals: count,
      sales: Number(row.sales) || 0,
      average_sale: row.average_sale == null ? null : Number(row.average_sale),
      conversion_from_previous: denominator > 0 ? Math.round((count / denominator) * 10000) / 100 : null
    };
  });
}
function resolveReportAnalyticsLevel(tariff, organization = {}) {
  const pilot = organization.crmPilotAccess;
  const pilotExpiresAt = new Date(pilot?.expiresAt || "").getTime();
  const activePilot =
    pilot?.enabled === true &&
    !!String(pilot.reason || "").trim() &&
    Number.isFinite(pilotExpiresAt) &&
    pilotExpiresAt > Date.now();
  if (organization.accessType === "trial" || activePilot) return "extended";
  const configured = String(tariff.analyticsLevel || "")
    .trim()
    .toLowerCase();
  if (configured) {
    if (/extended|advanced|расшир/i.test(configured)) return "extended";
    if (/basic|баз/i.test(configured)) return "basic";
    return "none";
  }
  const name = String(tariff.name || "").toLowerCase();
  if (/агентств/i.test(name)) return "extended";
  if (/команд/i.test(name)) return "basic";
  return "none";
}
function obj(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function id(prefix) {
  return prefix + "_" + crypto.randomBytes(12).toString("hex");
}
function err(statusCode, message, code) {
  const e = new Error(message);
  e.statusCode = statusCode;
  if (code) e.code = code;
  return e;
}
function cleanDraft(value, depth = 0) {
  if (depth > 8) return null;
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => cleanDraft(v, depth + 1));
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

function createCrmExtendedHandler({ pool, read, write, requireCrmUser, send, body }) {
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
      ) AS present`,
      [first.organizationId]
    );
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

  const taskGroupKeys = ["overdue", "today", "tomorrow", "later", "no_due"];

  // One snapshot of the same visible, open tasks supplies both counts and rows.
  // A date-only deadline is authoritative in the organization's calendar; an
  // explicit timestamp overdue earlier today belongs to the overdue group.
  async function groupedOpenTasks(authUser, { limit, offset = 0, group = "", dashboard = false }) {
    const visibility = taskVisibilitySql(authUser);
    const timeZone = organizationTimeZone(read, authUser.organizationId);
    const params = [authUser.organizationId, ...visibility.params.slice(1)];
    const tz = "$" + (params.length + 1);
    params.push(timeZone, limit, offset, group);
    const limitParam = "$" + (params.length - 2);
    const offsetParam = "$" + (params.length - 1);
    const groupParam = "$" + params.length;
    const day = "(NOW() AT TIME ZONE " + tz + ")::date";
    const dateOf = "COALESCE(t.due_on,(t.due_at AT TIME ZONE " + tz + ")::date)";
    const order = "due_at NULLS LAST,created_at DESC,id";
    const query = await pool.query(
      `WITH visible AS MATERIALIZED (
        SELECT t.id,t.deal_id,t.client_id,t.assignee_id,t.type,t.text,t.due_at,t.due_on::text AS due_on,
          t.result,t.contact_outcome,t.completed_at,t.source,t.dedupe_key,t.suppressed_at,t.version,t.created_at,t.updated_at,
          d.manager_id AS deal_manager_id,d.destination,d.stage,d.adults,d.children,d.date_from,
          c.payload->>'name' AS client_name,
          CASE
            WHEN t.due_on IS NULL AND t.due_at IS NULL THEN 'no_due'
            WHEN CASE WHEN t.due_on IS NOT NULL THEN t.due_on < ${day} ELSE t.due_at < NOW() END THEN 'overdue'
            WHEN ${dateOf} = ${day} THEN 'today'
            WHEN ${dateOf} = ${day} + 1 THEN 'tomorrow'
            ELSE 'later' END AS due_group
        FROM crm_tasks t LEFT JOIN crm_deals d ON d.id=t.deal_id AND d.organization_id=t.organization_id
        LEFT JOIN clients c ON c.id=COALESCE(t.client_id,d.client_id) AND c.organization_id=t.organization_id
        WHERE t.organization_id=$1 AND ${visibility.sql}
          AND t.completed_at IS NULL AND t.suppressed_at IS NULL
      ), ranked AS (
        SELECT visible.*,ROW_NUMBER() OVER (PARTITION BY due_group ORDER BY ${order}) AS group_rank
        FROM visible WHERE (${groupParam}='' OR due_group=${groupParam})
      ), selected AS (
        ${
          dashboard
            ? `SELECT * FROM ranked WHERE due_group IN ('overdue','today','no_due') OR due_at < NOW()+INTERVAL '30 days'
             ORDER BY CASE due_group WHEN 'overdue' THEN 0 WHEN 'today' THEN 1 WHEN 'no_due' THEN 2 ELSE 3 END,
               ${order} LIMIT ${limitParam} OFFSET ${offsetParam}`
            : `SELECT * FROM ranked WHERE group_rank > ${offsetParam}::int AND group_rank <= ${offsetParam}::int + ${limitParam}::int`
        }
      )
      SELECT COALESCE((SELECT jsonb_agg(to_jsonb(selected)-'group_rank'
        ORDER BY CASE due_group WHEN 'overdue' THEN 0 WHEN 'today' THEN 1 WHEN 'no_due' THEN 4 WHEN 'tomorrow' THEN 2 ELSE 3 END,
        ${order}) FROM selected),'[]'::jsonb) AS items,
        COALESCE((SELECT jsonb_object_agg(due_group,n) FROM
          (SELECT due_group,COUNT(*)::int AS n FROM visible GROUP BY due_group) counts),'{}'::jsonb) AS counts`,
      params
    );
    const row = query.rows[0];
    const counts = Object.fromEntries(taskGroupKeys.map((key) => [key, Number(row.counts[key] || 0)]));
    return {
      items: row.items.map((task) => ({ ...task, unassignedDeal: !!task.deal_id && !task.deal_manager_id })),
      counts,
      total: Object.values(counts).reduce((sum, count) => sum + count, 0),
      timeZone
    };
  }

  async function tasks(req, res, u, authUser) {
    if (req.method === "GET") {
      const page = Math.max(1, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1);
      const limit = Math.max(1, Math.min(100, Number.parseInt(u.searchParams.get("limit") || "50", 10) || 50));
      const offset = (page - 1) * limit;
      const status = u.searchParams.get("status") || "open";
      if (!["open", "completed", "all"].includes(status)) return send(res, 400, { error: "Неизвестный фильтр задач" });
      const grouped = u.searchParams.get("grouped") === "1";
      const group = u.searchParams.get("group") || "";
      if (grouped || group) {
        if (status !== "open" || (group && !taskGroupKeys.includes(group)))
          return send(res, 400, { error: "Неизвестная группа открытых задач" });
        const rawOffset = u.searchParams.get("offset");
        const groupOffset = rawOffset == null ? offset : Number(rawOffset);
        if (!Number.isSafeInteger(groupOffset) || groupOffset < 0 || groupOffset > 1000000)
          return send(res, 400, { error: "Некорректная страница задач" });
        const data = await groupedOpenTasks(authUser, { limit, offset: groupOffset, group });
        return send(res, 200, { ...data, page, limit, offset: groupOffset, group: group || null });
      }
      const visibility = taskVisibilitySql(authUser);
      const timeZone = organizationTimeZone(read, authUser.organizationId);
      const params = [authUser.organizationId, ...visibility.params.slice(1)];
      let statusSql =
        status === "open"
          ? "AND t.completed_at IS NULL AND t.suppressed_at IS NULL"
          : status === "completed"
            ? "AND t.completed_at IS NOT NULL"
            : "";
      const result = await pool.query(
        `SELECT t.id,t.deal_id,t.client_id,t.assignee_id,t.type,t.text,t.due_at,t.due_on::text AS due_on,t.result,t.contact_outcome,t.completed_at,t.source,
                t.dedupe_key,t.suppressed_at,t.version,t.created_at,t.updated_at,d.manager_id AS deal_manager_id,
                d.destination,c.payload->>'name' AS client_name
         FROM crm_tasks t LEFT JOIN crm_deals d ON d.id=t.deal_id AND d.organization_id=t.organization_id
         LEFT JOIN clients c ON c.id=COALESCE(t.client_id,d.client_id) AND c.organization_id=t.organization_id
         WHERE t.organization_id=$1 AND ${visibility.sql} ${statusSql}
         ORDER BY t.completed_at NULLS FIRST,t.due_at NULLS LAST,t.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      );
      return send(res, 200, {
        items: result.rows.map((row) => ({ ...row, unassignedDeal: !!row.deal_id && !row.deal_manager_id })),
        page,
        limit,
        timeZone
      });
    }

    const input = await body(req);
    const dealId = input.dealId ? String(input.dealId) : null;
    const clientId = input.clientId ? String(input.clientId) : null;
    const assigneeId = input.assigneeId
      ? String(input.assigneeId)
      : dealId && authUser.user.role === "manager"
        ? authUser.user.id
        : null;
    const type = String(input.type || "other");
    const text = String(input.text || "")
      .trim()
      .slice(0, 2000);
    let deadline;
    try {
      deadline = parseTaskDeadline(input, organizationTimeZone(read, authUser.organizationId));
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
    const { dueAt, dueOn } = deadline;
    if (!text || !TASK_TYPES.has(type)) return send(res, 400, { error: "Проверьте тип, текст и срок задачи." });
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
        const c = await db.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [
          clientId,
          authUser.organizationId
        ]);
        if (!c.rowCount) throw err(404, "Клиент не найден");
        if (deal && deal.client_id !== clientId) throw err(422, "Клиент задачи должен совпадать с клиентом сделки");
      }
      if (assigneeId) {
        const ucheck = await db.query(
          "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
          [assigneeId, authUser.organizationId]
        );
        if (!ucheck.rowCount) throw err(400, "Ответственный не найден в организации");
        if (authUser.user.role === "manager" && assigneeId !== authUser.user.id)
          throw err(403, "Менеджер может назначить задачу только себе");
      }
      const taskId = id("crm_task");
      await db.query(
        "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,due_on,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'manual')",
        [
          taskId,
          authUser.organizationId,
          dealId,
          clientId || deal?.client_id || null,
          assigneeId,
          type,
          text,
          dueAt,
          dueOn
        ]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'task_created',$5,'user',$6::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          dealId,
          clientId || deal?.client_id || null,
          authUser.user.id,
          JSON.stringify({ taskId, type, dueAt, dueOn })
        ]
      );
      await db.query("COMMIT");
      return send(res, 201, {
        id: taskId,
        dealId,
        clientId: clientId || deal?.client_id || null,
        assigneeId,
        type,
        text,
        dueAt,
        dueOn,
        version: 1
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function updateTask(req, res, taskId, authUser) {
    const input = await body(req);
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      // Finance reconciliation takes the deal lock before changing automatic payment reminders.
      // Match that order when a manager edits one of those reminders, without changing manual tasks.
      const paymentReminder = await db.query(
        "SELECT deal_id FROM crm_tasks WHERE id=$1 AND organization_id=$2 AND source='signal' AND dedupe_key LIKE 'payment-reminder:%'",
        [taskId, authUser.organizationId]
      );
      if (paymentReminder.rows[0]?.deal_id) {
        await db.query("SELECT id FROM crm_deals WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
          paymentReminder.rows[0].deal_id,
          authUser.organizationId
        ]);
      }
      const found = await db.query(
        `SELECT t.*,t.due_on::text AS due_on,d.manager_id AS deal_manager_id,d.client_id AS deal_client_id
         FROM crm_tasks t LEFT JOIN crm_deals d ON d.id=t.deal_id AND d.organization_id=t.organization_id
         WHERE t.id=$1 AND t.organization_id=$2 FOR UPDATE OF t`,
        [taskId, authUser.organizationId]
      );
      if (!found.rowCount) throw err(404, "Задача не найдена");
      const task = found.rows[0];
      if (
        authUser.user.role === "manager" &&
        !(
          task.assignee_id === authUser.user.id ||
          (task.assignee_id == null &&
            task.deal_id &&
            (!task.deal_manager_id || task.deal_manager_id === authUser.user.id))
        )
      ) {
        throw err(404, "Задача не найдена");
      }
      if (Number(input.version) !== task.version)
        throw err(409, "Задача изменилась. Обновите данные.", "VERSION_CONFLICT");
      const nextAssignee = Object.prototype.hasOwnProperty.call(input, "assigneeId")
        ? input.assigneeId || null
        : task.assignee_id;
      if (nextAssignee) {
        const ucheck = await db.query(
          "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
          [nextAssignee, authUser.organizationId]
        );
        if (!ucheck.rowCount) throw err(400, "Ответственный не найден");
      }
      if (authUser.user.role === "manager" && nextAssignee && nextAssignee !== authUser.user.id)
        throw err(403, "Менеджер может назначить задачу только себе");
      if (authUser.user.role === "manager" && task.deal_id && !task.deal_manager_id) {
        await db.query(
          "UPDATE crm_deals SET manager_id=$1,version=version+1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 AND manager_id IS NULL",
          [authUser.user.id, task.deal_id, authUser.organizationId]
        );
      }
      const nextText = Object.prototype.hasOwnProperty.call(input, "text")
        ? String(input.text || "")
            .trim()
            .slice(0, 2000)
        : task.text;
      const nextType = input.type == null ? task.type : String(input.type);
      const timeZone = organizationTimeZone(read, authUser.organizationId);
      let deadline;
      try {
        deadline = parseTaskDeadline(input, timeZone, task);
      } catch (error) {
        throw err(400, error.message);
      }
      const { dueAt, dueOn } = deadline;
      if (!nextText || !TASK_TYPES.has(nextType)) throw err(400, "Проверьте поля задачи");
      const completedAt = input.completed === true ? new Date() : input.completed === false ? null : task.completed_at;
      if (Object.prototype.hasOwnProperty.call(input, "result") && !completedAt)
        throw err(400, "Результат записывается при завершении задачи");
      const result = !completedAt
        ? null
        : Object.prototype.hasOwnProperty.call(input, "result")
          ? String(input.result || "")
              .trim()
              .slice(0, 2000) || null
          : task.result;
      const hasOutcome = Object.prototype.hasOwnProperty.call(input, "contactOutcome");
      if (
        hasOutcome &&
        (input.completed !== true ||
          task.completed_at ||
          task.suppressed_at ||
          task.type !== "call" ||
          nextType !== "call" ||
          (input.contactOutcome !== null && !CONTACT_OUTCOMES.has(input.contactOutcome)))
      )
        throw err(400, "Итог контакта можно указать при завершении открытой задачи звонка");
      const contactOutcome =
        completedAt && nextType === "call" ? (hasOutcome ? input.contactOutcome : task.contact_outcome) : null;
      let followUp = null;
      if (input.followUp != null) {
        if (input.completed !== true || task.completed_at || !input.followUp || typeof input.followUp !== "object")
          throw err(400, "Следующий контакт можно назначить при завершении открытой задачи");
        const text = String(input.followUp.text || "")
          .trim()
          .slice(0, 2000);
        let deadline;
        try {
          deadline = parseTaskDeadline(input.followUp, timeZone);
        } catch (error) {
          throw err(400, error.message);
        }
        if (!text || !deadline.dueAt) throw err(400, "Укажите текст и срок следующего контакта");
        followUp = { id: id("crm_task"), text, ...deadline };
      }
      const previousDueAt = task.due_at ? new Date(task.due_at).toISOString() : null;
      const deadlineChanged = dueAt !== previousDueAt || dueOn !== (task.due_on || null);
      const updated = await db.query(
        "UPDATE crm_tasks SET text=$1,type=$2,due_at=$3,assignee_id=$4,completed_at=$5,due_on=$9,result=$10,contact_outcome=$11,version=version+1,updated_at=NOW() WHERE id=$6 AND organization_id=$7 AND version=$8 RETURNING version,updated_at",
        [
          nextText,
          nextType,
          dueAt,
          nextAssignee,
          completedAt,
          taskId,
          authUser.organizationId,
          task.version,
          dueOn,
          result,
          contactOutcome
        ]
      );
      if (!updated.rowCount) throw err(409, "Задача изменилась. Обновите данные.", "VERSION_CONFLICT");
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'task_updated',$5,'user',$6::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          task.deal_id,
          task.client_id,
          authUser.user.id,
          JSON.stringify({
            taskId,
            text: nextText,
            completed: !!completedAt,
            assigneeId: nextAssignee,
            ...(deadlineChanged
              ? { previousDueAt, previousDueOn: task.due_on || null, dueAt, dueOn, deadlineChanged: true }
              : {}),
            ...(input.completed === true ? { result, ...(hasOutcome ? { contactOutcome } : {}) } : {})
          })
        ]
      );
      // A manager authorized to complete this assigned call can confirm its
      // outcome, including on an assigned task on another manager's deal.
      // No other deal fields are altered; client-only tasks never mark a deal.
      if (hasOutcome && contactOutcome === "answered" && task.deal_id) {
        await recordFirstResponse(db, {
          organizationId: authUser.organizationId,
          dealId: task.deal_id,
          actorId: authUser.user.id,
          taskId
        });
      }
      if (followUp) {
        await db.query(
          "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,due_on,source) VALUES($1,$2,$3,$4,$5,'call',$6,$7,$8,'manual')",
          [
            followUp.id,
            authUser.organizationId,
            task.deal_id,
            task.client_id,
            nextAssignee,
            followUp.text,
            followUp.dueAt,
            followUp.dueOn
          ]
        );
        await db.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'task_created',$5,'user',$6::jsonb)",
          [
            id("crm_event"),
            authUser.organizationId,
            task.deal_id,
            task.client_id,
            authUser.user.id,
            JSON.stringify({
              taskId: followUp.id,
              type: "call",
              dueAt: followUp.dueAt,
              dueOn: followUp.dueOn,
              previousTaskId: taskId
            })
          ]
        );
      }
      await db.query("COMMIT");
      return send(res, 200, {
        id: taskId,
        version: updated.rows[0].version,
        completedAt,
        assigneeId: nextAssignee,
        dueAt,
        dueOn,
        result,
        contactOutcome,
        followUpId: followUp?.id || null
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function markDealResponse(req, res, dealId, authUser) {
    const input = await body(req);
    if (input.confirmed !== true) return send(res, 400, { error: "Подтвердите, что ответ клиенту уже дан" });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      // Same write scope as the existing deal operations, regardless of
      // whether the manager is permitted to view all deals.
      const managerId = authUser.user.role === "manager" ? authUser.user.id : null;
      const found = await db.query(
        `SELECT response_tracking_enabled,stage FROM crm_deals
         WHERE id=$1 AND organization_id=$2 AND ($3::text IS NULL OR manager_id IS NULL OR manager_id=$3)
         FOR NO KEY UPDATE`,
        [dealId, authUser.organizationId, managerId]
      );
      if (!found.rowCount) throw err(404, "Сделка не найдена");
      if (!found.rows[0].response_tracking_enabled) throw err(422, "Заявка создана до запуска учёта первого ответа");
      const existing = await db.query(
        "SELECT created_at FROM crm_events WHERE organization_id=$1 AND deal_id=$2 AND type='first_response_recorded'",
        [authUser.organizationId, dealId]
      );
      let recordedAt = existing.rows[0]?.created_at || null;
      if (!recordedAt) {
        if (["completed", "refused"].includes(found.rows[0].stage))
          throw err(422, "Отметка доступна только в активной сделке");
        recordedAt = await recordFirstResponse(db, {
          organizationId: authUser.organizationId,
          dealId,
          actorId: authUser.user.id,
          managerId
        });
        // A concurrent task may have recorded the response first.
        if (!recordedAt) {
          const prior = await db.query(
            "SELECT created_at FROM crm_events WHERE organization_id=$1 AND deal_id=$2 AND type='first_response_recorded'",
            [authUser.organizationId, dealId]
          );
          recordedAt = prior.rows[0]?.created_at || null;
        }
      }
      if (!recordedAt) throw err(409, "Не удалось зафиксировать ответ. Обновите сделку.");
      await db.query("COMMIT");
      return send(res, 200, { id: dealId, firstResponseAt: recordedAt });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function today(req, res, authUser) {
    const taskData = await groupedOpenTasks(authUser, { limit: 100, dashboard: true });
    const managerFilter = authUser.user.role === "manager" ? "AND d.manager_id=$2" : "";
    const financeParams =
      authUser.user.role === "manager" ? [authUser.organizationId, authUser.user.id] : [authUser.organizationId];
    const payments = await pool.query(
      `SELECT p.id,p.deal_id,progress.balance AS amount,p.due_at,p.direction,d.manager_id
       FROM crm_payment_plans p JOIN crm_deals d ON d.id=p.deal_id AND d.organization_id=p.organization_id
       JOIN crm_payment_plan_progress($1,NULL) progress ON progress.plan_id=p.id
       WHERE p.organization_id=$1 AND progress.balance>0 AND p.due_at<=NOW()+INTERVAL '14 days'
       ${managerFilter} ORDER BY p.due_at LIMIT 50`,
      financeParams
    );
    const departures = await pool.query(
      `SELECT id,client_id,manager_id,destination,date_from,date_to,stage,sale_amount,version
       FROM crm_deals d WHERE organization_id=$1 AND stage='awaiting_departure' AND date_from BETWEEN CURRENT_DATE AND CURRENT_DATE+14
       ${managerFilter} ORDER BY date_from LIMIT 50`,
      financeParams
    );
    const inbox = await pool.query(
      "SELECT COUNT(*)::int AS count FROM crm_inbox WHERE organization_id=$1 AND status IN ('pending','manual_review','failed','deferred')",
      [authUser.organizationId]
    );
    const crmSettings = await pool.query(
      "SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1",
      [authUser.organizationId]
    );
    const managerCanViewAll =
      authUser.user.role === "manager" && crmSettings.rows[0]?.managers_can_view_all_deals === true;
    const signalScope = [
      authUser.organizationId,
      managerCanViewAll,
      authUser.user.role === "manager" ? authUser.user.id : null
    ];
    const signals = await pool.query(
      `SELECT e.id,e.type,e.deal_id,e.client_id,e.share_id,e.payload,e.created_at,
              c.payload->>'name' AS client_name,d.destination
       FROM crm_events e LEFT JOIN crm_deals d ON d.id=e.deal_id AND d.organization_id=e.organization_id
       LEFT JOIN clients c ON c.id=e.client_id AND c.organization_id=e.organization_id
       WHERE e.organization_id=$1 AND e.type IN ('share_first_opened','contact_clicked','request_received')
         AND e.created_at>=NOW()-INTERVAL '7 days'
         AND ($2::boolean OR $3::text IS NULL OR d.manager_id=$3 OR d.manager_id IS NULL)
       ORDER BY e.created_at DESC LIMIT 30`,
      signalScope
    );
    const shareSignals = await pool.query(
      `SELECT dc.deal_id,dc.client_id,dc.share_id,dc.sent_at,dc.title_snapshot,d.destination,c.payload->>'name' AS client_name,
              COUNT(e.id) FILTER (WHERE e.created_at>=NOW()-INTERVAL '24 hours')::int AS views_24h,
              COUNT(e.id)::int AS views
       FROM crm_deal_collections dc
       JOIN crm_deals d ON d.id=dc.deal_id AND d.organization_id=dc.organization_id
       JOIN clients c ON c.id=dc.client_id AND c.organization_id=dc.organization_id
       LEFT JOIN analytics_events e ON e.organization_id=dc.organization_id AND e.share_id=dc.share_id
         AND e.event_type='page_view' AND COALESCE(e.payload->>'viewerUserId','')=''
       WHERE dc.organization_id=$1 AND d.stage NOT IN ('completed','refused') AND dc.sent_at IS NOT NULL
         AND ($2::boolean OR $3::text IS NULL OR d.manager_id=$3 OR d.manager_id IS NULL)
       GROUP BY dc.deal_id,dc.client_id,dc.share_id,dc.sent_at,dc.title_snapshot,d.destination,c.payload->>'name'
       HAVING COUNT(e.id) FILTER (WHERE e.created_at>=NOW()-INTERVAL '24 hours')>=3
           OR (COUNT(e.id)=0 AND dc.sent_at<=NOW()-INTERVAL '48 hours')
       ORDER BY dc.sent_at DESC LIMIT 30`,
      signalScope
    );
    const computedSignals = shareSignals.rows.map((row) => ({
      id: "share:" + row.share_id,
      type: Number(row.views) === 0 ? "share_not_opened" : "share_many_opens",
      deal_id: row.deal_id,
      client_id: row.client_id,
      share_id: row.share_id,
      client_name: row.client_name,
      destination: row.destination,
      payload: {
        views: Number(row.views),
        views24h: Number(row.views_24h),
        sentAt: row.sent_at,
        title: row.title_snapshot
      },
      created_at: row.sent_at
    }));
    return send(res, 200, {
      tasks: taskData.items,
      taskCounts: taskData.counts,
      timeZone: taskData.timeZone,
      upcomingPayments: payments.rows,
      upcomingDepartures: departures.rows,
      inboxCount: inbox.rows[0].count,
      signals: computedSignals.concat(signals.rows)
    });
  }

  async function settings(req, res, authUser) {
    if (authUser.user.role !== "admin")
      return send(res, 403, { error: "Настройки CRM доступны только администратору" });
    if (req.method === "GET") {
      const result = await pool.query(
        "SELECT managers_can_view_all_deals,manager_permissions,signal_thresholds,loss_reasons,notifications,version,updated_at FROM crm_settings WHERE organization_id=$1",
        [authUser.organizationId]
      );
      const row = result.rows[0];
      return send(
        res,
        200,
        row
          ? {
              managersCanViewAllDeals: row.managers_can_view_all_deals,
              managerPermissions: row.manager_permissions,
              signalThresholds: row.signal_thresholds,
              lossReasons: row.loss_reasons,
              notifications: row.notifications,
              version: row.version,
              updatedAt: row.updated_at
            }
          : {
              managersCanViewAllDeals: false,
              managerPermissions: DEFAULT_SETTINGS.manager_permissions,
              signalThresholds: DEFAULT_SETTINGS.signal_thresholds,
              lossReasons: [],
              notifications: {},
              version: 0
            }
      );
    }
    const input = await body(req);
    const version = Number(input.version);
    if (!Number.isInteger(version) || version < 0) return send(res, 400, { error: "Не указана версия настроек" });
    const managerPermissions = { ...DEFAULT_SETTINGS.manager_permissions };
    for (const key of Object.keys(managerPermissions))
      managerPermissions[key] = obj(input.managerPermissions)[key] === true;
    const rawDebtDays = Number(obj(input.signalThresholds).debt_before_departure_days ?? 7);
    if (!Number.isInteger(rawDebtDays) || rawDebtDays < 0 || rawDebtDays > 60)
      return send(res, 400, { error: "Порог долга до вылета должен быть целым числом от 0 до 60 дней" });
    const thresholds = { debt_before_departure_days: rawDebtDays };
    const lossReasons = Array.isArray(input.lossReasons)
      ? [...new Set(input.lossReasons.map((x) => String(x).trim()).filter(Boolean))].slice(0, 100)
      : [];
    const notifications = Object.fromEntries(
      Object.entries(obj(input.notifications))
        .filter(([key, value]) => /^[a-zA-Z0-9_]{1,60}$/.test(key) && typeof value === "boolean")
        .slice(0, 100)
    );
    const managersCanViewAll = input.managersCanViewAllDeals === true;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const current = await db.query("SELECT version FROM crm_settings WHERE organization_id=$1 FOR UPDATE", [
        authUser.organizationId
      ]);
      const currentVersion = current.rows[0]?.version || 0;
      if (version !== currentVersion)
        throw err(409, "Настройки CRM изменились. Обновите страницу.", "VERSION_CONFLICT");
      const nextVersion = currentVersion + 1;
      await db.query(
        `INSERT INTO crm_settings(id,organization_id,managers_can_view_all_deals,manager_permissions,signal_thresholds,loss_reasons,notifications,version)
         VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8)
         ON CONFLICT(organization_id) DO UPDATE SET managers_can_view_all_deals=EXCLUDED.managers_can_view_all_deals,
           manager_permissions=EXCLUDED.manager_permissions,signal_thresholds=EXCLUDED.signal_thresholds,
           loss_reasons=EXCLUDED.loss_reasons,notifications=EXCLUDED.notifications,version=EXCLUDED.version,updated_at=NOW()`,
        [
          id("crm_settings"),
          authUser.organizationId,
          managersCanViewAll,
          JSON.stringify(managerPermissions),
          JSON.stringify(thresholds),
          JSON.stringify(lossReasons),
          JSON.stringify(notifications),
          nextVersion
        ]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,type,actor_id,source,payload) VALUES($1,$2,'settings_updated',$3,'user',$4::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          authUser.user.id,
          JSON.stringify({ version: nextVersion, managersCanViewAllDeals: managersCanViewAll })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, {
        managersCanViewAllDeals: managersCanViewAll,
        managerPermissions,
        signalThresholds: thresholds,
        lossReasons,
        notifications,
        version: nextVersion
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function drafts(req, res, u, authUser) {
    if (req.method === "GET") {
      const key = u.searchParams.get("draft_key");
      const entityType = u.searchParams.get("entity_type");
      const entityId = u.searchParams.get("entity_id");
      if (key || entityType || entityId) {
        if (key && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key))
          return send(res, 400, { error: "Некорректный draft_key" });
        const result = await pool.query(
          `SELECT id,entity_type,entity_id,draft_key,draft_payload,version,expires_at,updated_at
           FROM crm_drafts WHERE organization_id=$1 AND user_id=$2 AND expires_at>NOW()
             AND ($3::uuid IS NULL OR draft_key=$3::uuid)
             AND ($4::text IS NULL OR entity_type=$4)
             AND ($5::text IS NULL OR entity_id=$5)
           ORDER BY updated_at DESC LIMIT 50`,
          [authUser.organizationId, authUser.user.id, key || null, entityType || null, entityId || null]
        );
        return send(res, 200, key || entityId ? result.rows[0] || null : { items: result.rows });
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
    if (
      !["client", "deal", "task"].includes(entityType) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draftKey)
    )
      return send(res, 400, { error: "Укажите entityType и корректный UUID draftKey" });
    const payload = cleanDraft(input.payload);
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      return send(res, 400, { error: "Черновик должен быть объектом" });
    if (JSON.stringify(payload).length > 200000)
      return send(res, 413, { error: "Черновик превышает допустимый размер" });
    if (entityId) {
      if (entityType === "client") {
        const exists = await pool.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [
          entityId,
          authUser.organizationId
        ]);
        if (!exists.rowCount) return send(res, 404, { error: "Клиент для черновика не найден" });
      } else if (entityType === "deal") {
        if (!(await canSeeDeal(pool, entityId, authUser)))
          return send(res, 404, { error: "Сделка для черновика не найдена" });
      } else if (entityType === "task") {
        const exists = await pool.query("SELECT id FROM crm_tasks WHERE id=$1 AND organization_id=$2", [
          entityId,
          authUser.organizationId
        ]);
        if (!exists.rowCount) return send(res, 404, { error: "Задача для черновика не найдена" });
      }
    }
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
      if (e.code === "23505")
        return send(res, 409, { error: "Черновик с таким объектом уже существует", code: "DRAFT_DUPLICATE" });
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function deleteDraft(req, res, draftId, authUser) {
    const result = await pool.query(
      "DELETE FROM crm_drafts WHERE id=$1 AND organization_id=$2 AND user_id=$3 RETURNING id",
      [draftId, authUser.organizationId, authUser.user.id]
    );
    if (!result.rowCount) return send(res, 404, { error: "Черновик не найден" });
    return send(res, 200, { id: draftId, deleted: true });
  }

  async function reports(req, res, u, authUser) {
    if (authUser.access?.mode === "read_only")
      return send(res, 403, { error: "Отчёты CRM недоступны в режиме только чтения" });
    const state = typeof read === "function" ? read() : {};
    const organization = state.organizations?.[authUser.organizationId] || {};
    const tariff = state.tariffs?.[organization.tariffId] || {};
    const analyticsEntitlement = resolveReportAnalyticsLevel(tariff, organization);
    const advanced = analyticsEntitlement === "extended";
    const basic = analyticsEntitlement !== "none";
    if (!basic) return send(res, 403, { error: "Отчёты доступны на тарифах «Команда» и «Агентство»" });

    const manager = authUser.user.role === "manager";
    const managerSettings = manager
      ? await pool.query("SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1", [
          authUser.organizationId
        ])
      : { rows: [] };
    const managerCanViewAllDeals = managerSettings.rows[0]?.managers_can_view_all_deals === true;
    const ownScope = manager && !managerCanViewAllDeals;

    const from = u.searchParams.get("from");
    const to = u.searchParams.get("to");
    const validDate = (value) => {
      if (!value) return true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(value + "T00:00:00.000Z");
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    if (!validDate(from) || !validDate(to) || (from && to && from > to))
      return send(res, 400, { error: "Проверьте период отчёта" });

    const { localDateTimeToISOString, normalizeTimeZone } = require("../time-zone");
    const timeZone = normalizeTimeZone(
      organization.timeZone || organization.timezone || organization.time_zone || "Europe/Moscow"
    );
    const addOneDay = (value) => {
      const date = new Date(value + "T00:00:00.000Z");
      date.setUTCDate(date.getUTCDate() + 1);
      return date.toISOString().slice(0, 10);
    };
    const fromAt = from ? localDateTimeToISOString(from, 0, 0, 0, 0, timeZone) : null;
    const toExclusive = to ? localDateTimeToISOString(addOneDay(to), 0, 0, 0, 0, timeZone) : null;

    const responseFilter = u.searchParams.get("response") || "";
    const responseActive = u.searchParams.get("responseActive") || "";
    const afterAt = u.searchParams.get("responseAfterAt") || null;
    const afterId = u.searchParams.get("responseAfterId") || null;
    const cursorTimestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
    if (
      !["", "recorded", "missing"].includes(responseFilter) ||
      !["", "0", "1"].includes(responseActive) ||
      !!afterAt !== !!afterId ||
      ((afterAt || responseActive) && !responseFilter) ||
      (afterAt && (!cursorTimestamp.test(afterAt) || !Number.isFinite(Date.parse(afterAt)) || afterId.length > 200))
    )
      return send(res, 400, { error: "Проверьте фильтр первого ответа" });
    const responseOptions = {
      organizationId: authUser.organizationId,
      managerId: ownScope ? authUser.user.id : null,
      fromAt,
      toExclusive,
      filter: responseFilter,
      activeOnly: responseActive === "1",
      afterAt,
      afterId
    };
    const responseTracking = await responseReport(pool, responseOptions);
    if (responseFilter)
      return send(res, 200, { responseTracking, period: { from: from || null, to: to || null, timeZone } });

    const eventParams = [authUser.organizationId];
    const eventFilters = [];
    if (ownScope) {
      eventParams.push(authUser.user.id);
      eventFilters.push("COALESCE(NULLIF(e.payload->>'managerId',''),d.manager_id)=$" + eventParams.length);
    }
    if (fromAt) {
      eventParams.push(fromAt);
      eventFilters.push("e.created_at >= $" + eventParams.length + "::timestamptz");
    }
    if (toExclusive) {
      eventParams.push(toExclusive);
      eventFilters.push("e.created_at < $" + eventParams.length + "::timestamptz");
    }
    const eventWhere = eventFilters.length ? " AND " + eventFilters.join(" AND ") : "";
    const stageEvents = [
      "WITH stage_events AS (",
      " SELECT e.id,e.deal_id,",
      "   CASE WHEN e.type='deal_created' THEN 'new_lead' ELSE e.payload->>'newStage' END AS stage,",
      "   e.created_at,",
      "   COALESCE(NULLIF(e.payload->>'saleAmount','')::bigint,d.sale_amount) AS sale_amount,",
      "   COALESCE(NULLIF(e.payload->>'managerId',''),d.manager_id) AS manager_id,",
      "   COALESCE(NULLIF(e.payload->>'source',''),d.source) AS source,",
      "   COALESCE(NULLIF(e.payload->>'destination',''),d.destination) AS destination,",
      "   NULLIF(BTRIM(e.payload->>'reason'),'') AS event_reason,",
      "   NULLIF(BTRIM(d.loss_reason),'') AS current_reason",
      " FROM crm_events e JOIN crm_deals d ON d.id=e.deal_id AND d.organization_id=e.organization_id",
      " WHERE e.organization_id=$1",
      "   AND (e.type='deal_created' OR (e.type='deal_stage_changed' AND e.payload->>'newStage' IS NOT NULL))",
      eventWhere,
      "), period_stage_events AS (",
      " SELECT DISTINCT ON (deal_id,stage) * FROM stage_events",
      " ORDER BY deal_id,stage,created_at,id",
      ")"
    ].join("\n");

    const summary = await pool.query(
      stageEvents +
        [
          " SELECT stage,COUNT(*)::int AS deals,",
          "   COALESCE(SUM(sale_amount),0)::bigint AS sales,",
          "   AVG(sale_amount)::numeric(18,2) AS average_sale",
          " FROM period_stage_events GROUP BY stage"
        ].join("\n"),
      eventParams
    );
    const stages = buildReportStages(summary.rows);
    const stageCounts = new Map(stages.map((row) => [row.stage, row.deals]));

    const activity = {
      applications: stageCounts.get("new_lead") || 0,
      sales_count: stageCounts.get("booking") || 0,
      completed: stageCounts.get("completed") || 0,
      refused: stageCounts.get("refused") || 0
    };

    const sales = await pool.query(
      stageEvents +
        [
          ", first_sales AS (",
          " SELECT DISTINCT ON (deal_id) deal_id,created_at,sale_amount",
          " FROM stage_events WHERE stage='booking'",
          " ORDER BY deal_id,created_at,id",
          ")",
          " SELECT COUNT(*)::int AS deals,COALESCE(SUM(sale_amount),0)::bigint AS amount,",
          "   AVG(sale_amount)::numeric(18,2) AS average_amount",
          " FROM first_sales"
        ].join("\n"),
      eventParams
    );

    const financialParams = eventParams;
    const dealScope = ownScope ? " AND d.manager_id=$2" : "";
    const financial = await pool.query(
      stageEvents +
        [
          ", period_sales AS (SELECT deal_id FROM period_stage_events WHERE stage='booking')",
          ", payments AS (",
          " SELECT deal_id,",
          "   COALESCE(SUM(amount) FILTER (WHERE direction='customer_to_agency' AND voided_at IS NULL),0)::bigint AS customer_received,",
          "   COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_customer' AND voided_at IS NULL),0)::bigint AS customer_refunded,",
          "   COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_operator' AND voided_at IS NULL),0)::bigint AS operator_paid,",
          "   COALESCE(SUM(amount) FILTER (WHERE direction='operator_to_agency' AND voided_at IS NULL),0)::bigint AS operator_refunded",
          " FROM crm_payments WHERE organization_id=$1 GROUP BY deal_id",
          "), operator_plans AS (",
          " SELECT deal_id,COALESCE(SUM(amount),0)::bigint AS planned FROM crm_payment_plans",
          " WHERE organization_id=$1 AND direction='agency_to_operator' AND status<>'cancelled' GROUP BY deal_id",
          "), customer_plans AS (",
          " SELECT deal_id,COALESCE(SUM(amount),0)::bigint AS planned FROM crm_payment_plans",
          " WHERE organization_id=$1 AND direction='customer_to_agency' AND status<>'cancelled' GROUP BY deal_id",
          ")",
          " SELECT",
          "   COALESCE(SUM(GREATEST(0,COALESCE(CASE WHEN d.stage='refused' THEN d.retention_amount ELSE COALESCE(d.sale_amount,cp.planned) END,0)",
          "     -(COALESCE(p.customer_received,0)-COALESCE(p.customer_refunded,0)))) FILTER (WHERE d.stage<>'refused' OR d.retention_amount IS NOT NULL),0)::bigint AS customer_debt,",
          "   COALESCE(SUM(GREATEST(0,COALESCE(CASE WHEN d.operator_settlement_closed THEN d.operator_final_amount ELSE op.planned END,0)",
          "     -(COALESCE(p.operator_paid,0)-COALESCE(p.operator_refunded,0)))),0)::bigint AS operator_balance,",
          "   COALESCE(SUM(CASE WHEN d.operator_settlement_closed AND ps.deal_id IS NOT NULL AND ((d.stage='refused' AND d.retention_amount IS NOT NULL) OR (d.stage<>'refused' AND d.sale_amount IS NOT NULL))",
          "     THEN (CASE WHEN d.stage='refused' THEN d.retention_amount ELSE d.sale_amount END)-d.operator_final_amount ELSE 0 END),0)::bigint AS actual_commission,",
          "   COALESCE(SUM(CASE WHEN ps.deal_id IS NOT NULL AND NOT d.operator_settlement_closed AND d.stage<>'refused' AND op.planned IS NOT NULL AND d.sale_amount IS NOT NULL",
          "     THEN d.sale_amount-op.planned ELSE 0 END),0)::bigint AS expected_commission,",
          "   COALESCE(SUM(GREATEST(0,(COALESCE(p.customer_received,0)-COALESCE(p.customer_refunded,0))-COALESCE(CASE WHEN d.stage='refused' THEN d.retention_amount ELSE COALESCE(d.sale_amount,cp.planned) END,0))) FILTER (WHERE d.stage<>'refused' OR d.retention_amount IS NOT NULL),0)::bigint AS customer_refund_due,",
          "   COUNT(*) FILTER (WHERE d.stage='refused' AND (d.retention_amount IS NULL OR NOT d.operator_settlement_closed))::int AS unresolved_refusals",
          " FROM crm_deals d LEFT JOIN period_sales ps ON ps.deal_id=d.id LEFT JOIN payments p ON p.deal_id=d.id",
          " LEFT JOIN operator_plans op ON op.deal_id=d.id LEFT JOIN customer_plans cp ON cp.deal_id=d.id",
          " WHERE d.organization_id=$1 " + dealScope
        ].join("\n"),
      financialParams
    );

    const lossReasons = await pool.query(
      stageEvents +
        [
          " SELECT COALESCE(event_reason,current_reason,'Не указана') AS reason,",
          "   COUNT(DISTINCT deal_id)::int AS deals",
          " FROM period_stage_events WHERE stage='refused'",
          " GROUP BY COALESCE(event_reason,current_reason,'Не указана')",
          " ORDER BY deals DESC,reason"
        ].join("\n"),
      eventParams
    );

    let overdue = [];
    if (advanced) {
      const overdueParams = [authUser.organizationId];
      const overdueScope = ownScope ? (overdueParams.push(authUser.user.id), " AND d.manager_id=$2") : "";
      const result = await pool.query(
        [
          "SELECT p.direction,",
          "   CASE WHEN NOW()-p.due_at <= INTERVAL '7 days' THEN '1–7 дней'",
          "        WHEN NOW()-p.due_at <= INTERVAL '30 days' THEN '8–30 дней' ELSE 'Более 30 дней' END AS age_bucket,",
          "   COUNT(*)::int AS plans,",
          "   COALESCE(SUM(progress.balance),0)::bigint AS amount",
          " FROM crm_payment_plans p JOIN crm_deals d ON d.id=p.deal_id AND d.organization_id=p.organization_id",
          " JOIN crm_payment_plan_progress($1,NULL) progress ON progress.plan_id=p.id",
          " WHERE p.organization_id=$1 AND p.due_at<NOW() AND progress.balance>0" + overdueScope,
          " GROUP BY p.direction,age_bucket",
          " ORDER BY p.direction,MIN(p.due_at)"
        ].join("\n"),
        overdueParams
      );
      overdue = result.rows;
    }

    let effectiveness = [];
    if (advanced && !manager) {
      const result = await pool.query(
        stageEvents +
          [
            ", first_sales AS (",
            " SELECT DISTINCT ON (deal_id) deal_id,created_at,sale_amount,manager_id,source,destination",
            " FROM stage_events WHERE stage='booking'",
            " ORDER BY deal_id,created_at,id",
            ")",
            " SELECT 'manager' AS dimension,COALESCE(u.payload->>'name',u.payload->>'username','Без ответственного') AS label,",
            "   COUNT(*)::int AS deals,COALESCE(SUM(first_sales.sale_amount),0)::bigint AS sales_amount",
            " FROM first_sales LEFT JOIN users u ON u.id=first_sales.manager_id AND u.organization_id=$1",
            " GROUP BY label",
            " UNION ALL",
            " SELECT 'source' AS dimension,COALESCE(source,'Не указан') AS label,COUNT(*)::int AS deals,",
            "   COALESCE(SUM(sale_amount),0)::bigint AS sales_amount FROM first_sales GROUP BY label",
            " UNION ALL",
            " SELECT 'destination' AS dimension,COALESCE(destination,'Не указано') AS label,COUNT(*)::int AS deals,",
            "   COALESCE(SUM(sale_amount),0)::bigint AS sales_amount FROM first_sales GROUP BY label",
            " ORDER BY dimension,label"
          ].join("\n"),
        eventParams
      );
      effectiveness = result.rows;
    }

    const todayParts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date());
    const todayValues = Object.fromEntries(
      todayParts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value])
    );
    const localToday = todayValues.year + "-" + todayValues.month + "-" + todayValues.day;
    const historyDefaultFrom = new Date(Date.parse(localToday + "T00:00:00.000Z") - 29 * 86400000)
      .toISOString()
      .slice(0, 10);
    const financialHistory = await listFinancialSnapshots(pool, {
      organizationId: authUser.organizationId,
      scopeType: ownScope ? "manager" : "organization",
      managerId: ownScope ? authUser.user.id : null,
      from: from || historyDefaultFrom,
      to: to || localToday
    });

    const result = {
      period: { from: from || null, to: to || null, timeZone },
      financialHistory,
      responseTracking,
      stages,
      activity,
      sales: sales.rows[0],
      finance: { ...financial.rows[0], customer_overpayment: financial.rows[0]?.customer_refund_due },
      lossReasons: lossReasons.rows.map((row) => ({
        reason: row.reason,
        deals: Number(row.deals) || 0,
        share: activity.refused > 0 ? Math.round((Number(row.deals) / activity.refused) * 10000) / 100 : 0
      })),
      overdue,
      effectiveness,
      scope: ownScope ? "own" : "organization",
      level: advanced ? "extended" : "basic"
    };

    if (u.searchParams.get("format") === "csv") {
      if (manager) return send(res, 403, { error: "CSV-экспорт доступен только администратору" });
      const rows = [
        ["Раздел", "Показатель", "Значение"],
        ...stages.map((row) => ["Воронка", row.stage, row.deals]),
        ...stages.map((row) => [
          "Конверсия",
          row.stage,
          row.conversion_from_previous == null ? "—" : row.conversion_from_previous + "%"
        ]),
        ["Активность", "Заявки", activity.applications],
        ["Активность", "Продажи", sales.rows[0].deals],
        ["Продажи", "Сумма продаж, коп.", sales.rows[0].amount],
        ["Продажи", "Средний чек, коп.", sales.rows[0].average_amount],
        ["Активность", "Завершено", activity.completed],
        ["Активность", "Отказы", activity.refused],
        ["Первый ответ", "Новые заявки с учётом", responseTracking.total],
        ["Первый ответ", "Ответ зафиксирован", responseTracking.recorded],
        ["Первый ответ", "Ответ не зафиксирован (активные)", responseTracking.missingActive],
        ["Первый ответ", "Ответ не зафиксирован (закрытые)", responseTracking.missingClosed],
        ["Первый ответ", "Доля с отметкой, %", responseTracking.percentage ?? "—"],
        ["Первый ответ", "Медиана времени до отметки, сек.", responseTracking.medianSeconds ?? "—"],
        ["Долги", "Долг туристов, коп.", financial.rows[0].customer_debt],
        ["Долги", "Остаток оператору, коп.", financial.rows[0].operator_balance],
        ["Возвраты", "К возврату туристам, коп.", financial.rows[0].customer_refund_due],
        ["Отказы", "Отказы с незавершённым расчётом", financial.rows[0].unresolved_refusals],
        ["Комиссия", "Ожидаемая, коп.", financial.rows[0].expected_commission],
        ["Комиссия", "Фактическая, коп.", financial.rows[0].actual_commission],
        ...lossReasons.rows.map((row) => ["Отказы", row.reason, row.deals]),
        ...overdue.map((row) => ["Просрочки", row.direction + " / " + row.age_bucket, row.amount]),
        ...effectiveness.map((item) => [
          "Эффективность",
          item.dimension + " / " + item.label,
          String(item.deals) + " сделок; " + String(item.sales_amount) + " коп."
        ]),
        ...financialHistory.map((item) => [
          "Динамика задолженности",
          item.date,
          "Туристы: " +
            item.customer_debt +
            "; оператор: " +
            item.operator_balance +
            "; возврат: " +
            item.customer_refund_due
        ])
      ];
      const csv = rows
        .map((row) =>
          row
            .map((value) => {
              let v = String(value ?? "");
              if (/^[=+@\-]/.test(v)) v = "'" + v;
              return '"' + v.replace(/"/g, '""') + '"';
            })
            .join(";")
        )
        .join("\r\n");
      await pool.query(
        "INSERT INTO crm_events(id,organization_id,type,actor_id,source,payload) VALUES($1,$2,'report_exported',$3,'user',$4::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          authUser.user.id,
          JSON.stringify({ from, to, timeZone, rows: rows.length })
        ]
      );
      res.setHeader?.("Content-Type", "text/csv; charset=utf-8");
      res.setHeader?.("Content-Disposition", 'attachment; filename="tourboard-crm-report.csv"');
      return res.end ? res.end("\uFEFF" + csv) : send(res, 200, { csv });
    }
    return send(res, 200, result);
  }

  async function inboxAllowed(authUser) {
    if (authUser.user.role !== "manager") return true;
    const result = await pool.query("SELECT manager_permissions FROM crm_settings WHERE organization_id=$1", [
      authUser.organizationId
    ]);
    return obj(result.rows[0]?.manager_permissions).manage_inbox === true;
  }

  async function listInbox(req, res, u, authUser) {
    if (!(await inboxAllowed(authUser))) return send(res, 403, { error: "Нет разрешения на ручной разбор заявок" });
    const page = Math.max(1, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.max(1, Math.min(100, Number.parseInt(u.searchParams.get("limit") || "50", 10) || 50));
    const status = u.searchParams.get("status") || "";
    const allowed = new Set(["pending", "processing", "processed", "deferred", "manual_review", "failed"]);
    if (status && !allowed.has(status)) return send(res, 400, { error: "Неизвестный статус заявки" });
    const result = await pool.query(
      `SELECT id,request_id,share_id,status,attempts,next_attempt_at,last_error,processed_at,created_at,updated_at,version
       FROM crm_inbox WHERE organization_id=$1 AND ($2='' OR status=$2)
       ORDER BY created_at DESC,id LIMIT $3 OFFSET $4`,
      [authUser.organizationId, status, limit, (page - 1) * limit]
    );
    const count = await pool.query(
      "SELECT COUNT(*)::int AS total FROM crm_inbox WHERE organization_id=$1 AND ($2='' OR status=$2)",
      [authUser.organizationId, status]
    );
    return send(res, 200, { items: result.rows, page, limit, total: count.rows[0].total });
  }

  async function inboxDetail(req, res, inboxId, authUser) {
    if (!(await inboxAllowed(authUser))) return send(res, 403, { error: "Нет разрешения на ручной разбор заявок" });
    const result = await pool.query(
      "SELECT id,request_id,dedupe_key,share_id,payload,status,attempts,next_attempt_at,last_error,processed_at,resolution,version,created_at,updated_at FROM crm_inbox WHERE id=$1 AND organization_id=$2",
      [inboxId, authUser.organizationId]
    );
    if (!result.rowCount) return send(res, 404, { error: "Заявка не найдена" });
    return send(res, 200, result.rows[0]);
  }

  async function retryInbox(req, res, inboxId, authUser) {
    if (!(await inboxAllowed(authUser)))
      return send(res, 403, { error: "Нет разрешения на повторную обработку заявок" });
    const input = await body(req);
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const found = await db.query("SELECT * FROM crm_inbox WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
        inboxId,
        authUser.organizationId
      ]);
      if (!found.rowCount) throw err(404, "Заявка не найдена");
      const row = found.rows[0];
      if (Number(input.version) !== row.version)
        throw err(409, "Заявка изменилась. Обновите список.", "VERSION_CONFLICT");
      if (row.status === "processed") throw err(409, "Заявка уже обработана");
      if (row.status === "processing") throw err(409, "Заявка уже обрабатывается");
      await db.query(
        "UPDATE crm_inbox SET status='pending',attempts=0,next_attempt_at=NOW(),last_error=NULL,locked_at=NULL,version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2",
        [inboxId, authUser.organizationId]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,type,actor_id,source,payload) VALUES($1,$2,'inbox_retry_requested',$3,'user',$4::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          authUser.user.id,
          JSON.stringify({ inboxId, requestId: row.request_id, dedupeKey: row.dedupe_key })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, {
        id: inboxId,
        status: "pending",
        queued: true,
        idempotent: true,
        version: row.version + 1
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function resolveInbox(req, res, inboxId, authUser) {
    if (!(await inboxAllowed(authUser))) return send(res, 403, { error: "Нет разрешения на ручной разбор заявок" });
    const input = await body(req);
    const action = String(input.action || "");
    const reason = String(input.reason || "")
      .trim()
      .slice(0, 1000);
    if (!["link_client", "create_deal", "duplicate", "spam"].includes(action))
      return send(res, 400, { error: "Неизвестное решение по заявке" });
    if (["duplicate", "spam"].includes(action) && !reason)
      return send(res, 400, { error: "Для закрытия заявки укажите причину" });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const found = await db.query("SELECT * FROM crm_inbox WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
        inboxId,
        authUser.organizationId
      ]);
      if (!found.rowCount) throw err(404, "Заявка не найдена");
      const row = found.rows[0];
      if (Number(input.version) !== row.version)
        throw err(409, "Заявка изменилась. Обновите данные.", "VERSION_CONFLICT");
      if (row.status === "processed") throw err(409, "Заявка уже обработана");
      const payload = obj(row.payload);
      const contact = obj(payload.client || payload.contact || payload.customer || payload);
      let clientId = input.clientId ? String(input.clientId) : null;
      let dealId = null;
      if (action === "link_client" && !clientId) throw err(400, "Для привязки выберите существующего клиента");
      if (action === "link_client" || action === "create_deal") {
        if (clientId) {
          const clientCheck = await db.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [
            clientId,
            authUser.organizationId
          ]);
          if (!clientCheck.rowCount) throw err(404, "Клиент не найден в этой организации");
        } else {
          const name = String(contact.name || contact.fullName || "")
            .trim()
            .slice(0, 150);
          const phone = String(contact.phone || "")
            .trim()
            .slice(0, 80);
          const email = String(contact.email || "")
            .trim()
            .slice(0, 150);
          if (!name && !phone && !email) throw err(422, "В заявке нет контактов. Выберите существующего клиента.");
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err(422, "В заявке указан некорректный email");
          const phoneDigits = phone.replace(/\D/g, "");
          const matches = await db.query(
            `SELECT id FROM clients WHERE organization_id=$1 AND (
              ($2<>'' AND regexp_replace(coalesce(payload->>'phone',''),'[^0-9]','','g')=$2)
              OR ($3<>'' AND lower(coalesce(payload->>'email',''))=$3)
            ) ORDER BY id LIMIT 3`,
            [authUser.organizationId, phoneDigits, email.toLowerCase()]
          );
          if (matches.rowCount > 1)
            throw err(409, "Найдено несколько клиентов с совпадающими контактами. Выберите нужного клиента вручную.");
          clientId = matches.rows[0]?.id || null;
          if (!clientId) {
            clientId = id("client");
            await db.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
              clientId,
              authUser.organizationId,
              JSON.stringify({ name, phone, email, createdAt: new Date().toISOString(), source: "crm_inbox" })
            ]);
          }
        }
      }
      if (action === "link_client") {
        const existingDeal = await db.query(
          `SELECT id,manager_id FROM crm_deals WHERE organization_id=$1 AND client_id=$2
           AND stage NOT IN ('completed','refused')
           AND ($3::text IS NULL OR manager_id IS NULL OR manager_id=$3)
           ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
          [authUser.organizationId, clientId, authUser.user.role === "manager" ? authUser.user.id : null]
        );
        let managerId =
          authUser.user.role === "manager" ? authUser.user.id : input.managerId ? String(input.managerId) : null;
        if (managerId) {
          const manager = await db.query(
            "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
            [managerId, authUser.organizationId]
          );
          if (!manager.rowCount) throw err(400, "Ответственный менеджер не найден");
        }
        if (existingDeal.rowCount) {
          dealId = existingDeal.rows[0].id;
          if (!existingDeal.rows[0].manager_id && managerId)
            await db.query(
              "UPDATE crm_deals SET manager_id=$1,version=version+1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 AND manager_id IS NULL",
              [managerId, dealId, authUser.organizationId]
            );
        } else {
          dealId = id("crm_deal");
          const destination =
            String(payload.destination || payload.direction || "")
              .trim()
              .slice(0, 200) || null;
          await db.query(
            "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,source) VALUES($1,$2,$3,$4,'new_lead',$5,'website_request')",
            [dealId, authUser.organizationId, clientId, managerId, destination]
          );
        }
        await db.query(
          "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source,dedupe_key) VALUES($1,$2,$3,$4,$5,'call','Связаться',NOW()+INTERVAL '1 hour','inbox',$6) ON CONFLICT (organization_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",
          [id("crm_task"), authUser.organizationId, dealId, clientId, managerId, "inbox-contact:" + row.dedupe_key]
        );
      }
      if (action === "create_deal") {
        let managerId =
          authUser.user.role === "manager" ? authUser.user.id : input.managerId ? String(input.managerId) : null;
        if (managerId) {
          const manager = await db.query(
            "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
            [managerId, authUser.organizationId]
          );
          if (!manager.rowCount) throw err(400, "Ответственный менеджер не найден");
          if (authUser.user.role === "manager" && managerId !== authUser.user.id)
            throw err(403, "Менеджер может назначить только себя");
        }
        dealId = id("crm_deal");
        const destination =
          String(payload.destination || payload.direction || "")
            .trim()
            .slice(0, 200) || null;
        await db.query(
          "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,source) VALUES($1,$2,$3,$4,'new_lead',$5,'website_request')",
          [dealId, authUser.organizationId, clientId, managerId, destination]
        );
        await db.query(
          "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source,dedupe_key) VALUES($1,$2,$3,$4,$5,'call','Связаться',NOW()+INTERVAL '1 hour','inbox',$6) ON CONFLICT (organization_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",
          [id("crm_task"), authUser.organizationId, dealId, clientId, managerId, "inbox-contact:" + row.dedupe_key]
        );
      }
      const offerSnapshot = obj(payload.offer);
      if (dealId && Object.keys(offerSnapshot).length) {
        await db.query(
          "INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot,copied_at) VALUES($1,$2,$3,$4::jsonb,NOW()) ON CONFLICT(deal_id) DO UPDATE SET snapshot=EXCLUDED.snapshot,copied_at=EXCLUDED.copied_at,updated_at=NOW()",
          [id("crm_tour"), authUser.organizationId, dealId, JSON.stringify(offerSnapshot)]
        );
      }
      if (dealId && row.share_id) {
        const share = await db.query("SELECT collection_id FROM analytics_shares WHERE id=$1 AND organization_id=$2", [
          row.share_id,
          authUser.organizationId
        ]);
        if (share.rowCount) {
          const collection = share.rows[0].collection_id
            ? await db.query("SELECT payload FROM collections WHERE id=$1 AND organization_id=$2", [
                share.rows[0].collection_id,
                authUser.organizationId
              ])
            : { rows: [] };
          const title = String(
            obj(collection.rows[0]?.payload).title ||
              obj(collection.rows[0]?.payload).name ||
              payload.collectionTitle ||
              "Подборка"
          ).slice(0, 300);
          const sent = await db.query(
            "SELECT MIN(created_at) AS sent_at FROM analytics_events WHERE organization_id=$1 AND share_id=$2 AND event_type='email_sent'",
            [authUser.organizationId, row.share_id]
          );
          const sentAt = sent.rows[0]?.sent_at || null;
          await db.query(
            "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot,sent_at,channel) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(deal_id,share_id) DO UPDATE SET sent_at=COALESCE(EXCLUDED.sent_at,crm_deal_collections.sent_at),channel=COALESCE(EXCLUDED.channel,crm_deal_collections.channel),updated_at=NOW()",
            [
              id("crm_collection"),
              authUser.organizationId,
              dealId,
              clientId,
              row.share_id,
              share.rows[0].collection_id,
              title,
              sentAt,
              sentAt ? "email" : "website_link"
            ]
          );
        }
      }
      const resolution = { action, reason: reason || null, clientId, dealId, resolvedBy: authUser.user.id };
      await db.query(
        "UPDATE crm_inbox SET status='processed',processed_at=NOW(),resolved_at=NOW(),resolved_by=$1,resolution=$2::jsonb,version=version+1,updated_at=NOW() WHERE id=$3 AND organization_id=$4",
        [authUser.user.id, JSON.stringify(resolution), inboxId, authUser.organizationId]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'inbox_resolved',$5,'user',$6::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          dealId,
          clientId,
          authUser.user.id,
          JSON.stringify({ inboxId, requestId: row.request_id, action, reason, dedupeKey: row.dedupe_key })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, { id: inboxId, status: "processed", resolution, version: row.version + 1 });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.code === "23505")
        return send(res, 409, {
          error: "Клиент или сделка уже созданы при параллельной обработке",
          code: "INBOX_DUPLICATE"
        });
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function dealCollections(req, res, dealId, authUser) {
    const input = req.method === "POST" || req.method === "DELETE" ? await body(req) : {};
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const dealResult = await db.query(
        "SELECT id,client_id,manager_id FROM crm_deals WHERE id=$1 AND organization_id=$2 FOR UPDATE",
        [dealId, authUser.organizationId]
      );
      if (!dealResult.rowCount) throw err(404, "Сделка не найдена");
      const deal = dealResult.rows[0];
      if (authUser.user.role === "manager" && deal.manager_id && deal.manager_id !== authUser.user.id)
        throw err(404, "Сделка не найдена");
      if (req.method === "POST") {
        let shareId = String(input.shareId || "");
        let generatedToken = null;
        let row;
        let collection;
        let createdCollection = null;
        if (shareId) {
          const share = await db.query(
            "SELECT id,collection_id,client_id,payload FROM analytics_shares WHERE id=$1 AND organization_id=$2",
            [shareId, authUser.organizationId]
          );
          if (!share.rowCount) throw err(404, "Ссылка подборки не найдена");
          row = share.rows[0];
          if (row.client_id && row.client_id !== deal.client_id)
            throw err(422, "Персональная ссылка создана для другого клиента");
          collection = row.collection_id
            ? await db.query(
                "SELECT id,owner_id,client_id,payload FROM collections WHERE id=$1 AND organization_id=$2",
                [row.collection_id, authUser.organizationId]
              )
            : { rows: [] };
        } else {
          let collectionId = String(input.collectionId || "");
          if (
            !collectionId &&
            input.collection &&
            typeof input.collection === "object" &&
            !Array.isArray(input.collection)
          ) {
            const draftCollection = obj(input.collection);
            const title = String(draftCollection.title || draftCollection.name || "")
              .trim()
              .slice(0, 200);
            const offers = Array.isArray(draftCollection.offers) ? draftCollection.offers.slice(0, 100) : [];
            if (!title || !offers.length) throw err(400, "Для новой подборки укажите название и хотя бы один вариант");
            createdCollection = {
              ...draftCollection,
              id: id("collection"),
              organizationId: authUser.organizationId,
              ownerId: authUser.user.id,
              clientId: deal.client_id,
              title,
              offers,
              createdAt: new Date().toISOString(),
              source: "crm"
            };
            const serializedCollection = JSON.stringify(createdCollection);
            if (serializedCollection.length > 500000) throw err(413, "Подборка слишком большая");
            collectionId = createdCollection.id;
            await db.query(
              "INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
              [
                collectionId,
                authUser.organizationId,
                authUser.user.id,
                deal.client_id,
                createdCollection.createdAt,
                serializedCollection
              ]
            );
            collection = {
              rows: [
                { id: collectionId, owner_id: authUser.user.id, client_id: deal.client_id, payload: createdCollection }
              ]
            };
          } else {
            if (!collectionId) throw err(400, "Укажите shareId, collectionId или данные новой подборки");
            collection = await db.query(
              "SELECT id,owner_id,client_id,payload FROM collections WHERE id=$1 AND organization_id=$2",
              [collectionId, authUser.organizationId]
            );
            if (!collection.rowCount) throw err(404, "Подборка не найдена");
            if (collection.rows[0].client_id && collection.rows[0].client_id !== deal.client_id)
              throw err(422, "Подборка назначена другому клиенту");
          }
          shareId = id("share");
          generatedToken = crypto.randomBytes(24).toString("hex");
          const managerId =
            authUser.user.role === "manager" ? authUser.user.id : input.managerId ? String(input.managerId) : null;
          if (managerId) {
            const manager = await db.query(
              "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
              [managerId, authUser.organizationId]
            );
            if (!manager.rowCount) throw err(400, "Ответственный менеджер не найден");
          }
          const sharePayload = {
            id: shareId,
            collectionId,
            organizationId: authUser.organizationId,
            clientId: deal.client_id,
            managerId,
            source: "crm",
            tokenHash: crypto.createHash("sha256").update(generatedToken).digest("hex"),
            createdAt: new Date().toISOString()
          };
          await db.query(
            "INSERT INTO analytics_shares(id,collection_id,organization_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
            [
              shareId,
              collectionId,
              authUser.organizationId,
              deal.client_id,
              sharePayload.createdAt,
              JSON.stringify(sharePayload)
            ]
          );
          row = { id: shareId, collection_id: collectionId, client_id: deal.client_id, payload: sharePayload };
        }
        if (!collection.rows[0]) throw err(404, "Подборка не найдена");
        if (
          authUser.user.role === "manager" &&
          collection.rows[0].owner_id &&
          collection.rows[0].owner_id !== authUser.user.id
        )
          throw err(403, "Нет доступа к этой подборке");
        const title = String(
          obj(collection.rows[0].payload).title || obj(collection.rows[0].payload).name || "Подборка"
        ).slice(0, 300);
        const sentAt = input.sentAt
          ? new Date(input.sentAt)
          : obj(row.payload).sentAt
            ? new Date(obj(row.payload).sentAt)
            : null;
        if (sentAt && !Number.isFinite(sentAt.getTime())) throw err(400, "Некорректная дата отправки подборки");
        await db.query(
          "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot,sent_at,channel) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(deal_id,share_id) DO UPDATE SET collection_id=EXCLUDED.collection_id,title_snapshot=EXCLUDED.title_snapshot,sent_at=COALESCE(EXCLUDED.sent_at,crm_deal_collections.sent_at),channel=COALESCE(EXCLUDED.channel,crm_deal_collections.channel),updated_at=NOW()",
          [
            id("crm_deal_collection"),
            authUser.organizationId,
            dealId,
            deal.client_id,
            shareId,
            row.collection_id,
            title,
            sentAt?.toISOString() || null,
            String(input.channel || "")
              .trim()
              .slice(0, 80) || null
          ]
        );
        await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
          dealId,
          authUser.organizationId
        ]);
        await db.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'deal_collection_linked',$6,'user',$7::jsonb)",
          [
            id("crm_event"),
            authUser.organizationId,
            dealId,
            deal.client_id,
            shareId,
            authUser.user.id,
            JSON.stringify({ shareId, collectionId: row.collection_id, title, channel: input.channel || null })
          ]
        );
        await db.query("COMMIT");
        if (generatedToken && typeof read === "function" && typeof write === "function") {
          const state = read() || {};
          state.analyticsShares = state.analyticsShares || {};
          state.analyticsShares[shareId] = row.payload;
          if (createdCollection) {
            state.collections = state.collections || {};
            state.collections[createdCollection.id] = createdCollection;
          }
          await Promise.resolve(write(state)).catch((error) =>
            console.error("CRM share app-state sync failed:", error.message)
          );
        }
        return send(res, 201, {
          dealId,
          shareId,
          collectionId: row.collection_id,
          title,
          sentAt: sentAt?.toISOString() || null,
          token: generatedToken,
          trackingPath: generatedToken ? "/s/" + generatedToken : null,
          collectionCreated: !!createdCollection
        });
      }
      const shareId = String(input.shareId || new URL(req.url, "http://localhost").searchParams.get("shareId") || "");
      if (!shareId) throw err(400, "Укажите shareId");
      const deleted = await db.query(
        "DELETE FROM crm_deal_collections WHERE deal_id=$1 AND organization_id=$2 AND share_id=$3 RETURNING id",
        [dealId, authUser.organizationId, shareId]
      );
      if (!deleted.rowCount) throw err(404, "Связь с подборкой не найдена");
      await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
        dealId,
        authUser.organizationId
      ]);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'deal_collection_unlinked',$6,'user',$7::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          dealId,
          deal.client_id,
          shareId,
          authUser.user.id,
          JSON.stringify({ shareId })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, { dealId, shareId, deleted: true });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      if (e.code === "23505") return send(res, 409, { error: "Подборка уже связана со сделкой" });
      throw e;
    } finally {
      db.release();
    }
  }

  async function saveDealTour(req, res, dealId, authUser) {
    const input = await body(req);
    const snapshot = obj(input.snapshot || input.tour);
    if (!Object.keys(snapshot).length) return send(res, 400, { error: "Передайте снимок выбранного тура" });
    const serialized = JSON.stringify(snapshot);
    if (serialized.length > 200000) return send(res, 413, { error: "Снимок тура превышает допустимый размер" });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const deal = await canSeeDeal(db, dealId, authUser, true);
      if (!deal) throw err(404, "Сделка не найдена");
      const copiedAt = new Date().toISOString();
      await db.query(
        "INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot,copied_at) VALUES($1,$2,$3,$4::jsonb,$5) ON CONFLICT(deal_id) DO UPDATE SET snapshot=EXCLUDED.snapshot,copied_at=EXCLUDED.copied_at,updated_at=NOW()",
        [id("crm_deal_tour"), authUser.organizationId, dealId, serialized, copiedAt]
      );
      await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
        dealId,
        authUser.organizationId
      ]);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_tour_snapshot_saved',$5,'user',$6::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          dealId,
          deal.client_id,
          authUser.user.id,
          JSON.stringify({ copiedAt, fields: Object.keys(snapshot) })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, { dealId, snapshot, copiedAt });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function mergeClients(req, res, authUser) {
    if (authUser.user.role !== "admin")
      return send(res, 403, { error: "Объединять клиентов может только администратор" });
    const input = await body(req);
    const sourceId = String(input.sourceClientId || "");
    const targetId = String(input.targetClientId || "");
    if (!sourceId || !targetId || sourceId === targetId)
      return send(res, 400, { error: "Укажите разные sourceClientId и targetClientId" });
    const reason = String(input.reason || "")
      .trim()
      .slice(0, 1000);
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const ids = [sourceId, targetId].sort();
      const found = await db.query(
        "SELECT id,payload FROM clients WHERE id=ANY($1::text[]) AND organization_id=$2 ORDER BY id FOR UPDATE",
        [ids, authUser.organizationId]
      );
      if (found.rowCount !== 2) throw err(404, "Один из клиентов не найден");
      const source = found.rows.find((x) => x.id === sourceId);
      const target = found.rows.find((x) => x.id === targetId);
      const sourcePayload = obj(source.payload),
        targetPayload = obj(target.payload);
      const mergedPayload = { ...sourcePayload, ...targetPayload };
      for (const key of ["name", "phone", "email", "createdAt"]) {
        if (!String(mergedPayload[key] || "").trim() && sourcePayload[key]) mergedPayload[key] = sourcePayload[key];
      }
      mergedPayload.updatedAt = new Date().toISOString();
      const sourceProfile = await db.query(
        "SELECT * FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2 FOR UPDATE",
        [sourceId, authUser.organizationId]
      );
      const targetProfile = await db.query(
        "SELECT * FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2 FOR UPDATE",
        [targetId, authUser.organizationId]
      );
      const sp = sourceProfile.rows[0],
        tp = targetProfile.rows[0];
      await db.query(
        "UPDATE crm_deals SET client_id=$1,version=version+1,updated_at=NOW() WHERE client_id=$2 AND organization_id=$3",
        [targetId, sourceId, authUser.organizationId]
      );
      await db.query("UPDATE crm_tasks SET client_id=$1,updated_at=NOW() WHERE client_id=$2 AND organization_id=$3", [
        targetId,
        sourceId,
        authUser.organizationId
      ]);
      await db.query(
        "UPDATE crm_deal_collections SET client_id=$1,updated_at=NOW() WHERE client_id=$2 AND organization_id=$3",
        [targetId, sourceId, authUser.organizationId]
      );
      await db.query("UPDATE analytics_shares SET client_id=$1 WHERE client_id=$2 AND organization_id=$3", [
        targetId,
        sourceId,
        authUser.organizationId
      ]);
      if (sp) {
        const merged = {
          source: tp?.source || sp.source,
          preferences: { ...obj(sp.preferences), ...obj(tp?.preferences) },
          tags: [...new Set([...(Array.isArray(sp.tags) ? sp.tags : []), ...(Array.isArray(tp?.tags) ? tp.tags : [])])],
          companions: [
            ...(Array.isArray(tp?.companions) ? tp.companions : []),
            ...(Array.isArray(sp.companions) ? sp.companions : [])
          ],
          birthday: tp?.birthday || sp.birthday || null,
          comment: [tp?.comment, sp.comment].filter(Boolean).join("\n\n").slice(0, 5000) || null,
          marketing_consent_at: tp?.marketing_consent_at || sp.marketing_consent_at || null,
          archived_at: tp?.archived_at || sp.archived_at || null
        };
        if (tp) {
          await db.query(
            "UPDATE crm_client_profiles SET source=$1,preferences=$2::jsonb,tags=$3::jsonb,companions=$4::jsonb,birthday=$5,comment=$6,marketing_consent_at=$7,archived_at=$8,version=version+1,updated_at=NOW() WHERE client_id=$9 AND organization_id=$10",
            [
              merged.source,
              JSON.stringify(merged.preferences),
              JSON.stringify(merged.tags),
              JSON.stringify(merged.companions),
              merged.birthday,
              merged.comment,
              merged.marketing_consent_at,
              merged.archived_at,
              targetId,
              authUser.organizationId
            ]
          );
        } else {
          await db.query(
            "UPDATE crm_client_profiles SET client_id=$1,version=version+1,updated_at=NOW() WHERE client_id=$2 AND organization_id=$3",
            [targetId, sourceId, authUser.organizationId]
          );
        }
        if (tp)
          await db.query("DELETE FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2", [
            sourceId,
            authUser.organizationId
          ]);
      }
      const archivedSourcePayload = { ...sourcePayload, mergedInto: targetId, archivedAt: new Date().toISOString() };
      await db.query("UPDATE clients SET payload=$1::jsonb WHERE id=$2 AND organization_id=$3", [
        JSON.stringify(mergedPayload),
        targetId,
        authUser.organizationId
      ]);
      await db.query("UPDATE clients SET payload=$1::jsonb WHERE id=$2 AND organization_id=$3", [
        JSON.stringify(archivedSourcePayload),
        sourceId,
        authUser.organizationId
      ]);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,'clients_merged',$4,'user',$5::jsonb)",
        [
          id("crm_event"),
          authUser.organizationId,
          targetId,
          authUser.user.id,
          JSON.stringify({
            sourceClientId: sourceId,
            targetClientId: targetId,
            reason,
            sourceClient: {
              name: sourcePayload.name || "",
              phone: sourcePayload.phone || "",
              email: sourcePayload.email || ""
            }
          })
        ]
      );
      await db.query("COMMIT");
      if (typeof read === "function" && typeof write === "function") {
        const state = read() || {};
        state.clients = state.clients || {};
        state.clients[targetId] = mergedPayload;
        state.clients[sourceId] = archivedSourcePayload;
        for (const share of Object.values(state.analyticsShares || {})) {
          if (share.clientId === sourceId) share.clientId = targetId;
        }
        await Promise.resolve(write(state)).catch((error) =>
          console.error("CRM client merge app-state sync failed:", error.message)
        );
      }
      return send(res, 200, { sourceClientId: sourceId, targetClientId: targetId, merged: true });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  const handleDocuments = createCrmDocumentsHandler({ pool, read, send, body, auth, canSeeDeal });

  return async function handleExtended(req, res, u) {
    if (
      u.pathname.startsWith("/api/crm/documents/") ||
      /^\/api\/crm\/deals\/[^/]+\/(contract|invoice)$/.test(u.pathname)
    ) {
      const handled = await handleDocuments(req, res, u);
      if (handled !== false) return handled;
    }
    if (u.pathname === "/api/crm/today" && req.method === "GET") {
      const a = await auth(req, res, false);
      return a ? today(req, res, a) : true;
    }
    if (u.pathname === "/api/crm/tasks" && ["GET", "POST"].includes(req.method)) {
      const a = await auth(req, res, req.method === "POST");
      return a ? tasks(req, res, u, a) : true;
    }
    const taskMatch = u.pathname.match(/^\/api\/crm\/tasks\/([^/]+)$/);
    if (taskMatch && req.method === "PATCH") {
      const a = await auth(req, res, true);
      return a ? updateTask(req, res, decodeURIComponent(taskMatch[1]), a) : true;
    }
    if (u.pathname === "/api/crm/settings" && ["GET", "PUT"].includes(req.method)) {
      const a = await auth(req, res, req.method === "PUT");
      return a ? settings(req, res, a) : true;
    }
    if (u.pathname === "/api/crm/drafts" && ["GET", "PUT"].includes(req.method)) {
      const a = await auth(req, res, true);
      return a ? drafts(req, res, u, a) : true;
    }
    const draftMatch = u.pathname.match(/^\/api\/crm\/drafts\/([^/]+)$/);
    if (draftMatch && req.method === "DELETE") {
      const a = await auth(req, res, true);
      return a ? deleteDraft(req, res, decodeURIComponent(draftMatch[1]), a) : true;
    }

    const responseMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/first-response$/);
    if (responseMatch && req.method === "POST") {
      const a = await auth(req, res, true);
      return a ? markDealResponse(req, res, decodeURIComponent(responseMatch[1]), a) : true;
    }
    const dealCollectionsMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/collections$/);
    if (dealCollectionsMatch && ["POST", "DELETE"].includes(req.method)) {
      const a = await auth(req, res, true);
      return a ? dealCollections(req, res, decodeURIComponent(dealCollectionsMatch[1]), a) : true;
    }
    const dealTourMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/tour$/);
    if (dealTourMatch && req.method === "PUT") {
      const a = await auth(req, res, true);
      return a ? saveDealTour(req, res, decodeURIComponent(dealTourMatch[1]), a) : true;
    }
    if (u.pathname === "/api/crm/clients/merge" && req.method === "POST") {
      const a = await auth(req, res, true);
      return a ? mergeClients(req, res, a) : true;
    }
    if (u.pathname === "/api/crm/inbox" && req.method === "GET") {
      const a = await auth(req, res, false);
      return a ? listInbox(req, res, u, a) : true;
    }
    const inboxMatch = u.pathname.match(/^\/api\/crm\/inbox\/([^/]+)$/);
    if (inboxMatch && req.method === "GET") {
      const a = await auth(req, res, false);
      return a ? inboxDetail(req, res, decodeURIComponent(inboxMatch[1]), a) : true;
    }
    const inboxRetryMatch = u.pathname.match(/^\/api\/crm\/inbox\/([^/]+)\/retry$/);
    if (inboxRetryMatch && req.method === "POST") {
      const a = await auth(req, res, true);
      return a ? retryInbox(req, res, decodeURIComponent(inboxRetryMatch[1]), a) : true;
    }
    const inboxResolveMatch = u.pathname.match(/^\/api\/crm\/inbox\/([^/]+)\/resolve$/);
    if (inboxResolveMatch && req.method === "POST") {
      const a = await auth(req, res, true);
      return a ? resolveInbox(req, res, decodeURIComponent(inboxResolveMatch[1]), a) : true;
    }
    if (u.pathname === "/api/crm/reports/summary" && req.method === "GET") {
      const a = await auth(req, res, false);
      return a ? reports(req, res, u, a) : true;
    }
    return false;
  };
}

module.exports = {
  createCrmExtendedHandler,
  cleanDraft,
  buildReportStages,
  resolveReportAnalyticsLevel,
  REPORT_STAGE_ORDER
};
