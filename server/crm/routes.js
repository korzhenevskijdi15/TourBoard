"use strict";

const crypto = require("crypto");
const { createCrmExtendedHandler } = require("./extended-routes");
const { offerPriceKopecks } = require("./worker");
const { organizationTimeZone } = require("./task-deadline");
const { dealHistory, historyFilters } = require("./deal-history");

// Fields of a collection variant that the deal card can copy into the tour.
const OFFER_FIELDS = [
  "hotel",
  "name",
  "stars",
  "location",
  "destination",
  "date",
  "dateFrom",
  "nights",
  "meal",
  "room",
  "tariff",
  "departureCity",
  "flightIncluded",
  "adults",
  "children",
  "childAges",
  "price",
  "discountPercent",
  "currency",
  "cancellation",
  "sourceUrl",
  "descriptionLink"
];
function collectionOffers(payload) {
  const offers = Array.isArray(payload?.offers) ? payload.offers : [];
  return offers.slice(0, 100).map((offer, index) => {
    const source = offer && typeof offer === "object" ? offer : {};
    const out = { index };
    for (const key of OFFER_FIELDS) {
      const value = source[key];
      if (value == null || value === "") continue;
      out[key] = typeof value === "string" ? value.slice(0, 500) : value;
    }
    out.priceKopecks = offerPriceKopecks(source);
    return out;
  });
}

const PURCHASE_STAGES = new Set(["booking", "payment", "awaiting_departure", "completed"]);
// A tour without a flight skips «Ожидает вылета»: full customer payment completes the deal.
// An explicit noFlight flag wins; older snapshots fall back to the copied departure fields.
function tourHasFlight(snapshot) {
  const value = snapshot && typeof snapshot === "object" ? snapshot : {};
  if (value.noFlight === true) return false;
  if (value.noFlight === false) return true;
  return !!(value.flight || value.departure || value.departureDate || value.departureCity);
}
const STAGES = new Set([
  "new_lead",
  "collection_sent",
  "discussion",
  "booking",
  "payment",
  "awaiting_departure",
  "completed",
  "refused"
]);

function jsonObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function normalizeSearch(value) {
  return String(value || "")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е");
}
// Phone key for duplicate checks: the last 10 digits, so "8 900…" and "+7 900…" match.
function phoneKey(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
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

function createCrmHandler({ pool, read, write, requireCrmUser, send, body }) {
  if (
    !pool ||
    typeof read !== "function" ||
    typeof requireCrmUser !== "function" ||
    typeof send !== "function" ||
    typeof body !== "function"
  ) {
    throw new TypeError("CRM handler dependencies are required");
  }

  const handleExtended = createCrmExtendedHandler({ pool, read, write, requireCrmUser, send, body });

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
           ($3<>'' AND regexp_replace(coalesce(c.payload->>'phone',''), '[^0-9]', '', 'g') LIKE '%'||$3||'%') OR
           lower(coalesce(c.payload->>'email','')) LIKE '%'||$2||'%')
       ORDER BY coalesce(c.payload->>'createdAt','') DESC, c.id
       LIMIT $4 OFFSET $5`,
      [auth.organizationId, q, q.replace(/\D/g, ""), limit, offset]
    );
    const count = await pool.query(
      `SELECT COUNT(*)::int AS total FROM clients c
       WHERE c.organization_id=$1 AND ($2='' OR
         lower(coalesce(c.payload->>'name','')) LIKE '%'||$2||'%' OR
         ($3<>'' AND regexp_replace(coalesce(c.payload->>'phone',''), '[^0-9]', '', 'g') LIKE '%'||$3||'%') OR
         lower(coalesce(c.payload->>'email','')) LIKE '%'||$2||'%')`,
      [auth.organizationId, q, q.replace(/\D/g, "")]
    );
    const items = result.rows.map((row) => {
      const client = jsonObject(row.payload);
      return {
        id: row.id,
        name: client.name || "",
        phone: client.phone || "",
        email: client.email || "",
        createdAt: client.createdAt || null,
        profile:
          row.profile_version == null
            ? client.archivedAt
              ? { archivedAt: client.archivedAt, version: 0 }
              : null
            : {
                source: row.source,
                preferences: row.preferences || {},
                tags: row.tags || [],
                companions: row.companions || [],
                birthday: row.birthday || null,
                comment: row.comment || "",
                marketingConsentAt: row.marketing_consent_at || null,
                archivedAt: row.archived_at || client.archivedAt || null,
                version: row.profile_version
              }
      };
    });
    return send(res, 200, { items, page, limit, total: count.rows[0].total, role: auth.user.role });
  }

  // Narrow, read-only search for the shared header. Reuse the deal visibility rule,
  // never return finance, snapshots, or another organization's records.
  async function searchDeals(req, res, u) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present });
    if (!auth) return true;
    const q = normalizeSearch(u.searchParams.get("q")).slice(0, 150);
    if (q.length < 2) return send(res, 200, { items: [] });
    const phone = /^[+\d\s()-]+$/.test(q) ? q.replace(/\D/g, "") : "";
    const settings = await pool.query("SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1", [
      auth.organizationId
    ]);
    const managerId =
      auth.user.role === "manager" && settings.rows[0]?.managers_can_view_all_deals !== true ? auth.user.id : null;
    const result = await pool.query(
      `SELECT d.id,d.stage,d.destination,d.date_from::text,d.date_to::text,d.booking_number,
              c.payload->>'name' AS client_name,
              COALESCE(t.snapshot->>'hotel',t.snapshot->>'hotelName',t.snapshot->>'name') AS hotel
       FROM crm_deals d
       JOIN clients c ON c.organization_id=d.organization_id AND c.id=d.client_id
       LEFT JOIN crm_deal_tour t ON t.organization_id=d.organization_id AND t.deal_id=d.id
       WHERE d.organization_id=$1 AND ($2::text IS NULL OR d.manager_id=$2 OR d.manager_id IS NULL)
         AND (strpos(replace(lower(concat_ws(' ',d.id,d.booking_number,d.destination,c.payload->>'name',
                c.payload->>'email',c.payload->>'phone',t.snapshot->>'hotel',t.snapshot->>'hotelName',
                t.snapshot->>'name')),'ё','е'),$3)>0
              OR ($4<>'' AND strpos(regexp_replace(coalesce(c.payload->>'phone',''),'[^0-9]','','g'),$4)>0))
       ORDER BY CASE WHEN lower(d.id)=$3 OR lower(coalesce(d.booking_number,''))=$3 THEN 0
                     WHEN d.stage NOT IN ('completed','refused') THEN 1 ELSE 2 END,
                d.updated_at DESC,d.id LIMIT 5`,
      [auth.organizationId, managerId, q, phone.length >= 3 ? phone : ""]
    );
    return send(res, 200, {
      items: result.rows.map((row) => ({
        id: row.id,
        stage: row.stage,
        destination: row.destination,
        dateFrom: row.date_from,
        dateTo: row.date_to,
        bookingNumber: row.booking_number,
        clientName: row.client_name,
        hotel: row.hotel
      }))
    });
  }

  // Client card per mockups: purchases, totals, deals, and how the client reacted to collections.
  async function clientOverview(req, res, clientId) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present });
    if (!auth) return true;
    const clientResult = await pool.query("SELECT id,payload FROM clients WHERE id=$1 AND organization_id=$2", [
      clientId,
      auth.organizationId
    ]);
    if (!clientResult.rowCount) return send(res, 404, { error: "Клиент не найден" });
    const managerId =
      auth.user.role === "manager" &&
      !jsonObject(
        (
          await pool.query("SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1", [
            auth.organizationId
          ])
        ).rows[0]
      ).managers_can_view_all_deals
        ? auth.user.id
        : null;
    const timeZone = organizationTimeZone(read, auth.organizationId);
    // Finance has a stricter scope than general deal visibility for managers.
    const financeManagerId = auth.user.role === "manager" ? auth.user.id : null;
    const [dealsResult, sharesResult, nextTrip, debtsResult] = await Promise.all([
      pool.query(
        `SELECT id,stage,destination,date_from,date_to,sale_amount,manager_id,created_at FROM crm_deals
         WHERE organization_id=$1 AND client_id=$2 AND ($3::text IS NULL OR manager_id=$3 OR manager_id IS NULL)
         ORDER BY COALESCE(date_from,created_at::date) DESC,id`,
        [auth.organizationId, clientId, managerId]
      ),
      pool.query(
        `SELECT s.id,s.collection_id,s.created_at,col.payload->>'title' AS title,
                CASE WHEN jsonb_typeof(col.payload->'offers')='array' THEN jsonb_array_length(col.payload->'offers') ELSE NULL END AS offers,
                (SELECT MAX(dc.title_snapshot) FROM crm_deal_collections dc WHERE dc.organization_id=s.organization_id AND dc.share_id=s.id) AS title_snapshot,
                (SELECT MAX(dc.sent_at) FROM crm_deal_collections dc WHERE dc.organization_id=s.organization_id AND dc.share_id=s.id) AS sent_at,
                (SELECT COUNT(*) FROM analytics_events e WHERE e.organization_id=s.organization_id AND e.share_id=s.id
                   AND e.event_type='page_view' AND COALESCE(e.payload->>'viewerUserId','')='')::int AS views,
                EXISTS(SELECT 1 FROM crm_deal_collections dc JOIN crm_deals d ON d.id=dc.deal_id AND d.organization_id=dc.organization_id
                   WHERE dc.organization_id=s.organization_id AND dc.share_id=s.id
                     AND d.stage IN ('booking','payment','awaiting_departure','completed')) AS led_to_purchase
         FROM analytics_shares s LEFT JOIN collections col ON col.id=s.collection_id AND col.organization_id=s.organization_id
         WHERE s.organization_id=$1 AND s.client_id=$2
         ORDER BY COALESCE((SELECT MAX(dc.sent_at) FROM crm_deal_collections dc WHERE dc.organization_id=s.organization_id AND dc.share_id=s.id),s.created_at) DESC
         LIMIT 50`,
        [auth.organizationId, clientId]
      ),
      pool.query(
        `SELECT id,destination,date_from::text,date_to::text,stage FROM crm_deals
         WHERE organization_id=$1 AND client_id=$2 AND ($3::text IS NULL OR manager_id=$3 OR manager_id IS NULL)
           AND stage IN ('booking','payment','awaiting_departure','completed')
           AND date_from >= (NOW() AT TIME ZONE $4)::date
         ORDER BY date_from,id LIMIT 1`,
        [auth.organizationId, clientId, managerId, timeZone]
      ),
      pool.query(
        `WITH balances AS (
          SELECT d.id,d.destination,
            (CASE WHEN d.stage='refused' THEN d.retention_amount
                  ELSE COALESCE(d.sale_amount,NULLIF(plan.amount,0)) END) - COALESCE(paid.net,0) AS balance,
            plan.next_due
          FROM crm_deals d
          LEFT JOIN LATERAL (
            SELECT SUM(p.amount) AS amount,
              MIN(p.due_at) FILTER (WHERE progress.balance>0) AS next_due
            FROM crm_payment_plans p
            LEFT JOIN crm_payment_plan_progress(d.organization_id,d.id) progress ON progress.plan_id=p.id WHERE p.organization_id=d.organization_id AND p.deal_id=d.id
              AND p.direction='customer_to_agency' AND p.status<>'cancelled'
          ) plan ON TRUE
          LEFT JOIN LATERAL (
            SELECT SUM(CASE WHEN p.direction='customer_to_agency' THEN p.amount
                            WHEN p.direction='agency_to_customer' THEN -p.amount ELSE 0 END) AS net
            FROM crm_payments p WHERE p.organization_id=d.organization_id AND p.deal_id=d.id AND p.voided_at IS NULL
          ) paid ON TRUE
          WHERE d.organization_id=$1 AND d.client_id=$2
            AND ($3::text IS NULL OR d.manager_id=$3 OR d.manager_id IS NULL)
        )
        SELECT id,destination,balance,next_due FROM balances WHERE balance>0
        ORDER BY next_due NULLS LAST,id`,
        [auth.organizationId, clientId, financeManagerId]
      )
    ]);
    const trip = nextTrip.rows[0];
    const debts = debtsResult.rows.map((row) => ({
      id: row.id,
      destination: row.destination,
      balance: Number(row.balance),
      dueAt: row.next_due
    }));
    const purchased = dealsResult.rows.filter((row) => PURCHASE_STAGES.has(row.stage));
    const total = purchased.reduce((sum, row) => sum + Number(row.sale_amount || 0), 0);
    return send(res, 200, {
      client: { ...jsonObject(clientResult.rows[0].payload), id: clientId },
      canWrite: auth.access.canWrite === true,
      stats: {
        purchases: purchased.length,
        total,
        averageCheck: purchased.length ? Math.round(total / purchased.length) : null
      },
      nextTrip: trip
        ? {
            id: trip.id,
            destination: trip.destination,
            dateFrom: trip.date_from,
            dateTo: trip.date_to,
            stage: trip.stage
          }
        : null,
      customerDebt: {
        amount: debts.reduce((sum, item) => sum + item.balance, 0),
        deals: debts,
        restricted: financeManagerId !== null
      },
      deals: dealsResult.rows.map((row) => ({
        id: row.id,
        stage: row.stage,
        destination: row.destination,
        dateFrom: row.date_from,
        dateTo: row.date_to,
        saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
        managerId: row.manager_id,
        createdAt: row.created_at
      })),
      collections: sharesResult.rows.map((row) => ({
        shareId: row.id,
        collectionId: row.collection_id,
        title: row.title || row.title_snapshot || "Подборка",
        offers: row.offers == null ? null : Number(row.offers),
        sentAt: row.sent_at || row.created_at,
        views: Number(row.views || 0),
        ledToPurchase: row.led_to_purchase === true
      }))
    });
  }

  async function clientProfile(req, res, clientId, method) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: method === "PUT" });
    if (!auth) return true;

    const clientResult = await pool.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [
      clientId,
      auth.organizationId
    ]);
    if (!clientResult.rowCount) return send(res, 404, { error: "Клиент не найден" });

    if (method === "GET") {
      const result = await pool.query(
        "SELECT source,preferences,tags,companions,birthday,comment,marketing_consent_at,archived_at,version,created_at,updated_at FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2",
        [clientId, auth.organizationId]
      );
      const row = result.rows[0];
      return send(
        res,
        200,
        row
          ? {
              clientId,
              source: row.source,
              preferences: row.preferences || {},
              tags: row.tags || [],
              companions: row.companions || [],
              birthday: row.birthday || null,
              comment: row.comment || "",
              marketingConsentAt: row.marketing_consent_at || null,
              archivedAt: row.archived_at || null,
              version: row.version,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            }
          : {
              clientId,
              source: null,
              preferences: {},
              tags: [],
              companions: [],
              birthday: null,
              comment: "",
              marketingConsentAt: null,
              archivedAt: null,
              version: 0
            }
      );
    }

    const input = await body(req);
    const source = input.source == null ? null : String(input.source).trim().slice(0, 100);
    const preferences = jsonObject(input.preferences);
    const tags = Array.isArray(input.tags)
      ? [...new Set(input.tags.map((x) => String(x).trim()).filter(Boolean))].slice(0, 100)
      : [];
    const companions = Array.isArray(input.companions)
      ? input.companions.slice(0, 30).map((item) => {
          const value = jsonObject(item);
          return {
            name: String(value.name || "")
              .trim()
              .slice(0, 150),
            relation: String(value.relation || "")
              .trim()
              .slice(0, 80)
          };
        })
      : [];
    const birthday = input.birthday == null || input.birthday === "" ? null : String(input.birthday);
    if (birthday && !/^\d{4}-\d{2}-\d{2}$/.test(birthday))
      return send(res, 400, { error: "Укажите дату рождения в формате ГГГГ-ММ-ДД" });
    const comment = String(input.comment || "")
      .trim()
      .slice(0, 5000);
    const marketingConsentAt = input.marketingConsentAt ? new Date(input.marketingConsentAt) : null;
    if (marketingConsentAt && !Number.isFinite(marketingConsentAt.getTime()))
      return send(res, 400, { error: "Некорректная дата согласия на маркетинговую рассылку" });
    const version = Number(input.version);
    if (!Number.isInteger(version) || version < 0)
      return send(res, 400, { error: "Не указана версия профиля клиента" });

    const id = makeId("crm_event");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query(
        "SELECT version FROM crm_client_profiles WHERE client_id=$1 AND organization_id=$2 FOR UPDATE",
        [clientId, auth.organizationId]
      );
      const currentVersion = current.rowCount ? current.rows[0].version : 0;
      if (currentVersion !== version)
        throw httpError(409, "Карточка клиента изменилась. Обновите данные перед сохранением.", "VERSION_CONFLICT");
      const nextVersion = currentVersion + 1;
      await client.query(
        `INSERT INTO crm_client_profiles
          (id,organization_id,client_id,source,preferences,tags,companions,birthday,comment,marketing_consent_at,version,created_at,updated_at)
         VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10,$11,NOW(),NOW())
         ON CONFLICT(client_id) DO UPDATE SET source=EXCLUDED.source,preferences=EXCLUDED.preferences,
          tags=EXCLUDED.tags,companions=EXCLUDED.companions,birthday=EXCLUDED.birthday,comment=EXCLUDED.comment,
          marketing_consent_at=EXCLUDED.marketing_consent_at,version=EXCLUDED.version,updated_at=NOW()`,
        [
          makeId("crm_profile"),
          auth.organizationId,
          clientId,
          source,
          JSON.stringify(preferences),
          JSON.stringify(tags),
          JSON.stringify(companions),
          birthday,
          comment,
          marketingConsentAt ? marketingConsentAt.toISOString() : null,
          nextVersion
        ]
      );
      await client.query(
        "INSERT INTO crm_events(id,organization_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,'client_profile_updated',$4,'user',$5::jsonb)",
        [id, auth.organizationId, clientId, auth.user.id, JSON.stringify({ version: nextVersion })]
      );
      await client.query("COMMIT");
      return send(res, 200, {
        clientId,
        source,
        preferences,
        tags,
        companions,
        birthday,
        comment,
        marketingConsentAt: marketingConsentAt ? marketingConsentAt.toISOString() : null,
        version: nextVersion
      });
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
    const page = Math.max(1, Math.min(100000, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(u.searchParams.get("limit") || "50", 10) || 50));
    const offset = (page - 1) * limit;
    const stage = String(u.searchParams.get("stage") || "");
    if (stage && !STAGES.has(stage)) return send(res, 400, { error: "Неизвестный этап сделки" });
    const managerId =
      auth.user.role === "manager" &&
      !jsonObject(
        (
          await pool.query("SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1", [
            auth.organizationId
          ])
        ).rows[0]
      ).managers_can_view_all_deals
        ? auth.user.id
        : null;
    const managerFilter = String(u.searchParams.get("manager") || "")
      .trim()
      .slice(0, 120);
    const departureFrom = String(u.searchParams.get("departureFrom") || "").trim();
    const departureTo = String(u.searchParams.get("departureTo") || "").trim();
    const validDeparture = (date) =>
      !date ||
      (/^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date + "T00:00:00Z")) &&
        new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date);
    if (
      !validDeparture(departureFrom) ||
      !validDeparture(departureTo) ||
      (departureFrom && departureTo && departureFrom > departureTo)
    ) {
      return send(res, 400, { error: "Даты вылета должны быть в формате ГГГГ-ММ-ДД" });
    }
    const destinationFilter = String(u.searchParams.get("destination") || "")
      .trim()
      .slice(0, 200);
    const sourceFilter = String(u.searchParams.get("source") || "")
      .trim()
      .slice(0, 100);
    const scope = String(u.searchParams.get("scope") || "");
    const quick = String(u.searchParams.get("quick") || "");
    if (!["", "active", "no_tasks", "overdue", "payment_due", "departure", "all"].includes(quick))
      return send(res, 400, { error: "Неизвестный быстрый фильтр" });
    const sort = String(u.searchParams.get("sort") || "updated");
    const sortColumn = { updated: "updated_at", departure: "date_from", amount: "COALESCE(sale_amount,budget)" }[sort];
    const direction = String(u.searchParams.get("direction") || "desc");
    if (!["updated", "departure", "amount"].includes(sort) || !["asc", "desc"].includes(direction))
      return send(res, 400, { error: "Неизвестный порядок сортировки" });
    const mode = String(u.searchParams.get("mode") || "table");
    if (!["table", "kanban"].includes(mode)) return send(res, 400, { error: "Неизвестный вид сделок" });
    const timeZone = organizationTimeZone(read, auth.organizationId);
    const order = sortColumn + " " + direction.toUpperCase() + " NULLS LAST,id";
    const pageSql =
      mode === "kanban"
        ? `SELECT * FROM (SELECT filtered.*, ROW_NUMBER() OVER (PARTITION BY stage ORDER BY ${order}) AS board_rank FROM filtered) ranked
         WHERE board_rank > $5 AND board_rank <= $5 + $4`
        : `SELECT * FROM filtered ORDER BY ${order} LIMIT $4 OFFSET $5`;
    const result = await pool.query(
      `WITH candidates AS MATERIALIZED (
         SELECT d.*, c.payload AS client_payload,
           task.id AS next_task_id, task.text AS next_task_text, task.due_at AS next_task_due_at,
           task.due_on::text AS next_task_due_on,
           plan.due_at AS next_customer_plan_due_at,
           COALESCE(paid.net,0)::bigint AS customer_net_paid
         FROM crm_deals d
         JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id
         LEFT JOIN LATERAL (
           SELECT t.id,t.text,t.due_at,t.due_on FROM crm_tasks t
           WHERE t.organization_id=d.organization_id AND t.deal_id=d.id AND t.completed_at IS NULL AND t.suppressed_at IS NULL
           ORDER BY t.due_at NULLS LAST,t.created_at,t.id LIMIT 1
         ) task ON TRUE
         LEFT JOIN LATERAL (
           SELECT p.due_at FROM crm_payment_plans p
           JOIN crm_payment_plan_progress(d.organization_id,d.id) progress ON progress.plan_id=p.id
           WHERE p.organization_id=d.organization_id AND p.deal_id=d.id AND p.direction='customer_to_agency' AND progress.balance>0
           ORDER BY p.due_at,p.created_at,p.id LIMIT 1
         ) plan ON TRUE
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(CASE WHEN p.direction='customer_to_agency' THEN p.amount WHEN p.direction='agency_to_customer' THEN -p.amount ELSE 0 END),0) AS net
           FROM crm_payments p WHERE p.organization_id=d.organization_id AND p.deal_id=d.id AND p.voided_at IS NULL
         ) paid ON TRUE
         WHERE d.organization_id=$1 AND ($2::text IS NULL OR d.manager_id=$2 OR d.manager_id IS NULL)
           AND ($3='' OR d.stage=$3)
           AND ($6='' OR ($6='none' AND d.manager_id IS NULL) OR d.manager_id=$6)
           AND ($7='' OR d.date_from>=NULLIF($7,'')::date)
           AND ($8='' OR d.date_from<=NULLIF($8,'')::date)
           AND ($9='' OR d.destination ILIKE '%' || $9 || '%')
       ), base AS MATERIALIZED (
         SELECT *,stage NOT IN ('completed','refused') AS active,
           next_task_id IS NULL AS no_tasks,
           next_task_due_at < NOW() AS overdue,
           stage IN ('booking','payment','awaiting_departure') AND sale_amount > customer_net_paid AS payment_due,
           stage='awaiting_departure' AND date_from BETWEEN (NOW() AT TIME ZONE $13)::date AND (NOW() AT TIME ZONE $13)::date + 14 AS departure
         FROM candidates WHERE ($10='' OR source=$10)
       ), filtered AS MATERIALIZED (
         SELECT * FROM base
         WHERE ($11<>'active' OR active) AND CASE $12
           WHEN 'active' THEN active WHEN 'no_tasks' THEN active AND no_tasks
           WHEN 'overdue' THEN active AND overdue WHEN 'payment_due' THEN active AND payment_due
           WHEN 'departure' THEN active AND departure ELSE TRUE END
       ), paged AS (${pageSql}), row_data AS (
         SELECT p.*, COALESCE(tour.snapshot->>'hotel',tour.snapshot->>'hotelName',tour.snapshot->>'name') AS hotel,
           share_stats.sent_at AS last_sent_at, COALESCE(share_stats.linked,0)::int AS linked_collections,
           COALESCE(share_stats.views,0)::int AS share_views, COALESCE(share_stats.views_24h,0)::int AS share_views_24h
         FROM paged p LEFT JOIN crm_deal_tour tour ON tour.organization_id=p.organization_id AND tour.deal_id=p.id
         LEFT JOIN LATERAL (
           SELECT MAX(dc.sent_at) AS sent_at, COUNT(dc.id) AS linked,
             (SELECT COUNT(*) FROM analytics_events e WHERE e.organization_id=p.organization_id AND e.event_type='page_view'
                AND e.share_id IN (SELECT share_id FROM crm_deal_collections x WHERE x.organization_id=p.organization_id AND x.deal_id=p.id)
                AND COALESCE(e.payload->>'viewerUserId','')='') AS views,
             (SELECT COUNT(*) FROM analytics_events e WHERE e.organization_id=p.organization_id AND e.event_type='page_view'
                AND e.created_at>=NOW()-INTERVAL '24 hours'
                AND e.share_id IN (SELECT share_id FROM crm_deal_collections x WHERE x.organization_id=p.organization_id AND x.deal_id=p.id)
                AND COALESCE(e.payload->>'viewerUserId','')='') AS views_24h
           FROM crm_deal_collections dc WHERE dc.organization_id=p.organization_id AND dc.deal_id=p.id
         ) share_stats ON TRUE
       )
       SELECT (SELECT COALESCE(jsonb_agg(to_jsonb(row_data) ORDER BY ${order}),'[]'::jsonb) FROM row_data) AS items,
         (SELECT COUNT(*)::int FROM filtered) AS total,
         (SELECT COALESCE(SUM(COALESCE(sale_amount,budget,0)),0)::bigint FROM filtered) AS amount,
         (SELECT COALESCE(jsonb_object_agg(stage,jsonb_build_object('count',count,'amount',amount)),'{}'::jsonb)
            FROM (SELECT stage,COUNT(*)::int AS count,COALESCE(SUM(COALESCE(sale_amount,budget,0)),0) AS amount FROM filtered GROUP BY stage) grouped) AS stages,
         (SELECT jsonb_build_object('active',COUNT(*) FILTER (WHERE active),'all',COUNT(*),
            'no_tasks',COUNT(*) FILTER (WHERE active AND no_tasks),'overdue',COUNT(*) FILTER (WHERE active AND overdue),
            'payment_due',COUNT(*) FILTER (WHERE active AND payment_due),'departure',COUNT(*) FILTER (WHERE active AND departure)) FROM base) AS counts,
         (SELECT COALESCE(jsonb_agg(DISTINCT source) FILTER (WHERE source IS NOT NULL AND source<>''),'[]'::jsonb) FROM candidates) AS sources`,
      [
        auth.organizationId,
        managerId,
        stage,
        limit,
        offset,
        managerFilter,
        departureFrom,
        departureTo,
        destinationFilter,
        sourceFilter,
        scope,
        quick,
        timeZone
      ]
    );
    const summary = result.rows[0];
    return send(res, 200, {
      items: summary.items.map((row) => ({
        id: row.id,
        clientId: row.client_id,
        client: jsonObject(row.client_payload),
        managerId: row.manager_id,
        stage: row.stage,
        destination: row.destination,
        dateFrom: row.date_from,
        dateTo: row.date_to,
        adults: row.adults,
        children: row.children,
        childrenAges: row.children_ages || [],
        budget: row.budget == null ? null : Number(row.budget),
        saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
        retentionAmount: row.retention_amount == null ? null : Number(row.retention_amount),
        operator: row.operator,
        bookingNumber: row.booking_number,
        lossReason: row.loss_reason,
        source: row.source,
        version: row.version,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        hotel: row.hotel || null,
        customerPaid: row.sale_amount == null ? null : Number(row.customer_net_paid),
        signals: {
          nextTask: row.next_task_id
            ? { text: row.next_task_text, dueAt: row.next_task_due_at, dueOn: row.next_task_due_on }
            : null,
          lastSentAt: row.last_sent_at || null,
          linkedCollections: Number(row.linked_collections || 0),
          shareViews: Number(row.share_views || 0),
          shareViews24h: Number(row.share_views_24h || 0),
          nextCustomerPlanDueAt: row.next_customer_plan_due_at || null,
          customerBalance: row.sale_amount == null ? null : Number(row.sale_amount) - Number(row.customer_net_paid || 0)
        }
      })),
      page,
      limit,
      total: summary.total,
      amount: Number(summary.amount),
      stages: summary.stages,
      counts: summary.counts,
      sources: summary.sources,
      timeZone
    });
  }

  async function createClient(req, res) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: true });
    if (!auth) return true;
    const input = await body(req);
    const name = String(input.name || "")
      .trim()
      .slice(0, 150);
    const phone = String(input.phone || "")
      .trim()
      .slice(0, 80);
    const email = String(input.email || "")
      .trim()
      .toLowerCase()
      .slice(0, 150);
    if (!name && !phone && !email) return send(res, 400, { error: "Укажите имя, телефон или email клиента" });
    if (!validEmail(email)) return send(res, 400, { error: "Проверьте адрес электронной почты" });
    const source = String(input.source || "")
      .trim()
      .slice(0, 100);
    const clientId = makeId("client");
    const eventId = makeId("crm_event");
    const createdAt = new Date().toISOString();
    const payload = { name, phone, email, source: source || null, createdAt };
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["crm-client-create:" + auth.organizationId]);
      if (phone || email) {
        const duplicate = await db.query(
          `SELECT id FROM clients WHERE organization_id=$1 AND (
            ($2<>'' AND right(regexp_replace(coalesce(payload->>'phone',''),'[^0-9]','','g'),10)=$2)
            OR ($3<>'' AND lower(coalesce(payload->>'email',''))=$3)
          ) ORDER BY id LIMIT 1 FOR UPDATE`,
          [auth.organizationId, phoneKey(phone), email]
        );
        if (duplicate.rowCount) {
          const error = httpError(409, "Клиент с таким телефоном или email уже существует", "CLIENT_DUPLICATE");
          error.clientId = duplicate.rows[0].id;
          throw error;
        }
      }
      await db.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
        clientId,
        auth.organizationId,
        JSON.stringify(payload)
      ]);
      await db.query(
        `INSERT INTO crm_client_profiles
          (id,organization_id,client_id,source,preferences,tags,companions,version,created_at,updated_at)
         VALUES($1,$2,$3,$4,'{}'::jsonb,'[]'::jsonb,'[]'::jsonb,1,NOW(),NOW())`,
        [makeId("crm_profile"), auth.organizationId, clientId, source || null]
      );
      await db.query(
        `INSERT INTO crm_events(id,organization_id,client_id,type,actor_id,source,payload)
         VALUES($1,$2,$3,'client_created',$4,'user',$5::jsonb)`,
        [
          eventId,
          auth.organizationId,
          clientId,
          auth.user.id,
          JSON.stringify({ name, phone, email, source: source || null })
        ]
      );
      await db.query("COMMIT");

      // Keep the legacy client registry in sync: the browser extension and
      // collection endpoints still read db.clients, while CRM owns the
      // relational client/profile records in PostgreSQL.
      const state = read();
      state.clients = state.clients || {};
      state.clients[clientId] = {
        id: clientId,
        adminId: auth.organizationId,
        organizationId: auth.organizationId,
        name,
        phone,
        email,
        createdBy: auth.user.id,
        createdAt
      };
      await write(state);

      return send(res, 201, { id: clientId, name, phone, email, source: source || null, createdAt });
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      if (error.statusCode)
        return send(res, error.statusCode, { error: error.message, code: error.code, clientId: error.clientId });
      throw error;
    } finally {
      db.release();
    }
  }
  // Soft duplicate hints while a client is being typed in: same phone, same email or same name.
  async function clientDuplicates(req, res, u) {
    const auth = requireCrmUser(req, res, { hasCrmData: true });
    if (!auth) return true;
    const phone = phoneKey(u.searchParams.get("phone"));
    const email = String(u.searchParams.get("email") || "")
      .trim()
      .toLowerCase()
      .slice(0, 150);
    const name = normalizeSearch(u.searchParams.get("name")).slice(0, 150);
    if (phone.length < 7 && !email.includes("@") && name.length < 3) return send(res, 200, { items: [] });
    const result = await pool.query(
      `SELECT c.id,c.payload, p.archived_at,
              ($2<>'' AND right(regexp_replace(coalesce(c.payload->>'phone',''),'[^0-9]','','g'),10)=$2) AS phone_match,
              ($3<>'' AND lower(coalesce(c.payload->>'email',''))=$3) AS email_match,
              ($4<>'' AND replace(lower(coalesce(c.payload->>'name','')),'ё','е')=$4) AS name_match
       FROM clients c LEFT JOIN crm_client_profiles p ON p.client_id=c.id AND p.organization_id=c.organization_id
       WHERE c.organization_id=$1 AND p.archived_at IS NULL AND (
         ($2<>'' AND right(regexp_replace(coalesce(c.payload->>'phone',''),'[^0-9]','','g'),10)=$2)
         OR ($3<>'' AND lower(coalesce(c.payload->>'email',''))=$3)
         OR ($4<>'' AND replace(lower(coalesce(c.payload->>'name','')),'ё','е')=$4))
       ORDER BY c.id LIMIT 5`,
      [
        auth.organizationId,
        phone.length >= 7 ? phone : "",
        email.includes("@") ? email : "",
        name.length >= 3 ? name : ""
      ]
    );
    return send(res, 200, {
      items: result.rows.map((row) => {
        const client = jsonObject(row.payload);
        return {
          id: row.id,
          name: client.name || "",
          phone: client.phone || "",
          email: client.email || "",
          match: row.phone_match ? "phone" : row.email_match ? "email" : "name"
        };
      })
    });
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
    const validDate = (value) =>
      !value ||
      (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
        new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value);
    if (!validDate(dateFrom) || !validDate(dateTo) || (dateFrom && dateTo && dateTo < dateFrom)) {
      return send(res, 400, { error: "Проверьте даты тура" });
    }
    const adults = input.adults == null || input.adults === "" ? null : Number(input.adults);
    const children = input.children == null || input.children === "" ? null : Number(input.children);
    const budget = input.budget == null || input.budget === "" ? null : Number(input.budget);
    if ([adults, children, budget].some((value) => value !== null && (!Number.isSafeInteger(value) || value < 0))) {
      return send(res, 400, {
        error: "Количество туристов и бюджет должны быть целыми неотрицательными числами; бюджет передаётся в копейках."
      });
    }
    const childrenAges = Array.isArray(input.childrenAges) ? input.childrenAges.slice(0, 20).map(Number) : [];
    if (childrenAges.some((age) => !Number.isInteger(age) || age < 0 || age > 17)) {
      return send(res, 400, { error: "Возраст детей должен быть целым числом от 0 до 17" });
    }
    const clientCheck = await pool.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [
      clientId,
      auth.organizationId
    ]);
    if (!clientCheck.rowCount) return send(res, 404, { error: "Клиент не найден" });
    const id = makeId("crm_deal");
    const stage = "new_lead";
    const managerId = auth.user.role === "manager" ? auth.user.id : input.managerId ? String(input.managerId) : null;
    if (managerId) {
      const manager = await pool.query(
        "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
        [managerId, auth.organizationId]
      );
      if (!manager.rowCount) return send(res, 400, { error: "Ответственный менеджер не найден в организации" });
      if (auth.user.role === "manager" && managerId !== auth.user.id)
        return send(res, 403, { error: "Менеджер может назначить только себя" });
    }
    const eventId = makeId("crm_event");
    const dbClient = await pool.connect();
    try {
      await dbClient.query("BEGIN");
      await dbClient.query(
        "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,date_from,date_to,adults,children,children_ages,budget,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)",
        [
          id,
          auth.organizationId,
          clientId,
          managerId,
          stage,
          String(input.destination || "")
            .trim()
            .slice(0, 200) || null,
          dateFrom,
          dateTo,
          adults,
          children,
          JSON.stringify(childrenAges),
          budget,
          String(input.source || "")
            .trim()
            .slice(0, 100) || null
        ]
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

  async function getDealHistory(req, res, u, dealId) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present });
    if (!auth) return true;
    const filters = historyFilters(u.searchParams);
    if (!filters) return send(res, 400, { error: "Проверьте фильтр истории" });
    const history = await dealHistory(pool, {
      organizationId: auth.organizationId,
      dealId,
      managerId: auth.user.role === "manager" ? auth.user.id : null,
      ...filters
    });
    if (!history) return send(res, 404, { error: "Сделка не найдена" });
    return send(res, 200, { ...history, timeZone: organizationTimeZone(read, auth.organizationId) });
  }

  async function dealById(req, res, dealId, method) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return true;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write: method === "PATCH" });
    if (!auth) return true;

    const settings = await pool.query("SELECT managers_can_view_all_deals FROM crm_settings WHERE organization_id=$1", [
      auth.organizationId
    ]);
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
      if (auth.user.role === "manager" && !managerCanViewAll && row.manager_id && row.manager_id !== auth.user.id) {
        await dbClient.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (method === "GET") {
        const [tour, collections, tasks, events, crmSettingsRow, firstResponse, history] = await Promise.all([
          dbClient.query("SELECT snapshot,copied_at FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [
            dealId,
            auth.organizationId
          ]),
          dbClient.query(
            "SELECT id,share_id,collection_id,title_snapshot,sent_at,channel FROM crm_deal_collections WHERE deal_id=$1 AND organization_id=$2 ORDER BY sent_at DESC NULLS LAST",
            [dealId, auth.organizationId]
          ),
          dbClient.query(
            "SELECT id,type,text,due_at,due_on::text AS due_on,result,contact_outcome,completed_at,assignee_id,source,dedupe_key,suppressed_at,version FROM crm_tasks WHERE deal_id=$1 AND organization_id=$2 ORDER BY due_at NULLS LAST",
            [dealId, auth.organizationId]
          ),
          dbClient.query(
            "SELECT id,type,actor_id,source,payload,created_at FROM crm_events WHERE deal_id=$1 AND organization_id=$2 ORDER BY created_at DESC,id DESC LIMIT 100",
            [dealId, auth.organizationId]
          ),
          dbClient.query("SELECT loss_reasons FROM crm_settings WHERE organization_id=$1", [auth.organizationId]),
          dbClient.query(
            "SELECT created_at FROM crm_events WHERE deal_id=$1 AND organization_id=$2 AND type='first_response_recorded'",
            [dealId, auth.organizationId]
          ),
          dealHistory(dbClient, {
            organizationId: auth.organizationId,
            dealId,
            managerId: auth.user.role === "manager" ? auth.user.id : null,
            limit: 8
          })
        ]);
        await dbClient.query("COMMIT");
        return send(res, 200, {
          id: row.id,
          clientId: row.client_id,
          client: jsonObject(row.client_payload),
          managerId: row.manager_id,
          stage: row.stage,
          destination: row.destination,
          dateFrom: row.date_from,
          dateTo: row.date_to,
          adults: row.adults,
          children: row.children,
          childrenAges: row.children_ages || [],
          budget: row.budget == null ? null : Number(row.budget),
          saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
          retentionAmount: row.retention_amount == null ? null : Number(row.retention_amount),
          operator: row.operator,
          bookingNumber: row.booking_number,
          contractNumber: row.contract_number || null,
          contractDate: row.contract_date || null,
          lossReason: row.loss_reason,
          source: row.source,
          version: row.version,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          responseTrackingEnabled: row.response_tracking_enabled,
          firstResponseAt: firstResponse.rows[0]?.created_at || null,
          tour: tour.rows[0] ? { snapshot: tour.rows[0].snapshot, copiedAt: tour.rows[0].copied_at } : null,
          hasFlight: tour.rows[0] ? tourHasFlight(jsonObject(tour.rows[0].snapshot)) : null,
          collections: await (async () => {
            const ids = [...new Set(collections.rows.map((c) => c.collection_id).filter(Boolean))];
            const found = ids.length
              ? await dbClient.query(
                  "SELECT id,payload FROM collections WHERE organization_id=$1 AND id=ANY($2::text[])",
                  [auth.organizationId, ids]
                )
              : { rows: [] };
            const offersById = new Map(found.rows.map((r) => [r.id, collectionOffers(jsonObject(r.payload))]));
            return collections.rows.map((c) => ({ ...c, offers: offersById.get(c.collection_id) || [] }));
          })(),
          tasks: tasks.rows,
          timeZone: organizationTimeZone(read, auth.organizationId),
          events: events.rows,
          history,
          lossReasons: Array.isArray(crmSettingsRow.rows[0]?.loss_reasons) ? crmSettingsRow.rows[0].loss_reasons : []
        });
      }

      if (auth.user.role === "manager" && row.manager_id && row.manager_id !== auth.user.id) {
        await dbClient.query("ROLLBACK");
        return send(res, 403, { error: "Менеджер может изменять только свои и неназначенные сделки" });
      }
      const input = await body(req);
      const version = Number(input.version);
      if (!Number.isInteger(version) || version !== row.version) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, {
          error: "Сделка изменилась. Обновите данные перед сохранением.",
          code: "VERSION_CONFLICT"
        });
      }
      const fields = [
        ["destination", "destination", (value) => (value == null ? null : String(value).trim().slice(0, 200))],
        ["dateFrom", "date_from", (value) => value || null],
        ["dateTo", "date_to", (value) => value || null],
        ["adults", "adults", (value) => (value == null || value === "" ? null : Number(value))],
        ["children", "children", (value) => (value == null || value === "" ? null : Number(value))],
        ["budget", "budget", (value) => (value == null || value === "" ? null : Number(value))],
        ["saleAmount", "sale_amount", (value) => (value == null || value === "" ? null : Number(value))],
        ["retentionAmount", "retention_amount", (value) => (value == null || value === "" ? null : Number(value))],
        ["operator", "operator", (value) => (value == null ? null : String(value).trim().slice(0, 200))],
        ["bookingNumber", "booking_number", (value) => (value == null ? null : String(value).trim().slice(0, 100))],
        ["source", "source", (value) => (value == null ? null : String(value).trim().slice(0, 100))]
      ];
      const retentionChanged =
        Object.prototype.hasOwnProperty.call(input, "retentionAmount") &&
        (input.retentionAmount == null || input.retentionAmount === "" ? null : Number(input.retentionAmount)) !==
          (row.retention_amount == null ? null : Number(row.retention_amount));
      if (retentionChanged && row.operator_settlement_closed) {
        const reopenReason = String(input.settlementReopenReason || "").trim();
        if (!reopenReason) {
          await dbClient.query("ROLLBACK");
          return send(res, 422, {
            error: "Расчёт закрыт. Укажите причину переоткрытия при изменении суммы удержания."
          });
        }
        try {
          await reopenOperatorSettlement(dbClient, row, auth, reopenReason, "retention_amount_changed");
        } catch (error) {
          await dbClient.query("ROLLBACK");
          return send(res, error.statusCode || 500, { error: error.message, code: error.code });
        }
      }
      const updates = [];
      const values = [];
      for (const [inputKey, column, convert] of fields) {
        if (!Object.prototype.hasOwnProperty.call(input, inputKey)) continue;
        const value = convert(input[inputKey]);
        if (
          ["adults", "children", "budget", "saleAmount", "retentionAmount"].includes(inputKey) &&
          value !== null &&
          (!Number.isSafeInteger(value) || value < 0)
        ) {
          await dbClient.query("ROLLBACK");
          return send(res, 400, {
            error:
              "Количество и денежные суммы должны быть целыми неотрицательными числами; суммы передаются в копейках."
          });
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
        if (ages.some((age) => !Number.isInteger(age) || age < 0 || age > 17)) {
          await dbClient.query("ROLLBACK");
          return send(res, 400, { error: "Возраст детей должен быть целым числом от 0 до 17" });
        }
        updates.push("children_ages=$" + (values.length + 1) + "::jsonb");
        values.push(JSON.stringify(ages));
      }
      let managerChange = null;
      if (Object.prototype.hasOwnProperty.call(input, "managerId")) {
        const targetManagerId = input.managerId == null || input.managerId === "" ? null : String(input.managerId);
        const previousManagerId = row.manager_id || null;
        if (targetManagerId !== previousManagerId) {
          if (auth.user.role === "manager" && !(previousManagerId === null && targetManagerId === auth.user.id)) {
            await dbClient.query("ROLLBACK");
            return send(res, 403, { error: "Менеджер может только взять неназначенную сделку на себя" });
          }
          if (targetManagerId) {
            const manager = await dbClient.query(
              "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
              [targetManagerId, auth.organizationId]
            );
            if (!manager.rowCount) {
              await dbClient.query("ROLLBACK");
              return send(res, 400, { error: "Ответственный менеджер не найден в организации" });
            }
          }
          updates.push("manager_id=$" + (values.length + 1));
          values.push(targetManagerId);
          managerChange = { previousManagerId, newManagerId: targetManagerId };
        }
      }
      if (!updates.length) {
        await dbClient.query("ROLLBACK");
        return send(res, 400, { error: "Нет полей для изменения" });
      }
      const nextVersion = row.version + 1;
      values.push(dealId, auth.organizationId, version);
      const update = await dbClient.query(
        "UPDATE crm_deals SET " +
          updates.join(",") +
          ",version=version+1,updated_at=NOW() WHERE id=$" +
          (values.length - 2) +
          " AND organization_id=$" +
          (values.length - 1) +
          " AND version=$" +
          values.length +
          " RETURNING version,updated_at",
        values
      );
      if (!update.rowCount) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, {
          error: "Сделка изменилась. Обновите данные перед сохранением.",
          code: "VERSION_CONFLICT"
        });
      }
      let resultingVersion = nextVersion;
      let resultingStage = row.stage;
      if (Object.prototype.hasOwnProperty.call(input, "saleAmount")) {
        const refreshed = await dbClient.query(
          "SELECT * FROM crm_deals WHERE id=$1 AND organization_id=$2 FOR UPDATE",
          [dealId, auth.organizationId]
        );
        const totals = await paymentTotals(dbClient, auth.organizationId, dealId);
        const changedStage = await recalculateCustomerStage(
          dbClient,
          refreshed.rows[0],
          auth,
          totals,
          "Пересчёт после изменения суммы продажи"
        );
        if (changedStage) {
          resultingStage = changedStage;
          resultingVersion += 1;
        }
      }
      await dbClient.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_updated',$5,'user',$6::jsonb)",
        [
          makeId("crm_event"),
          auth.organizationId,
          dealId,
          row.client_id,
          auth.user.id,
          JSON.stringify({
            changedFields: fields
              .filter(([key]) => Object.prototype.hasOwnProperty.call(input, key))
              .map(([key]) => key)
              .concat(Object.prototype.hasOwnProperty.call(input, "childrenAges") ? ["childrenAges"] : []),
            version: resultingVersion,
            stageAfterRecalculation: resultingStage
          })
        ]
      );
      if (managerChange) {
        if (managerChange.previousManagerId && managerChange.newManagerId) {
          await dbClient.query(
            "UPDATE crm_tasks SET assignee_id=$1,version=version+1,updated_at=NOW() WHERE organization_id=$2 AND deal_id=$3 AND assignee_id=$4 AND completed_at IS NULL",
            [managerChange.newManagerId, auth.organizationId, dealId, managerChange.previousManagerId]
          );
        }
        await dbClient.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_manager_changed',$5,'user',$6::jsonb)",
          [makeId("crm_event"), auth.organizationId, dealId, row.client_id, auth.user.id, JSON.stringify(managerChange)]
        );
      }
      await dbClient.query("COMMIT");
      return send(res, 200, {
        id: dealId,
        version: resultingVersion,
        stage: resultingStage,
        managerId: managerChange ? managerChange.newManagerId : row.manager_id || null,
        updatedAt: update.rows[0].updated_at
      });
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
    const reason = String(input.reason || "")
      .trim()
      .slice(0, 1000);
    const confirmed = input.confirm === true;
    const dbClient = await pool.connect();
    try {
      await dbClient.query("BEGIN");
      const selected = await dbClient.query(
        "SELECT d.*, c.payload AS client_payload FROM crm_deals d JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id WHERE d.id=$1 AND d.organization_id=$2 FOR UPDATE OF d",
        [dealId, auth.organizationId]
      );
      if (!selected.rowCount) {
        await dbClient.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      const deal = selected.rows[0];
      if (auth.user.role === "manager" && deal.manager_id && deal.manager_id !== auth.user.id) {
        await dbClient.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (deal.version !== version) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, {
          error: "Сделка изменилась. Обновите данные перед сменой этапа.",
          code: "VERSION_CONFLICT"
        });
      }
      if (deal.stage === targetStage) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, { error: "Сделка уже находится на этом этапе" });
      }
      if (deal.stage === "refused") {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Отказ является конечным этапом. Изменить его нельзя." });
      }
      if (deal.stage === "completed" && targetStage === "refused") {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Завершённую сделку нельзя перевести в отказ." });
      }
      const stages = [
        "new_lead",
        "collection_sent",
        "discussion",
        "booking",
        "payment",
        "awaiting_departure",
        "completed"
      ];
      const from = stages.indexOf(deal.stage),
        to = stages.indexOf(targetStage);
      const refusal = targetStage === "refused";
      const tourResult = await dbClient.query(
        "SELECT snapshot FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2",
        [dealId, auth.organizationId]
      );
      const tourSnapshot = jsonObject(tourResult.rows[0]?.snapshot);
      const hasFlight = tourHasFlight(tourSnapshot);
      const flightlessCompletion =
        targetStage === "completed" && ["booking", "payment"].includes(deal.stage) && !hasFlight;
      if (targetStage === "awaiting_departure" && tourResult.rowCount && !hasFlight) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, {
          error: "Тур без перелёта не проходит этап «Ожидает вылета»: после полной оплаты сделка завершается.",
          code: "TOUR_WITHOUT_FLIGHT"
        });
      }
      const backward = !refusal && to >= 0 && to < from;
      if (backward && (!confirmed || !reason)) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, {
          error: "Для возврата на предыдущий этап подтвердите действие и укажите причину.",
          code: "STAGE_ROLLBACK_CONFIRMATION_REQUIRED"
        });
      }
      if (refusal && !reason) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Для отказа укажите причину." });
      }
      if (refusal) {
        const configuredReasons = await dbClient.query(
          "SELECT loss_reasons FROM crm_settings WHERE organization_id=$1",
          [auth.organizationId]
        );
        const allowedReasons = Array.isArray(configuredReasons.rows[0]?.loss_reasons)
          ? configuredReasons.rows[0].loss_reasons
          : [];
        if (allowedReasons.length && !allowedReasons.includes(reason)) {
          await dbClient.query("ROLLBACK");
          return send(res, 422, { error: "Выберите причину отказа из списка настроек CRM." });
        }
      }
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
      const received = Number(payments.rows[0].received),
        refunded = Number(payments.rows[0].refunded);
      const netPaid = received - refunded;
      const sale = deal.sale_amount == null ? null : Number(deal.sale_amount);
      const today = new Date().toISOString().slice(0, 10);
      const returned = !!deal.date_to && String(deal.date_to).slice(0, 10) <= today;
      if (targetStage === "collection_sent" && !String(input.channel || "").trim()) {
        // A collection already linked to the deal is enough: no need to name it again.
        const linked = await dbClient.query(
          "SELECT title_snapshot,channel FROM crm_deal_collections WHERE deal_id=$1 AND organization_id=$2 ORDER BY sent_at DESC NULLS LAST LIMIT 1",
          [dealId, auth.organizationId]
        );
        if (!linked.rowCount) {
          await dbClient.query("ROLLBACK");
          return send(res, 422, { error: "Укажите подборку или канал отправки." });
        }
        input.channel = String(linked.rows[0].channel || linked.rows[0].title_snapshot || "collection");
      }
      if (targetStage === "booking") {
        const tour = await dbClient.query("SELECT 1 FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [
          dealId,
          auth.organizationId
        ]);
        if (!tour.rowCount || sale == null) {
          await dbClient.query("ROLLBACK");
          return send(res, 422, { error: "Для этапа «Бронь» нужны выбранный тур и сумма продажи." });
        }
      }
      if (targetStage === "payment" && (sale == null || netPaid <= 0)) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, {
          error: "Этап «Оплата» устанавливается после первой фактической оплаты туриста; укажите сумму продажи."
        });
      }
      if (targetStage === "awaiting_departure") {
        if (!deal.date_from || !deal.date_to || sale == null) {
          await dbClient.query("ROLLBACK");
          return send(res, 422, { error: "Для этапа «Ожидает вылета» укажите даты тура и сумму продажи." });
        }
        if (netPaid < sale) {
          await dbClient.query("ROLLBACK");
          return send(res, 422, {
            error: "Нельзя перевести сделку в «Ожидает вылета»: турист оплатил не всю сумму.",
            code: "CUSTOMER_DEBT_REMAINS"
          });
        }
      }
      if (targetStage === "completed" && flightlessCompletion && (sale == null || netPaid < sale)) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Тур без перелёта можно завершить после полной оплаты туристом." });
      }
      if (targetStage === "completed" && !flightlessCompletion && !returned) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Завершить сделку вручную можно только после даты возвращения." });
      }
      if (targetStage === "completed" && !confirmed) {
        await dbClient.query("ROLLBACK");
        return send(res, 422, { error: "Подтвердите завершение сделки." });
      }
      const nextVersion = deal.version + 1;
      const updated = await dbClient.query(
        "UPDATE crm_deals SET stage=$1,loss_reason=$2,version=version+1,updated_at=NOW() WHERE id=$3 AND organization_id=$4 AND version=$5 RETURNING version,updated_at",
        [targetStage, refusal ? reason : deal.loss_reason, dealId, auth.organizationId, version]
      );
      if (!updated.rowCount) {
        await dbClient.query("ROLLBACK");
        return send(res, 409, {
          error: "Сделка изменилась. Обновите данные перед сменой этапа.",
          code: "VERSION_CONFLICT"
        });
      }
      const payload = {
        previousStage: deal.stage,
        newStage: targetStage,
        reason: reason || null,
        version: nextVersion,
        customerReceived: received,
        customerRefunded: refunded,
        customerNetPaid: netPaid,
        customerBalance: sale == null ? null : sale - netPaid,
        channel:
          targetStage === "collection_sent"
            ? String(input.channel || "")
                .trim()
                .slice(0, 80)
            : null,
        saleAmount: deal.sale_amount == null ? null : Number(deal.sale_amount),
        managerId: deal.manager_id || null,
        source: deal.source || null,
        destination: deal.destination || null
      };
      await dbClient.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_stage_changed',$5,'user',$6::jsonb)",
        [makeId("crm_event"), auth.organizationId, dealId, deal.client_id, auth.user.id, JSON.stringify(payload)]
      );
      await dbClient.query("COMMIT");
      return send(res, 200, {
        id: dealId,
        previousStage: deal.stage,
        stage: targetStage,
        version: nextVersion,
        customerReceived: received,
        customerRefunded: refunded,
        customerNetPaid: netPaid,
        customerBalance: sale == null ? null : sale - netPaid,
        hasCustomerDebt: sale != null && sale - netPaid > 0,
        updatedAt: updated.rows[0].updated_at
      });
    } catch (error) {
      await dbClient.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      dbClient.release();
    }
  }

  async function financeAccess(req, res, write = false) {
    const preliminary = requireCrmUser(req, res, { hasCrmData: true });
    if (!preliminary) return null;
    const present = await hasCrmData(preliminary.organizationId);
    const auth = requireCrmUser(req, res, { hasCrmData: present, write });
    return auth || null;
  }

  async function dealForFinance(db, dealId, organizationId, auth) {
    const result = await db.query("SELECT * FROM crm_deals WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
      dealId,
      organizationId
    ]);
    if (!result.rowCount) return null;
    const deal = result.rows[0];
    if (auth.user.role === "manager" && deal.manager_id && deal.manager_id !== auth.user.id) return null;
    return deal;
  }

  async function managerFinancePermission(db, auth, key) {
    if (auth.user.role !== "manager") return true;
    const result = await db.query("SELECT manager_permissions FROM crm_settings WHERE organization_id=$1", [
      auth.organizationId
    ]);
    return jsonObject(result.rows[0]?.manager_permissions)[key] === true;
  }

  async function settlementPermission(db, auth) {
    return managerFinancePermission(db, auth, "close_operator_settlement");
  }

  async function reopenOperatorSettlement(db, deal, auth, reason, action) {
    if (!deal.operator_settlement_closed) return false;
    if (!(await settlementPermission(db, auth)))
      throw httpError(403, "Нет разрешения на переоткрытие расчёта с оператором.");
    const normalizedReason = String(reason || "")
      .trim()
      .slice(0, 1000);
    if (!normalizedReason) throw httpError(422, "Для изменения закрытого расчёта укажите причину переоткрытия.");
    const previousEvent = await db.query(
      "SELECT id,payload,created_at FROM crm_events WHERE organization_id=$1 AND deal_id=$2 AND type='operator_settlement_closed' ORDER BY created_at DESC,id DESC LIMIT 1",
      [auth.organizationId, deal.id]
    );
    const previousClose = {
      amount: Number(deal.operator_final_amount),
      closedAt: deal.operator_settlement_closed_at,
      closedBy: deal.operator_settlement_closed_by,
      eventId: previousEvent.rows[0]?.id || null
    };
    await db.query(
      "UPDATE crm_deals SET operator_settlement_closed=FALSE,operator_settlement_closed_at=NULL,operator_settlement_closed_by=NULL,updated_at=NOW() WHERE id=$1 AND organization_id=$2",
      [deal.id, auth.organizationId]
    );
    await db.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'operator_settlement_reopened',$5,'user',$6::jsonb) RETURNING created_at",
      [
        makeId("crm_event"),
        auth.organizationId,
        deal.id,
        deal.client_id,
        auth.user.id,
        JSON.stringify({
          reason: normalizedReason,
          action,
          reopenedBy: auth.user.id,
          previousClose,
          previousCloseEventId: previousClose.eventId
        })
      ]
    );
    deal.operator_settlement_closed = false;
    deal.operator_settlement_closed_at = null;
    deal.operator_settlement_closed_by = null;
    return true;
  }

  async function paymentTotals(db, organizationId, dealId) {
    const result = await db.query(
      `SELECT
        COALESCE(SUM(amount) FILTER (WHERE direction='customer_to_agency'),0)::bigint AS customer_received,
        COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_customer'),0)::bigint AS customer_refunded,
        COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_operator'),0)::bigint AS operator_paid,
        COALESCE(SUM(amount) FILTER (WHERE direction='operator_to_agency'),0)::bigint AS operator_refunded
       FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 AND voided_at IS NULL`,
      [organizationId, dealId]
    );
    const row = result.rows[0];
    return {
      customerReceived: Number(row.customer_received),
      customerRefunded: Number(row.customer_refunded),
      operatorPaid: Number(row.operator_paid),
      operatorRefunded: Number(row.operator_refunded)
    };
  }

  async function recalculatePaymentPlans(db, organizationId, dealId) {
    await db.query("SELECT crm_sync_payment_plan_statuses($1,$2)", [organizationId, dealId]);
  }

  async function recalculateCustomerStage(db, deal, auth, totals, reason) {
    if (deal.stage === "refused" || deal.sale_amount == null) return null;
    const tour = await db.query("SELECT snapshot FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [
      deal.id,
      auth.organizationId
    ]);
    const withoutFlight = tour.rowCount > 0 && !tourHasFlight(jsonObject(tour.rows[0].snapshot));
    const today = new Date().toISOString().slice(0, 10);
    const tripOver =
      !!deal.date_to &&
      String(deal.date_to instanceof Date ? deal.date_to.toISOString() : deal.date_to).slice(0, 10) < today;
    // A completed flightless deal reopens only while the trip is not over (e.g. a voided payment).
    if (deal.stage === "completed" && (!withoutFlight || tripOver)) return null;
    const targetDue = Number(deal.sale_amount);
    const net = totals.customerReceived - totals.customerRefunded;
    const balance = targetDue - net;
    let next = deal.stage;
    const hasTourDates = !!(deal.date_from && deal.date_to);
    const paidStage = withoutFlight ? "completed" : "awaiting_departure";
    const canFinish = withoutFlight || hasTourDates;
    if (balance > 0 && (deal.stage === "awaiting_departure" || deal.stage === "completed"))
      next = net <= 0 ? "booking" : "payment";
    else if (deal.stage === "booking" && net > 0) next = balance <= 0 && canFinish ? paidStage : "payment";
    else if (balance <= 0 && deal.stage === "payment" && canFinish) next = paidStage;
    if (next === deal.stage) return null;
    const updated = await db.query(
      "UPDATE crm_deals SET stage=$1,version=version+1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 RETURNING version",
      [next, deal.id, auth.organizationId]
    );
    await db.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_stage_changed',$5,'system',$6::jsonb)",
      [
        makeId("crm_event"),
        auth.organizationId,
        deal.id,
        deal.client_id,
        auth.user.id,
        JSON.stringify({
          previousStage: deal.stage,
          newStage: next,
          reason: reason || "Пересчёт после изменения платежей",
          source: "payment_recalculation",
          customerNetPaid: net,
          customerBalance: balance,
          version: updated.rows[0].version
        })
      ]
    );
    return next;
  }

  async function financeSummary(db, deal, auth) {
    const totals = await paymentTotals(db, auth.organizationId, deal.id);
    const plans = await db.query(
      `SELECT p.*, COALESCE(x.paid,0)::bigint AS crm_paid_amount,
         COALESCE(x.effective_status,p.status) AS crm_status
       FROM crm_payment_plans p LEFT JOIN crm_payment_plan_progress($1,$2) x ON x.plan_id=p.id
       WHERE p.organization_id=$1 AND p.deal_id=$2 ORDER BY p.due_at,p.created_at,p.id`,
      [auth.organizationId, deal.id]
    );
    const customerPlanDue = plans.rows
      .filter((p) => p.direction === "customer_to_agency" && p.status !== "cancelled")
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const receivedDue =
      deal.stage === "refused"
        ? deal.retention_amount == null
          ? null
          : Number(deal.retention_amount)
        : deal.sale_amount == null
          ? customerPlanDue > 0
            ? customerPlanDue
            : null
          : Number(deal.sale_amount);
    const customerNet = totals.customerReceived - totals.customerRefunded;
    const customerBalance = receivedDue == null ? null : receivedDue - customerNet;
    const operatorPlans = plans.rows.filter((p) => p.direction === "agency_to_operator" && p.status !== "cancelled");
    const operatorDue = deal.operator_settlement_closed
      ? Number(deal.operator_final_amount)
      : operatorPlans.reduce((sum, p) => sum + Number(p.amount), 0);
    const operatorNet = totals.operatorPaid - totals.operatorRefunded;
    const operatorBalance = operatorDue - operatorNet;
    const expectedCommission = operatorPlans.length
      ? receivedDue == null
        ? null
        : receivedDue - operatorPlans.reduce((sum, p) => sum + Number(p.amount), 0)
      : null;
    const actualCommission =
      deal.operator_settlement_closed && receivedDue != null ? receivedDue - Number(deal.operator_final_amount) : null;
    return {
      currency: "RUB",
      totals,
      customer: {
        amountDue: receivedDue,
        paid: totals.customerReceived,
        refunded: totals.customerRefunded,
        netPaid: customerNet,
        balance: customerBalance,
        hasDebt: customerBalance != null && customerBalance > 0,
        refundDue: customerBalance != null && customerBalance < 0 ? -customerBalance : 0,
        overdue:
          customerBalance != null &&
          customerBalance > 0 &&
          plans.rows.some(
            (p) =>
              p.direction === "customer_to_agency" &&
              p.status !== "cancelled" &&
              new Date(p.due_at) < new Date() &&
              Number(p.amount) > Number(p.crm_paid_amount || 0)
          )
      },
      operator: {
        amountDue: operatorPlans.length || deal.operator_settlement_closed ? operatorDue : null,
        paid: totals.operatorPaid,
        refunded: totals.operatorRefunded,
        netPaid: operatorNet,
        balance: operatorPlans.length || deal.operator_settlement_closed ? operatorBalance : null,
        overdue: plans.rows.some(
          (p) =>
            p.direction === "agency_to_operator" &&
            p.status !== "cancelled" &&
            new Date(p.due_at) < new Date() &&
            Number(p.amount) > Number(p.crm_paid_amount || 0)
        )
      },
      commission: {
        expected: expectedCommission,
        actual: actualCommission,
        actualConfirmed: deal.operator_settlement_closed
      },
      operatorSettlement: {
        closed: deal.operator_settlement_closed,
        closedAt: deal.operator_settlement_closed_at,
        closedBy: deal.operator_settlement_closed_by,
        finalAmount: deal.operator_final_amount == null ? null : Number(deal.operator_final_amount)
      },
      plans: plans.rows.map((p) => ({
        id: p.id,
        direction: p.direction,
        amount: Number(p.amount),
        dueAt: p.due_at,
        status: p.crm_status,
        paid: Number(p.crm_paid_amount || 0),
        balance: Math.max(0, Number(p.amount || 0) - Number(p.crm_paid_amount || 0)),
        overpayment: Math.max(0, Number(p.crm_paid_amount || 0) - Number(p.amount)),
        comment: p.comment,
        version: p.version,
        cancelReason: p.cancel_reason
      }))
    };
  }

  async function getFinance(req, res, dealId) {
    const auth = await financeAccess(req, res, false);
    if (!auth) return true;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const deal = await dealForFinance(db, dealId, auth.organizationId, auth);
      if (!deal) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      const summary = await financeSummary(db, deal, auth);
      // The form shows only operations the current user can perform. POST still checks
      // the same permissions again inside its own transaction before any write.
      const canWrite = auth.access.canWrite === true;
      const operatorAllowed =
        canWrite &&
        (await managerFinancePermission(db, auth, "operator_payments")) &&
        (!deal.operator_settlement_closed || (await settlementPermission(db, auth)));
      const refundAllowed = canWrite && (await managerFinancePermission(db, auth, "refunds"));
      const paymentPermissions = {
        customer_to_agency: canWrite,
        agency_to_operator: operatorAllowed,
        agency_to_customer: refundAllowed,
        operator_to_agency: operatorAllowed && refundAllowed
      };
      const payments = await db.query(
        "SELECT id,plan_id,direction,amount,paid_at,method,comment,reason,voided_at,void_reason,created_by,created_at FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 ORDER BY paid_at DESC,created_at DESC",
        [auth.organizationId, dealId]
      );
      await db.query("COMMIT");
      return send(res, 200, {
        ...summary,
        paymentPermissions,
        payments: payments.rows.map((p) => ({ ...p, amount: Number(p.amount) }))
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
  }

  async function closeOperatorSettlement(req, res, dealId) {
    const auth = await financeAccess(req, res, true);
    if (!auth) return true;
    const input = await body(req),
      amount = Number(input.finalAmount);
    if (!Number.isSafeInteger(amount) || amount < 0)
      return send(res, 400, { error: "Укажите итоговую сумму расчёта в целых копейках." });
    if (input.confirm !== true) return send(res, 422, { error: "Для закрытия расчёта требуется явное подтверждение." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const deal = await dealForFinance(db, dealId, auth.organizationId, auth);
      if (!deal) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (!(await settlementPermission(db, auth))) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на закрытие расчёта с оператором." });
      }
      if (deal.operator_settlement_closed) {
        await db.query("ROLLBACK");
        return send(res, 409, { error: "Расчёт уже закрыт. Сначала переоткройте его с причиной." });
      }
      const comment =
        String(input.comment || "")
          .trim()
          .slice(0, 1000) || null;
      const updated = await db.query(
        "UPDATE crm_deals SET operator_settlement_closed=TRUE,operator_settlement_closed_at=NOW(),operator_settlement_closed_by=$1,operator_final_amount=$2,version=version+1,updated_at=NOW() WHERE id=$3 AND organization_id=$4 RETURNING operator_settlement_closed_at,version",
        [auth.user.id, amount, dealId, auth.organizationId]
      );
      const closeEventId = makeId("crm_event");
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'operator_settlement_closed',$5,'user',$6::jsonb)",
        [
          closeEventId,
          auth.organizationId,
          dealId,
          deal.client_id,
          auth.user.id,
          JSON.stringify({
            finalAmount: amount,
            closedAt: updated.rows[0].operator_settlement_closed_at,
            closedBy: auth.user.id,
            version: updated.rows[0].version,
            calculationVersion: updated.rows[0].version,
            comment
          })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, {
        dealId,
        closed: true,
        finalAmount: amount,
        closedAt: updated.rows[0].operator_settlement_closed_at,
        version: updated.rows[0].version
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function reopenOperatorSettlementRoute(req, res, dealId) {
    const auth = await financeAccess(req, res, true);
    if (!auth) return true;
    const input = await body(req),
      reason = String(input.reason || "")
        .trim()
        .slice(0, 1000);
    if (!reason) return send(res, 400, { error: "Укажите причину переоткрытия расчёта." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const deal = await dealForFinance(db, dealId, auth.organizationId, auth);
      if (!deal) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (!(await settlementPermission(db, auth))) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на переоткрытие расчёта с оператором." });
      }
      if (!deal.operator_settlement_closed) {
        await db.query("ROLLBACK");
        return send(res, 409, { error: "Расчёт уже открыт." });
      }
      await reopenOperatorSettlement(db, deal, auth, reason, "manual_reopen");
      const updated = await db.query(
        "UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2 RETURNING version",
        [dealId, auth.organizationId]
      );
      await db.query("COMMIT");
      return send(res, 200, { dealId, closed: false, version: updated.rows[0].version });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      if (e.statusCode) return send(res, e.statusCode, { error: e.message, code: e.code });
      throw e;
    } finally {
      db.release();
    }
  }

  async function createPaymentPlan(req, res, dealId) {
    const auth = await financeAccess(req, res, true);
    if (!auth) return true;
    const input = await body(req);
    const direction = String(input.direction || "");
    const amount = Number(input.amount),
      dueAt = new Date(input.dueAt);
    if (
      !["customer_to_agency", "agency_to_operator"].includes(direction) ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      !Number.isFinite(dueAt.getTime())
    )
      return send(res, 400, { error: "Укажите направление, положительную сумму в копейках и корректный срок." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const deal = await dealForFinance(db, dealId, auth.organizationId, auth);
      if (!deal) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (direction === "agency_to_operator" && !(await managerFinancePermission(db, auth, "operator_payments"))) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на операции с оплатами оператора." });
      }
      const id = makeId("crm_plan");
      await db.query(
        "INSERT INTO crm_payment_plans(id,organization_id,deal_id,direction,amount,due_at,comment) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          id,
          auth.organizationId,
          dealId,
          direction,
          amount,
          dueAt.toISOString(),
          String(input.comment || "")
            .trim()
            .slice(0, 1000) || null
        ]
      );
      await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
        dealId,
        auth.organizationId
      ]);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'payment_plan_created',$5,'user',$6::jsonb)",
        [
          makeId("crm_event"),
          auth.organizationId,
          dealId,
          deal.client_id,
          auth.user.id,
          JSON.stringify({ planId: id, direction, amount, dueAt: dueAt.toISOString() })
        ]
      );
      await recalculatePaymentPlans(db, auth.organizationId, dealId);
      const status = (await db.query("SELECT status FROM crm_payment_plans WHERE id=$1", [id])).rows[0].status;
      await db.query("COMMIT");
      return send(res, 201, { id, direction, amount, dueAt: dueAt.toISOString(), status });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
  }

  async function updatePaymentPlan(req, res, planId) {
    const auth = await financeAccess(req, res, true);
    if (!auth) return true;
    const input = await body(req),
      db = await pool.connect();
    try {
      await db.query("BEGIN");
      // Serialize all plan edits and payments on the same deal before locking its plan rows.
      // Otherwise a simultaneous payment (deal -> plans) and plan edit could deadlock (plan -> deal).
      const target = await db.query("SELECT deal_id FROM crm_payment_plans WHERE id=$1 AND organization_id=$2", [
        planId,
        auth.organizationId
      ]);
      if (!target.rowCount || !(await dealForFinance(db, target.rows[0].deal_id, auth.organizationId, auth))) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "План не найден" });
      }
      const found = await db.query(
        "SELECT p.*,d.client_id,d.manager_id FROM crm_payment_plans p JOIN crm_deals d ON d.id=p.deal_id AND d.organization_id=p.organization_id WHERE p.id=$1 AND p.organization_id=$2 FOR UPDATE OF p",
        [planId, auth.organizationId]
      );
      if (!found.rowCount) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "План не найден" });
      }
      const p = found.rows[0];
      if (auth.user.role === "manager" && p.manager_id && p.manager_id !== auth.user.id) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "План не найден" });
      }
      if (p.direction === "agency_to_operator" && !(await managerFinancePermission(db, auth, "operator_payments"))) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на операции с планами оплат оператора." });
      }
      if (Number(input.version) !== p.version) {
        await db.query("ROLLBACK");
        return send(res, 409, { error: "План изменился. Обновите данные.", code: "VERSION_CONFLICT" });
      }
      if (p.status === "cancelled") {
        await db.query("ROLLBACK");
        return send(res, 409, { error: "Отменённый план нельзя изменить." });
      }
      const before = { amount: Number(p.amount), dueAt: p.due_at, comment: p.comment };
      if (input.cancel === true) {
        const reason = String(input.reason || "")
          .trim()
          .slice(0, 1000);
        const paid = await db.query(
          "SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM crm_payments WHERE plan_id=$1 AND voided_at IS NULL",
          [planId]
        );
        if (!reason) {
          await db.query("ROLLBACK");
          return send(res, 422, { error: "Укажите причину отмены плана." });
        }
        if (Number(paid.rows[0].amount) > 0) {
          await db.query("ROLLBACK");
          return send(res, 422, { error: "Нельзя отменить план с действующими платежами." });
        }
        await db.query(
          "UPDATE crm_payment_plans SET status='cancelled',cancelled_at=NOW(),cancel_reason=$1,version=version+1,updated_at=NOW() WHERE id=$2",
          [reason, planId]
        );
        await db.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'payment_plan_cancelled',$5,'user',$6::jsonb)",
          [
            makeId("crm_event"),
            auth.organizationId,
            p.deal_id,
            p.client_id,
            auth.user.id,
            JSON.stringify({ planId, reason, previous: before })
          ]
        );
      } else {
        const amount = input.amount == null ? Number(p.amount) : Number(input.amount);
        const dueAt = input.dueAt == null ? p.due_at : new Date(input.dueAt);
        if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isFinite(new Date(dueAt).getTime())) {
          await db.query("ROLLBACK");
          return send(res, 400, { error: "Проверьте сумму и срок плана." });
        }
        await db.query(
          "UPDATE crm_payment_plans SET amount=$1,due_at=$2,comment=$3,version=version+1,updated_at=NOW() WHERE id=$4",
          [
            amount,
            new Date(dueAt).toISOString(),
            input.comment == null ? p.comment : String(input.comment).trim().slice(0, 1000) || null,
            planId
          ]
        );
        await db.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'payment_plan_updated',$5,'user',$6::jsonb)",
          [
            makeId("crm_event"),
            auth.organizationId,
            p.deal_id,
            p.client_id,
            auth.user.id,
            JSON.stringify({ planId, previous: before, next: { amount, dueAt: new Date(dueAt).toISOString() } })
          ]
        );
      }
      await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
        p.deal_id,
        auth.organizationId
      ]);
      await recalculatePaymentPlans(db, auth.organizationId, p.deal_id);
      await db.query("COMMIT");
      return send(res, 200, { id: planId, cancelled: input.cancel === true, version: p.version + 1 });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
  }

  async function createPayment(req, res, dealId) {
    const auth = await financeAccess(req, res, true);
    if (!auth) return true;
    const input = await body(req),
      direction = String(input.direction || "");
    const amount = Number(input.amount),
      paidAt = new Date(input.paidAt || Date.now());
    const refunds = ["agency_to_customer", "operator_to_agency"].includes(direction);
    if (
      !["customer_to_agency", "agency_to_customer", "agency_to_operator", "operator_to_agency"].includes(direction) ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      !Number.isFinite(paidAt.getTime())
    )
      return send(res, 400, { error: "Проверьте направление, сумму в копейках и дату платежа." });
    if (refunds && !String(input.reason || "").trim())
      return send(res, 400, { error: "Для возврата обязательна причина." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const deal = await dealForFinance(db, dealId, auth.organizationId, auth);
      if (!deal) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      if (
        (direction === "agency_to_operator" || direction === "operator_to_agency") &&
        !(await managerFinancePermission(db, auth, "operator_payments"))
      ) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на операции с оплатами оператора." });
      }
      if (
        (direction === "agency_to_operator" || direction === "operator_to_agency") &&
        deal.operator_settlement_closed
      ) {
        const reopenReason = String(input.settlementReopenReason || input.reason || "").trim();
        if (!reopenReason) {
          await db.query("ROLLBACK");
          return send(res, 422, { error: "Расчёт закрыт. Укажите причину его переоткрытия." });
        }
        await reopenOperatorSettlement(
          db,
          deal,
          auth,
          reopenReason,
          refunds ? "operator_refund_recorded" : "operator_payment_recorded"
        );
      }
      if (refunds && !(await managerFinancePermission(db, auth, "refunds"))) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на возвраты." });
      }
      const planId = input.planId ? String(input.planId) : null;
      if (refunds && planId) {
        await db.query("ROLLBACK");
        return send(res, 400, { error: "Возврат нельзя привязать к плану." });
      }
      if (planId) {
        const plan = await db.query(
          "SELECT id FROM crm_payment_plans WHERE id=$1 AND organization_id=$2 AND deal_id=$3 AND direction=$4 AND status<>'cancelled' FOR UPDATE",
          [planId, auth.organizationId, dealId, direction]
        );
        if (!plan.rowCount) {
          await db.query("ROLLBACK");
          return send(res, 400, { error: "План не найден, отменён или имеет другое направление." });
        }
      }
      if (refunds) {
        const prior = await db.query(
          "SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 AND voided_at IS NULL AND direction=$3",
          [
            auth.organizationId,
            dealId,
            direction === "agency_to_customer" ? "customer_to_agency" : "agency_to_operator"
          ]
        );
        if (amount > Number(prior.rows[0].amount)) {
          await db.query("ROLLBACK");
          return send(res, 422, { error: "Возврат превышает фактически полученную сумму по этому потоку." });
        }
        const already = await db.query(
          "SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 AND voided_at IS NULL AND direction=$3",
          [auth.organizationId, dealId, direction]
        );
        if (amount + Number(already.rows[0].amount) > Number(prior.rows[0].amount)) {
          await db.query("ROLLBACK");
          return send(res, 422, { error: "Сумма возвратов превышает фактически полученную сумму." });
        }
      }
      const id = makeId("crm_payment");
      await db.query(
        "INSERT INTO crm_payments(id,organization_id,deal_id,plan_id,direction,amount,paid_at,method,comment,reason,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          id,
          auth.organizationId,
          dealId,
          planId,
          direction,
          amount,
          paidAt.toISOString(),
          String(input.method || "")
            .trim()
            .slice(0, 80) || null,
          String(input.comment || "")
            .trim()
            .slice(0, 1000) || null,
          refunds ? String(input.reason).trim().slice(0, 1000) : null,
          auth.user.id
        ]
      );
      await recalculatePaymentPlans(db, auth.organizationId, dealId);
      const totals = await paymentTotals(db, auth.organizationId, dealId);
      const customerFlow = direction === "customer_to_agency" || direction === "agency_to_customer";
      const changedStage = customerFlow
        ? await recalculateCustomerStage(db, deal, auth, totals, "Пересчёт после добавления платежа/возврата")
        : null;
      await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
        dealId,
        auth.organizationId
      ]);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'payment_recorded',$5,'user',$6::jsonb)",
        [
          makeId("crm_event"),
          auth.organizationId,
          dealId,
          deal.client_id,
          auth.user.id,
          JSON.stringify({
            paymentId: id,
            direction,
            amount,
            paidAt: paidAt.toISOString(),
            planId,
            stageAfterRecalculation: changedStage
          })
        ]
      );
      await db.query("COMMIT");
      return send(res, 201, {
        id,
        direction,
        amount,
        paidAt: paidAt.toISOString(),
        planId,
        stage: changedStage || deal.stage,
        totals
      });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
  }

  async function voidPayment(req, res, paymentId) {
    const auth = await financeAccess(req, res, true);
    if (!auth) return true;
    const input = await body(req),
      reason = String(input.reason || "")
        .trim()
        .slice(0, 1000);
    if (!reason) return send(res, 400, { error: "Укажите причину отмены платежа." });
    if (auth.user.role !== "admin") return send(res, 403, { error: "Отменять платежи может только администратор." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const found = await db.query(
        "SELECT p.*,d.client_id,d.manager_id,d.stage,d.sale_amount,d.retention_amount,d.date_from,d.date_to,d.operator_settlement_closed,d.operator_settlement_closed_at,d.operator_settlement_closed_by,d.operator_final_amount FROM crm_payments p JOIN crm_deals d ON d.id=p.deal_id AND d.organization_id=p.organization_id WHERE p.id=$1 AND p.organization_id=$2 FOR UPDATE OF p,d",
        [paymentId, auth.organizationId]
      );
      if (!found.rowCount) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Платёж не найден" });
      }
      const p = found.rows[0];
      if (auth.user.role === "manager" && p.manager_id && p.manager_id !== auth.user.id) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Платёж не найден" });
      }
      if (p.voided_at) {
        await db.query("ROLLBACK");
        return send(res, 409, { error: "Платёж уже отменён." });
      }
      if (
        (p.direction === "agency_to_operator" || p.direction === "operator_to_agency") &&
        !(await managerFinancePermission(db, auth, "operator_payments"))
      ) {
        await db.query("ROLLBACK");
        return send(res, 403, { error: "Нет разрешения на операции с оплатами оператора." });
      }
      if (p.direction === "agency_to_customer" || p.direction === "operator_to_agency") {
        if (!(await managerFinancePermission(db, auth, "refunds"))) {
          await db.query("ROLLBACK");
          return send(res, 403, { error: "Нет разрешения на возвраты." });
        }
      }
      if (
        (p.direction === "agency_to_operator" || p.direction === "operator_to_agency") &&
        p.operator_settlement_closed
      ) {
        const reopenReason = String(input.settlementReopenReason || reason || "").trim();
        if (!reopenReason) {
          await db.query("ROLLBACK");
          return send(res, 422, { error: "Расчёт закрыт. Укажите причину его переоткрытия." });
        }
        await reopenOperatorSettlement(db, p, auth, reopenReason, "operator_payment_voided");
      }
      if (p.direction === "customer_to_agency" || p.direction === "agency_to_operator") {
        const refundDirection = p.direction === "customer_to_agency" ? "agency_to_customer" : "operator_to_agency";
        const [remainingSource, activeRefunds] = await Promise.all([
          db.query(
            "SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 AND direction=$3 AND voided_at IS NULL AND id<>$4",
            [auth.organizationId, p.deal_id, p.direction, paymentId]
          ),
          db.query(
            "SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM crm_payments WHERE organization_id=$1 AND deal_id=$2 AND direction=$3 AND voided_at IS NULL",
            [auth.organizationId, p.deal_id, refundDirection]
          )
        ]);
        if (Number(activeRefunds.rows[0].amount) > Number(remainingSource.rows[0].amount)) {
          await db.query("ROLLBACK");
          return send(res, 422, {
            error: "Нельзя отменить платёж: действующие возвраты превысят оставшуюся фактически полученную сумму."
          });
        }
      }
      await db.query("UPDATE crm_payments SET voided_at=NOW(),void_reason=$1,updated_at=NOW() WHERE id=$2", [
        reason,
        paymentId
      ]);
      await recalculatePaymentPlans(db, auth.organizationId, p.deal_id);
      const totals = await paymentTotals(db, auth.organizationId, p.deal_id);
      const customerFlow = p.direction === "customer_to_agency" || p.direction === "agency_to_customer";
      const changedStage = customerFlow
        ? await recalculateCustomerStage(
            db,
            { ...p, id: p.deal_id },
            auth,
            totals,
            "Пересчёт после отмены платежа: " + reason
          )
        : null;
      await db.query("UPDATE crm_deals SET version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2", [
        p.deal_id,
        auth.organizationId
      ]);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'payment_voided',$5,'user',$6::jsonb)",
        [
          makeId("crm_event"),
          auth.organizationId,
          p.deal_id,
          p.client_id,
          auth.user.id,
          JSON.stringify({
            paymentId,
            reason,
            direction: p.direction,
            amount: Number(p.amount),
            stageAfterRecalculation: changedStage
          })
        ]
      );
      await db.query("COMMIT");
      return send(res, 200, { id: paymentId, voided: true, stage: changedStage || p.stage, totals });
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
  }

  return async function handleCrmRequest(req, res, u) {
    try {
      const extendedHandled = await handleExtended(req, res, u);
      if (extendedHandled !== false) return extendedHandled;
      if (req.method === "GET" && u.pathname === "/api/crm/clients") return await listClients(req, res, u);
      if (req.method === "GET" && u.pathname === "/api/crm/clients/duplicates")
        return await clientDuplicates(req, res, u);
      if (req.method === "POST" && u.pathname === "/api/crm/clients") return await createClient(req, res);
      const overviewMatch = u.pathname.match(/^\/api\/crm\/clients\/([^/]+)\/overview$/);
      if (overviewMatch && req.method === "GET")
        return await clientOverview(req, res, decodeURIComponent(overviewMatch[1]));
      const profileMatch = u.pathname.match(/^\/api\/crm\/clients\/([^/]+)\/profile$/);
      if (profileMatch && ["GET", "PUT"].includes(req.method)) {
        return await clientProfile(req, res, decodeURIComponent(profileMatch[1]), req.method);
      }
      if (req.method === "GET" && u.pathname === "/api/crm/deals/search") return await searchDeals(req, res, u);
      if (req.method === "GET" && u.pathname === "/api/crm/deals") return await listDeals(req, res, u);
      if (req.method === "POST" && u.pathname === "/api/crm/deals") return await createDeal(req, res);
      const settlementMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/operator-settlement\/(close|reopen)$/);
      if (req.method === "POST" && settlementMatch) {
        const id = decodeURIComponent(settlementMatch[1]);
        return settlementMatch[2] === "close"
          ? await closeOperatorSettlement(req, res, id)
          : await reopenOperatorSettlementRoute(req, res, id);
      }
      const historyMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/history$/);
      if (historyMatch && req.method === "GET")
        return await getDealHistory(req, res, u, decodeURIComponent(historyMatch[1]));
      const financeMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/finance$/);
      if (req.method === "GET" && financeMatch) return await getFinance(req, res, decodeURIComponent(financeMatch[1]));
      const plansMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/payment-plans$/);
      if (req.method === "POST" && plansMatch)
        return await createPaymentPlan(req, res, decodeURIComponent(plansMatch[1]));
      const planMatch = u.pathname.match(/^\/api\/crm\/payment-plans\/([^/]+)$/);
      if (req.method === "PATCH" && planMatch)
        return await updatePaymentPlan(req, res, decodeURIComponent(planMatch[1]));
      const paymentsMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/payments$/);
      if (req.method === "POST" && paymentsMatch)
        return await createPayment(req, res, decodeURIComponent(paymentsMatch[1]));
      const voidMatch = u.pathname.match(/^\/api\/crm\/payments\/([^/]+)\/void$/);
      if (req.method === "POST" && voidMatch) return await voidPayment(req, res, decodeURIComponent(voidMatch[1]));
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
      return send(res, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Внутренняя ошибка CRM",
        code: error.code || "CRM_ERROR"
      });
    }
  };
}

module.exports = { createCrmHandler, STAGES, normalizeSearch };
