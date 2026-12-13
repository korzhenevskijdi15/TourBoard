"use strict";

const crypto = require("crypto");

const STAGES = new Set([
  "new_lead", "collection_sent", "discussion", "booking",
  "payment", "awaiting_departure", "completed", "refused"
]);

function jsonObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function normalizeSearch(value) {
  return String(value || "").trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
}
function validEmail(value) {
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
function makeId(prefix) {
  return prefix + "_" + crypto.randomBytes(12).toString("hex");
}
function httpError(statusCode, message, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

function createCrmHandler({ pool, read, requireCrmUser, send, body }) {
  if (!pool || typeof read !== "function" || typeof requireCrmUser !== "function" ||
      typeof send !== "function" || typeof body !== "function") {
    throw new TypeError("CRM handler dependencies are required");
  }

  async function hasCrmData(organizationId) {
    const result = await pool.query(
      `SELECT EXISTS (
        SELECT 1 FROM crm_deals WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_tasks WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_client_profiles WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_payment_plans WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_payments WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_deal_collections WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_events WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_inbox WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_drafts WHERE organization_id=$1
        UNION ALL SELECT 1 FROM crm_settings WHERE organization_id=$1
      ) AS present`,
      [organizationId]
    );
    return result.rows[0]?.present === true;
  }

  async function listClients(req, res, u) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present });
    if (!auth) return true;

    const page = Math.max(1, Math.min(100000, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(u.searchParams.get("limit") || "50", 10) || 50));
    const offset = (page - 1) * limit;
    const q = normalizeSearch(u.searchParams.get("q"));
    const result = await pool.query(
      `SELECT c.id, c.payload, p.source, p.preferences, p.tags, p.companions,
              p.birthday, p.comment, p.marketing_consent_at, p.archived_at,
              p.version AS profile_version
       FROM clients c
       LEFT JOIN crm_client_profiles p
         ON p.client_id=c.id AND p.organization_id=c.organization_id
       WHERE c.organization_id=$1
         AND ($2='' OR
           lower(coalesce(c.payload->>'name','')) LIKE '%'||$2||'%' OR
           regexp_replace(coalesce(c.payload->>'phone',''), '[^0-9]', '', 'g') LIKE '%'||$3||'%' OR
           lower(coalesce(c.payload->>'email','')) LIKE '%'||$2||'%')
       ORDER BY coalesce(c.payload->>'createdAt','') DESC, c.id
       LIMIT $4 OFFSET $5`,
      [auth.organizationId, q, q.replace(/\D/g, ""), limit, offset]
    );
    const count = await pool.query(
      `SELECT COUNT(*)::int AS total FROM clients c
       WHERE c.organization_id=$1 AND ($2='' OR
         lower(coalesce(c.payload->>'name','')) LIKE '%'||$2||'%' OR
         regexp_replace(coalesce(c.payload->>'phone',''), '[^0-9]', '', 'g') LIKE '%'||$3||'%' OR
         lower(coalesce(c.payload->>'email','')) LIKE '%'||$2||'%')`,
      [auth.organizationId, q, q.replace(/\D/g, "")]
    );
    const items = result.rows.map(row => {
      const client = jsonObject(row.payload);
      return {
        id: row.id, name: client.name || "", phone: client.phone || "",
        email: client.email || "", createdAt: client.createdAt || null,
        profile: row.profile_version == null ? null : {
          source: row.source, preferences: row.preferences || {},
          tags: row.tags || [], companions: row.companions || [],
          birthday: row.birthday || null, comment: row.comment || "",
          marketingConsentAt: row.marketing_consent_at || null,
          archivedAt: row.archived_at || null, version: row.profile_version
        }
      };
    });
    return send(res, 200, { items, page, limit, total: count.rows[0].total });
  }

  async function clientProfile(req, res, clientId, method) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: method === "PUT" });
    if (!auth) return true;

    const clientResult = await pool.query(
      "SELECT id FROM clients WHERE id=$1 AND organization_id=$2",
      [clientId, auth.organizationId]
    );
    if (!clientResult.rowCount) return send(res, 404, { error: "Клиент не найден" });

    if (method === "GET") {
      const result = await pool.query(
        "SELECT source,preferences,tags,companions,birthday,comment,marketing_consent_at,archived_at,version,created_at,updated_at FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2",
        [clientId, auth.organizationId]
      );
      const row = result.rows[0];
      return send(res, 200, row ? {
        clientId, source: row.source, preferences: row.preferences || {},
        tags: row.tags || [], companions: row.companions || [],
        birthday: row.birthday || null, comment: row.comment || "",
        marketingConsentAt: row.marketing_consent_at || null,
        archivedAt: row.archived_at || null, version: row.version,
        createdAt: row.created_at, updatedAt: row.updated_at
      } : { clientId, source: null, preferences: {}, tags: [], companions: [], birthday: null, comment: "", marketingConsentAt: null, archivedAt: null, version: 0 });
    }

    const input = await body(req);
    const source = input.source == null ? null : String(input.source).trim().slice(0, 100);
    const preferences = jsonObject(input.preferences);
    const tags = Array.isArray(input.tags) ? [...new Set(input.tags.map(x => String(x).trim()).filter(Boolean))].slice(0, 100) : [];
    const companions = Array.isArray(input.companions) ? input.companions.slice(0, 30).map(item => {
      const value = jsonObject(item);
      return { name: String(value.name || "").trim().slice(0, 150), relation: String(value.relation || "").trim().slice(0, 80) };
    }) : [];
    const birthday = input.birthday == null || input.birthday === "" ? null : String(input.birthday);
    if (birthday && !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return send(res, 400, { error: "Укажите дату рождения в формате ГГГГ-ММ-ДД" });
    const comment = String(input.comment || "").trim().slice(0, 5000);
    const marketingConsentAt = input.marketingConsentAt ? new Date(input.marketingConsentAt) : null;
    if (marketingConsentAt && !Number.isFinite(marketingConsentAt.getTime())) return send(res, 400, { error: "Некорректная дата согласия на маркетинговую рассылку" });
    const version = Number(input.version);
    if (!Number.isInteger(version) || version < 0) return send(res, 400, { error: "Не указана версия профиля клиента" });

    const id = makeId("crm_event");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query(
        "SELECT version FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2 FOR UPDATE",
        [clientId, auth.organizationId]
      );
      const currentVersion = current.rowCount ? current.rows[0].version : 0;
      if (currentVersion !== version) throw httpError(409, "Карточка клиента изменилась. Обновите данные перед сохранением.", "VERSION_CONFLICT");
      const nextVersion = currentVersion + 1;
      await client.query(
        `INSERT INTO crm_client_profiles
          (id,organization_id,client_id,source,preferences,tags,companions,birthday,comment,marketing_consent_at,version,created_at,updated_at)
         VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10,$11,NOW(),NOW())
         ON CONFLICT(client_id) DO UPDATE SET source=EXCLUDED.source,preferences=EXCLUDED.preferences,
          tags=EXCLUDED.tags,companions=EXCLUDED.companions,birthday=EXCLUDED.birthday,comment=EXCLUDED.comment,
          marketing_consent_at=EXCLUDED.marketing_consent_at,version=EXCLUDED.version,updated_at=NOW()`,
        [makeId("crm_profile"), auth.organizationId, clientId, source, JSON.stringify(preferences), JSON.stringify(tags), JSON.stringify(companions), birthday, comment, marketingConsentAt ? marketingConsentAt.toISOString() : null, nextVersion]
      );
      await client.query(
        "INSERT INTO crm_events(id,organization_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,'client_profile_updated',$4,'user',$5::jsonb)",
        [id, auth.organizationId, clientId, auth.user.id, JSON.stringify({ version: nextVersion })]
      );
      await client.query("COMMIT");
      return send(res, 200, { clientId, source, preferences, tags, companions, birthday, comment, marketingConsentAt: marketingConsentAt ? marketingConsentAt.toISOString() : null, version: nextVersion });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error.statusCode) return send(res, error.statusCode, { error: error.message, code: error.code });
      throw error;
    } finally {
      client.release();
    }
  }

  async function listDeals(req, res, u) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present });
    if (!auth) return true;
    const page = Math.max(1, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.max(1, Math.min(100, Number.parseInt(u.searchParams.get("limit") || "50", 10) || 50));
    const offset = (page - 1) * limit;
    const stage = String(u.searchParams.get("stage") || "");
    if (stage && !STAGES.has(stage)) return send(res, 400, { error: "Неизвестный этап сделки" });
    const managerId = auth.user.role === "manager" && !jsonObject((await pool.query("SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1", [auth.organizationId])).rows[0]).managers_can_view_all_deals
      ? auth.user.id : null;
    const result = await pool.query(
      `SELECT d.*, c.payload AS client_payload FROM crm_deals d
       JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id
       WHERE d.organization_id=$1 AND ($2::text IS NULL OR d.manager_id=$2 OR d.manager_id IS NULL)
         AND ($3='' OR d.stage=$3)
       ORDER BY d.updated_at DESC,d.id LIMIT $4 OFFSET $5`,
      [auth.organizationId, managerId, stage, limit, offset]
    );
    return send(res, 200, { items: result.rows.map(row => ({
      id: row.id, clientId: row.client_id, client: jsonObject(row.client_payload),
      managerId: row.manager_id, stage: row.stage, destination: row.destination,
      dateFrom: row.date_from, dateTo: row.date_to, adults: row.adults, children: row.children,
      childrenAges: row.children_ages || [], budget: row.budget == null ? null : Number(row.budget),
      saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
      retentionAmount: row.retention_amount == null ? null : Number(row.retention_amount),
      operator: row.operator, bookingNumber: row.booking_number, lossReason: row.loss_reason,
      source: row.source, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at
    })), page, limit });
  }

  async function createDeal(req, res) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: true });
    if (!auth) return true;
    const input = await body(req);
    const clientId = String(input.clientId || "").trim();
    if (!clientId) return send(res, 400, { error: "Выберите клиента" });
    const dateFrom = input.dateFrom == null || input.dateFrom === "" ? null : String(input.dateFrom);
    const dateTo = input.dateTo == null || input.dateTo === "" ? null : String(input.dateTo);
    const validDate = value => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value);
    if (!validDate(dateFrom) || !validDate(dateTo) || (dateFrom && dateTo && dateTo < dateFrom)) {
      return send(res, 400, { error: "Проверьте даты тура" });
    }
    const adults = input.adults == null || input.adults === "" ? null : Number(input.adults);
    const children = input.children == null || input.children === "" ? null : Number(input.children);
    const budget = input.budget == null || input.budget === "" ? null : Number(input.budget);
    if ([adults, children, budget].some(value => value !== null && (!Number.isSafeInteger(value) || value < 0))) {
      return send(res, 400, { error: "Количество туристов и бюджет должны быть целыми неотрицательными числами; бюджет передаётся в копейках." });
    }
    const childrenAges = Array.isArray(input.childrenAges) ? input.childrenAges.slice(0, 20).map(Number) : [];
    if (childrenAges.some(age => !Number.isInteger(age) || age < 0 || age > 17)) {
      return send(res, 400, { error: "Возраст детей должен быть целым числом от 0 до 17" });
    }
    const clientCheck = await pool.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [clientId, auth.organizationId]);
    if (!clientCheck.rowCount) return send(res, 404, { error: "Клиент не найден" });
    const id = makeId("crm_deal");
    const stage = "new_lead";
    const managerId = auth.user.role === "manager" ? auth.user.id : (input.managerId ? String(input.managerId) : null);
    if (managerId) {
      const manager = await pool.query("SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role='manager'", [managerId, auth.organizationId]);
      if (!manager.rowCount) return send(res, 400, { error: "Ответственный менеджер не найден в организации" });
      if (auth.user.role === "manager" && managerId !== auth.user.id) return send(res, 403, { error: "Менеджер может назначить только себя" });
    }
    const eventId = makeId("crm_event");
    const dbClient = await pool.connect();
    try {
      await dbClient.query("BEGIN");
      await dbClient.query(
        "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,date_from,date_to,adults,children,children_ages,budget,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)",
        [id, auth.organizationId, clientId, managerId, stage, String(input.destination || "").trim().slice(0, 200) || null, dateFrom, dateTo, adults, children, JSON.stringify(childrenAges), budget, String(input.source || "").trim().slice(0, 100) || null]
      );
      await dbClient.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_created',$5,'user',$6::jsonb)",
        [eventId, auth.organizationId, id, clientId, auth.user.id, JSON.stringify({ stage })]
      );
      await dbClient.query("COMMIT");
      return send(res, 201, { id, clientId, managerId, stage, version: 1 });
    } catch (error) {
      await dbClient.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      dbClient.release();
    }
  }

  async function dealById(req, res, dealId, method) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: method === "PATCH" });
    if (!auth) return true;

    const settings = await pool.query(
      "SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1",
      [auth.organizationId]
    );
    const managerCanViewAll = settings.rows[0]?.managers_can_view_all_deals === true;
    const dbClient = await pool.connect();
    try {
      await dbClient.query("BEGIN");
      const result = await dbClient.query(
        "SELECT d.*, c.payload AS client_payload FROM crm_deals d JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id WHERE d.id=$1 AND d.organization_id=$2 FOR UPDATE OF d",
        [dealId, auth.organizationId]
      );
      if (!result.rowCount) {
        await dbClient.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      const row = result.rows[0];
      if (auth.user.role === "manager" && !managerCanViewAll &&
          row.manager_id && row.manager_id !== auth.user.id) {
        await dbClient.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (method === "GET") {
        const [tour, collections, tasks, events] = await Promise.all([
          dbClient.query("SELECT snapshot,copied_at FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [dealId, auth.organizationId]),
          dbClient.query("SELECT id,share_id,collection_id,title_snapshot,sent_at,channel FROM crm_deal_collections WHERE deal_id=$1 AND organization_id=$2 ORDER BY sent_at DESC NULLS LAST", [dealId, auth.organizationId]),
          dbClient.query("SELECT id,type,text,due_at,completed_at,assignee_id,source,dedupe_key,suppressed_at,version FROM crm_tasks WHERE deal_id=$1 AND organization_id=$2 ORDER BY due_at NULLS LAST", [dealId, auth.organizationId]),
          dbClient.query("SELECT id,type,actor_id,source,payload,created_at FROM crm_events WHERE deal_id=$1 AND organization_id=$2 ORDER BY created_at DESC,id DESC LIMIT 100", [dealId, auth.organizationId])
        ]);
        await dbClient.query("COMMIT");
        return send(res, 200, {
          id: row.id, clientId: row.client_id, client: jsonObject(row.client_payload),
          managerId: row.manager_id, stage: row.stage, destination: row.destination,
          dateFrom: row.date_from, dateTo: row.date_to, adults: row.adults, children: row.children,
          childrenAges: row.children_ages || [], budget: row.budget == null ? null : Number(row.budget),
          saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
          retentionAmount: row.retention_amount == null ? null : Number(row.retention_amount),
          operator: row.operator, bookingNumber: row.booking_number, lossReason: row.loss_reason,
          source: row.source, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
          tour: tour.rows[0] ? { snapshot: tour.rows[0].snapshot, copiedAt: tour.rows[0].copied_at } : null,
          collections: collections.rows, tasks: tasks.rows, events: events.rows
        });
      }

      const input = await body(req);
      const version = Number(input.version);
      if (!Number.isInteger(version) || version !== row.version) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, { error: "Сделка изменилась. Обновите данные перед сохранением.", code: "VERSION_CONFLICT" });
      }
      const fields = [
        ["destination", "destination", value => value == null ? null : String(value).trim().slice(0, 200)],
        ["dateFrom", "date_from", value => value || null],
        ["dateTo", "date_to", value => value || null],
        ["adults", "adults", value => value == null || value === "" ? null : Number(value)],
        ["children", "children", value => value == null || value === "" ? null : Number(value)],
        ["budget", "budget", value => value == null || value === "" ? null : Number(value)],
        ["saleAmount", "sale_amount", value => value == null || value === "" ? null : Number(value)],
        ["retentionAmount", "retention_amount", value => value == null || value === "" ? null : Number(value)],
        ["operator", "operator", value => value == null ? null : String(value).trim().slice(0, 200)],
        ["bookingNumber", "booking_number", value => value == null ? null : String(value).trim().slice(0, 100)],
        ["source", "source", value => value == null ? null : String(value).trim().slice(0, 100)]
      ];
      const updates = [];
      const values = [];
      for (const [inputKey, column, convert] of fields) {
        if (!Object.prototype.hasOwnProperty.call(input, inputKey)) continue;
        const value = convert(input[inputKey]);
        if (["adults", "children", "budget", "saleAmount", "retentionAmount"].includes(inputKey) &&
            value !== null && (!Number.isSafeInteger(value) || value < 0)) {
          await dbClient.query("ROLLBACK");
          return send(res, 400, { error: "Количество и денежные суммы должны быть целыми неотрицательными числами; суммы передаются в копейках." });
        }
        if (["dateFrom", "dateTo"].includes(inputKey) && value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          await dbClient.query("ROLLBACK");
          return send(res, 400, { error: "Даты тура должны быть в формате ГГГГ-ММ-ДД" });
        }
        updates.push(column + "=$" + (values.length + 1));
        values.push(value);
      }
      if (Object.prototype.hasOwnProperty.call(input, "childrenAges")) {
        const ages = Array.isArray(input.childrenAges) ? input.childrenAges.slice(0, 20).map(Number) : [];
        if (ages.some(age => !Number.isInteger(age) || age < 0 || age > 17)) {
          await dbClient.query("ROLLBACK");
          return send(res, 400, { error: "Возраст детей должен быть целым числом от 0 до 17" });
        }
        updates.push("children_ages=$" + (values.length + 1) + "::jsonb");
        values.push(JSON.stringify(ages));
      }
      if (!updates.length) {
        await dbClient.query("ROLLBACK");
        return send(res, 400, { error: "Нет полей для изменения" });
      }
      const nextVersion = row.version + 1;
      values.push(dealId, auth.organizationId, version);
      const update = await dbClient.query(
        "UPDATE crm_deals SET " + updates.join(",") + ",version=version+1,updated_at=NOW() WHERE id=$" +
          (values.length - 2) + " AND organization_id=$" + (values.length - 1) + " AND version=$" + values.length +
          " RETURNING version,updated_at",
        values
      );
      if (!update.rowCount) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, { error: "Сделка изменилась. Обновите данные перед сохранением.", code: "VERSION_CONFLICT" });
      }
      await dbClient.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_updated',$5,'user',$6::jsonb)",
        [makeId("crm_event"), auth.organizationId, dealId, row.client_id, auth.user.id, JSON.stringify({ changedFields: fields.filter(([key]) => Object.prototype.hasOwnProperty.call(input, key)).map(([key]) => key).concat(Object.prototype.hasOwnProperty.call(input, "childrenAges") ? ["childrenAges"] : []), version: nextVersion })]
      );
      await dbClient.query("COMMIT");
      return send(res, 200, { id: dealId, version: nextVersion, updatedAt: update.rows[0].updated_at });
    } catch (error) {
      await dbClient.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      dbClient.release();
    }
  }


  async function changeDealStage(req, res, dealId) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: true });
    if (!auth) return true;
    const input = await body(req);
    const targetStage = String(input.stage || "").trim();
    if (!STAGES.has(targetStage)) return send(res, 400, { error: "Неизвестный этап сделки" });
    const version = Number(input.version);
    if (!Number.isInteger(version) || version < 1) return send(res, 400, { error: "Не указана версия сделки" });
    const reason = String(input.reason || "").trim().slice(0, 1000);
    const confirmed = input.confirm === true;
    const dbClient = await pool.connect();
    try {
      await dbClient.query("BEGIN");
      const selected = await dbClient.query(
        "SELECT d.*, c.payload AS client_payload FROM crm_deals d JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id WHERE d.id=$1 AND d.organization_id=$2 FOR UPDATE OF d",
        [dealId, auth.organizationId]
      );
      if (!selected.rowCount) { await dbClient.query("ROLLBACK"); return send(res, 404, { error: "Сделка не найдена" }); }
      const deal = selected.rows[0];
      if (auth.user.role === "manager" && deal.manager_id && deal.manager_id !== auth.user.id) {
        await dbClient.query("ROLLBACK"); return send(res, 404, { error: "Сделка не найдена" });
      }
      if (deal.version !== version) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, { error: "Сделка изменилась. Обновите данные перед сменой этапа.", code: "VERSION_CONFLICT" });
      }
      if (deal.stage === targetStage) { await dbClient.query("ROLLBACK"); return send(res, 409, { error: "Сделка уже находится на этом этапе" }); }
      if (deal.stage === "refused") { await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Отказ является конечным этапом. Изменить его нельзя." }); }
      if (deal.stage === "completed" && targetStage === "refused") {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Завершённую сделку нельзя перевести в отказ." });
      }
      const stages = ["new_lead","collection_sent","discussion","booking","payment","awaiting_departure","completed"];
      const from = stages.indexOf(deal.stage), to = stages.indexOf(targetStage);
      const refusal = targetStage === "refused";
      const tourResult = await dbClient.query("SELECT snapshot FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [dealId, auth.organizationId]);
      const tourSnapshot = jsonObject(tourResult.rows[0]?.snapshot);
      const hasFlight = !!(tourSnapshot.flight || tourSnapshot.departure || tourSnapshot.departureDate);
      const flightlessCompletion = targetStage === "completed" && deal.stage === "payment" && !hasFlight;
      const backward = !refusal && to >= 0 && to < from;
      if (backward && (!confirmed || !reason)) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Для возврата на предыдущий этап подтвердите действие и укажите причину.", code: "STAGE_ROLLBACK_CONFIRMATION_REQUIRED" });
      }
      if (refusal && !reason) { await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Для отказа укажите причину." }); }
      if (!refusal && !backward && !flightlessCompletion && to !== from + 1) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Переходите по этапам последовательно. Пропуск этапов не допускается." });
      }
      const payments = await dbClient.query(
        `SELECT COALESCE(SUM(amount) FILTER (WHERE direction='customer_to_agency'),0)::bigint AS received,
                COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_customer'),0)::bigint AS refunded
         FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 AND voided_at IS NULL`,
        [auth.organizationId, dealId]
      );
      const received = Number(payments.rows[0].received), refunded = Number(payments.rows[0].refunded);
      const netPaid = received - refunded;
      const sale = deal.sale_amount == null ? null : Number(deal.sale_amount);
      const today = new Date().toISOString().slice(0,10);
      const returned = !!deal.date_to && String(deal.date_to).slice(0,10) <= today;
      if (targetStage === "collection_sent" && !String(input.channel || "").trim()) {
        await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Укажите подборку или канал отправки." });
      }
      if (targetStage === "booking") {
        const tour = await dbClient.query("SELECT 1 FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [dealId, auth.organizationId]);
        if (!tour.rowCount || sale == null) {
          await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Для этапа «Бронь» нужны выбранный тур и сумма продажи." });
        }
      }
      if (targetStage === "payment" && (sale == null || netPaid <= 0)) {
        await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Этап «Оплата» устанавливается после первой фактической оплаты туриста; укажите сумму продажи." });
      }
      if (targetStage === "awaiting_departure") {
        if (!deal.date_from || !deal.date_to || sale == null) {
          await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Для этапа «Ожидает вылета» укажите даты тура и сумму продажи." });
        }
        if (netPaid < sale) {
          await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Нельзя перевести сделку в «Ожидает вылета»: турист оплатил не всю сумму.", code: "CUSTOMER_DEBT_REMAINS" });
        }
      }
      if (targetStage === "completed" && flightlessCompletion && (sale == null || netPaid < sale)) {
        await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Тур без перелёта можно завершить после полной оплаты туристом." });
      }
      if (targetStage === "completed" && !flightlessCompletion && !returned) {
        await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Завершить сделку вручную можно только после даты возвращения." });
      }
      if (targetStage === "completed" && !confirmed) {
        await dbClient.query("ROLLBACK"); return send(res, 422, { error: "Подтвердите завершение сделки." });
      }
      const nextVersion = deal.version + 1;
      const updated = await dbClient.query(
        "UPDATE crm_deals SET stage=$1,loss_reason=$2,version=version+1,updated_at=NOW() WHERE id=$3 AND organization_id=$4 AND version=$5 RETURNING version,updated_at",
        [targetStage, refusal ? reason : deal.loss_reason, dealId, auth.organizationId, version]
      );
      if (!updated.rowCount) {
        await dbClient.query("ROLLBACK"); return send(res, 409, { error: "Сделка изменилась. Обновите данные перед сменой этапа.", code: "VERSION_CONFLICT" });
      }
      const payload = {
        previousStage: deal.stage, newStage: targetStage, reason: reason || null, version: nextVersion,
        customerReceived: received, customerRefunded: refunded, customerNetPaid: netPaid,
        customerBalance: sale == null ? null : sale - netPaid,
        channel: targetStage === "collection_sent" ? String(input.channel || "").trim().slice(0,80) : null
      };
      await dbClient.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_stage_changed',$5,'user',$6::jsonb)",
        [makeId("crm_event"), auth.organizationId, dealId, deal.client_id, auth.user.id, JSON.stringify(payload)]
      );
      await dbClient.query("COMMIT");
      return send(res, 200, {
        id: dealId, previousStage: deal.stage, stage: targetStage, version: nextVersion,
        customerReceived: received, customerRefunded: refunded, customerNetPaid: netPaid,
        customerBalance: sale == null ? null : sale - netPaid,
        hasCustomerDebt: sale != null && sale - netPaid > 0, updatedAt: updated.rows[0].updated_at
      });
    } catch (error) {
      await dbClient.query("ROLLBACK").catch(() => {}); throw error;
    } finally { dbClient.release(); }
  }

  return async function handleCrmRequest(req, res, u) {
    try {
      if (req.method === "GET" && u.pathname === "/api/crm/clients") return await listClients(req, res, u);
      const profileMatch = u.pathname.match(/^\/api\/crm\/clients\/([^/]+)\/profile$/);
      if (profileMatch && ["GET", "PUT"].includes(req.method)) {
        return await clientProfile(req, res, decodeURIComponent(profileMatch[1]), req.method);
      }
      if (req.method === "GET" && u.pathname === "/api/crm/deals") return await listDeals(req, res, u);
      if (req.method === "POST" && u.pathname === "/api/crm/deals") return await createDeal(req, res);
      const stageMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/stage$/);
      if (req.method === "POST" && stageMatch) {
        return await changeDealStage(req, res, decodeURIComponent(stageMatch[1]));
      }
      const dealMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)$/);
      if (dealMatch && ["GET", "PATCH"].includes(req.method)) {
        return await dealById(req, res, decodeURIComponent(dealMatch[1]), req.method);
      }
      return false;
    } catch (error) {
      console.error("CRM request error:", error.message);
      return send(res, error.statusCode || 500, { error: error.statusCode ? error.message : "Внутренняя ошибка CRM", code: error.code || "CRM_ERROR" });
    }
  };
}

module.exports = { createCrmHandler, STAGES, normalizeSearch };
