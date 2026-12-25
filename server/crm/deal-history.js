"use strict";

// Deal history is a business-facing projection, not a browser-accessible
// audit-log dump. The same allowlist drives rendering, search and counts.
const CATEGORIES = {
  tasks: { label: "Задачи и контакты", types: ["task_created", "task_updated", "first_response_recorded"] },
  collections: {
    label: "Подборки",
    types: [
      "collection_sent",
      "collection_saved",
      "collection_offers_added",
      "share_first_opened",
      "contact_clicked",
      "deal_collection_linked",
      "deal_collection_unlinked",
      "request_received",
      "request_repeated"
    ]
  },
  payments: {
    label: "Оплаты",
    types: [
      "payment_recorded",
      "payment_voided",
      "payment_plan_created",
      "payment_plan_updated",
      "payment_plan_cancelled",
      "operator_settlement_closed",
      "operator_settlement_reopened"
    ]
  },
  changes: {
    label: "Изменения",
    types: [
      "deal_created",
      "deal_updated",
      "deal_stage_changed",
      "deal_manager_changed",
      "deal_tour_snapshot_saved",
      "clients_merged",
      "inbox_resolved"
    ]
  },
  documents: { label: "Документы", types: ["contract_generated", "invoice_generated"] }
};
const STAGES = {
  new_lead: "Новая заявка",
  collection_sent: "Подборка отправлена",
  discussion: "Обсуждение",
  booking: "Бронь",
  payment: "Оплата",
  awaiting_departure: "Ожидает вылета",
  completed: "Завершена",
  refused: "Отказ"
};
const FIELDS = {
  destination: "Направление",
  dateFrom: "Дата начала/вылета",
  dateTo: "Дата возвращения",
  adults: "Взрослые",
  children: "Дети",
  childrenAges: "Возраст детей",
  budget: "Бюджет",
  saleAmount: "Стоимость продажи",
  retentionAmount: "Удержание",
  operator: "Туроператор",
  bookingNumber: "Номер брони",
  source: "Источник"
};
const TASK_TYPES = {
  call: "Звонок",
  reminder: "Напоминание",
  payment: "Оплата",
  debt: "Задолженность",
  birthday: "День рождения",
  feedback: "Отзыв",
  other: "Другое"
};
const OUTCOMES = { answered: "Ответил клиенту", unreachable: "Не удалось связаться" };
const DIRECTIONS = {
  customer_to_agency: "Оплата от туриста",
  agency_to_operator: "Оплата оператору",
  agency_to_customer: "Возврат туристу",
  operator_to_agency: "Возврат от оператора"
};
const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const mapSql = (expr, mapping, fallback = "NULL") =>
  "CASE " +
  expr +
  " " +
  Object.entries(mapping)
    .map(([k, v]) => "WHEN " + quote(k) + " THEN " + quote(v))
    .join(" ") +
  " ELSE " +
  fallback +
  " END";
const listSql = (xs) => xs.map(quote).join(",");
// All paths below are constant code-owned paths. Do not accept client paths or
// cast arbitrary JSON objects to text. Truncate only the displayed field, not
// the whole event; other keys are never sent or searched.
const pathSql = (path) => quote("{" + path.split(".").join(",") + "}");
const scalar = (path, types = ["string", "number"]) =>
  `CASE WHEN jsonb_typeof(payload#>${pathSql(path)}) IN (${listSql(types)}) THEN NULLIF(LEFT(BTRIM(payload#>>${pathSql(path)}),2000),'') END`;
const string = (path) => scalar(path, ["string"]);
const number = (path) => `CASE WHEN (${scalar(path)}) ~ '^[0-9]{1,16}$' THEN ${scalar(path)} END`;
const date = (
  path
) => `CASE WHEN (${string(path)}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,6})?(Z|[+-][0-9]{2}(:?[0-9]{2})?))?$'
  THEN ${string(path)} END`;
const detail = (label, value, format = "text") =>
  `CASE WHEN (${value}) IS NOT NULL THEN jsonb_build_object('label',${quote(label)},'value',${value},'format',${quote(format)}) END`;
const compare = (label, before, after, format = "text") =>
  `CASE WHEN (${before}) IS NOT NULL OR (${after}) IS NOT NULL THEN jsonb_build_object('label',${quote(label)},'before',${before},'after',${after},'format',${quote(format)}) END`;
const money = (path) => detail("Сумма", number(path), "amount");
const due = (on, at) => `COALESCE(${date(on)},${date(at)})`;
const named = (label, expr) => detail(label, expr);
const optionalTitle = (base, expr) =>
  `concat(${quote(base)},CASE WHEN (${expr}) IS NOT NULL THEN ' «'||(${expr})||'»' ELSE '' END)`;
const stage = (path) => mapSql(string(path), STAGES);
const direction = mapSql(string("direction"), DIRECTIONS, quote("Платёж"));
const changedFields = `(SELECT string_agg(label,', ' ORDER BY ord) FROM
  (SELECT DISTINCT ON (label) label,ord FROM
    (SELECT ${mapSql("field", FIELDS)} AS label,ord
     FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(payload->'changedFields')='array'
       THEN payload->'changedFields' ELSE '[]'::jsonb END) WITH ORDINALITY AS f(field,ord)) labels
   WHERE label IS NOT NULL ORDER BY label,ord) unique_labels)`;
const specs = {
  task_created: {
    title: quote("Создана задача"),
    details: [named("Тип", mapSql(string("type"), TASK_TYPES)), detail("Срок", due("dueOn", "dueAt"), "date")]
  },
  task_updated: {
    title: `CASE WHEN payload->>'deadlineChanged'='true' THEN ${optionalTitle("Срок задачи перенесён", string("text"))}
    WHEN payload->>'completed'='true' THEN ${optionalTitle("Задача выполнена", string("text"))} ELSE 'Задача обновлена' END`,
    details: [
      named("Результат контакта", string("result")),
      named("Итог", mapSql(string("contactOutcome"), OUTCOMES)),
      compare("Срок задачи", due("previousDueOn", "previousDueAt"), due("dueOn", "dueAt"), "date")
    ]
  },
  first_response_recorded: {
    title: quote("Зафиксирован первый ответ клиенту"),
    details: [
      named("Способ отметки", mapSql(string("via"), { task: "При завершении задачи", deal: "В карточке сделки" }))
    ]
  },
  collection_sent: { title: optionalTitle("Подборка отправлена", string("title")), details: [] },
  collection_saved: { title: optionalTitle("Подборка сохранена", string("title")), details: [] },
  collection_offers_added: {
    title: optionalTitle("В подборку добавлены варианты", string("title")),
    details: [detail("Добавлено", number("added")), detail("Всего вариантов", number("total"))]
  },
  share_first_opened: { title: quote("Клиент открыл подборку"), details: [] },
  contact_clicked: { title: quote("Клиент нажал на контакт в подборке"), details: [] },
  deal_collection_linked: { title: optionalTitle("Подборка привязана к сделке", string("title")), details: [] },
  deal_collection_unlinked: { title: quote("Подборка отвязана от сделки"), details: [] },
  request_received: {
    title: quote("Клиент нажал «Забронировать»"),
    details: [named("Выбранный вариант", string("offer"))]
  },
  request_repeated: {
    title: quote("Повторная заявка клиента"),
    details: [named("Выбранный вариант", string("offer"))]
  },
  payment_recorded: {
    title: direction,
    finance: true,
    details: [money("amount"), detail("Дата платежа", date("paidAt"), "date")]
  },
  payment_voided: {
    title: quote("Платёж аннулирован"),
    finance: true,
    details: [named("Вид платежа", direction), money("amount"), named("Причина", string("reason"))]
  },
  payment_plan_created: {
    title: quote("План оплаты создан"),
    finance: true,
    details: [named("Направление платежа", direction), money("amount"), detail("Срок", date("dueAt"), "date")]
  },
  payment_plan_updated: {
    title: quote("План оплаты изменён"),
    finance: true,
    details: [
      compare("Сумма", number("previous.amount"), number("next.amount"), "amount"),
      compare("Срок", date("previous.dueAt"), date("next.dueAt"), "date")
    ]
  },
  payment_plan_cancelled: {
    title: quote("План оплаты отменён"),
    finance: true,
    details: [
      detail("Прежняя сумма", number("previous.amount"), "amount"),
      detail("Прежний срок", date("previous.dueAt"), "date"),
      named("Причина", string("reason"))
    ]
  },
  operator_settlement_closed: {
    title: quote("Расчёт с оператором закрыт"),
    finance: true,
    details: [detail("Итоговая сумма", number("finalAmount"), "amount")]
  },
  operator_settlement_reopened: {
    title: quote("Расчёт с оператором переоткрыт"),
    finance: true,
    details: [named("Причина", string("reason"))]
  },
  deal_created: { title: quote("Сделка создана"), details: [] },
  deal_updated: { title: quote("Изменены параметры сделки"), details: [named("Изменённые поля", changedFields)] },
  deal_stage_changed: {
    title: `concat('Этап сделки: ',COALESCE(${stage("newStage")},${stage("stage")},'Изменён'))`,
    details: [
      compare("Этап", stage("previousStage"), `COALESCE(${stage("newStage")},${stage("stage")})`),
      named("Причина", string("reason"))
    ]
  },
  deal_manager_changed: {
    title: quote("Ответственный изменён"),
    details: [compare("Ответственный", "previous_manager_name", "new_manager_name")]
  },
  deal_tour_snapshot_saved: { title: quote("Тур сохранён в сделке"), details: [] },
  clients_merged: { title: quote("Карточки клиента объединены"), details: [] },
  inbox_resolved: { title: quote("Входящая заявка обработана"), details: [] },
  contract_generated: {
    title: quote("Сформирован договор"),
    details: [named("Номер", string("number")), named("Формат", mapSql(string("format"), { pdf: "PDF", docx: "Word" }))]
  },
  invoice_generated: {
    title: quote("Выставлен счёт"),
    details: [named("Номер", string("number")), `CASE WHEN can_read_finance THEN ${money("amount")} END`]
  }
};
const categorySql =
  "CASE " +
  Object.entries(CATEGORIES)
    .map(([key, v]) => "WHEN type IN (" + listSql(v.types) + ") THEN " + quote(key))
    .join(" ") +
  " ELSE 'changes' END";
const categoryLabelSql = mapSql(
  "category",
  Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, v.label]))
);
const titleSql =
  "CASE type " +
  Object.entries(specs)
    .map(([key, s]) => "WHEN " + quote(key) + " THEN " + s.title)
    .join(" ") +
  " ELSE 'Другое событие' END";
const detailsSql =
  "CASE type " +
  Object.entries(specs)
    .map(
      ([key, s]) =>
        "WHEN " +
        quote(key) +
        " THEN " +
        (s.finance ? "CASE WHEN can_read_finance THEN " : "") +
        "jsonb_build_array(" +
        s.details.join(",") +
        ")" +
        (s.finance ? " ELSE '[]'::jsonb END" : "")
    )
    .join(" ") +
  " ELSE '[]'::jsonb END";

function historyFilters(params) {
  const category = params.get("category") || "all",
    q = String(params.get("q") || "").trim();
  const afterAt = params.get("afterAt") || null,
    afterId = params.get("afterId") || null;
  const stamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
  if (
    (category !== "all" && !Object.hasOwn(CATEGORIES, category)) ||
    q.length > 200 ||
    !!afterAt !== !!afterId ||
    (afterAt && (!stamp.test(afterAt) || !Number.isFinite(Date.parse(afterAt)) || afterId.length > 200))
  )
    return null;
  return { category, q, afterAt, afterId };
}

async function dealHistory(
  db,
  { organizationId, dealId, managerId = null, category = "all", q = "", afterAt = null, afterId = null, limit = 20 }
) {
  const result = await db.query(
    `WITH accessible AS MATERIALIZED (
      SELECT d.id, ($3::text IS NULL OR d.manager_id IS NULL OR d.manager_id=$3) AS can_read_finance
      FROM crm_deals d WHERE d.organization_id=$1 AND d.id=$2
        AND ($3::text IS NULL OR d.manager_id IS NULL OR d.manager_id=$3 OR EXISTS (
          SELECT 1 FROM crm_settings s WHERE s.organization_id=d.organization_id AND s.managers_can_view_all_deals))
    ), source AS (
      SELECT e.id,e.type,e.created_at,e.created_at::text AS cursor_at,e.payload,a.can_read_finance,
        CASE WHEN e.actor_id IS NOT NULL THEN COALESCE(NULLIF(u.payload->>'name',''),NULLIF(u.payload->>'username',''),'Пользователь')
             WHEN e.type IN ('share_first_opened','contact_clicked','request_received','request_repeated') THEN 'Клиент'
             ELSE 'Система' END AS actor,
        CASE WHEN e.payload ? 'previousManagerId' AND e.payload->>'previousManagerId' IS NULL THEN 'Не назначен'
          ELSE COALESCE(NULLIF(previous_user.payload->>'name',''),NULLIF(previous_user.payload->>'username','')) END AS previous_manager_name,
        CASE WHEN e.payload ? 'newManagerId' AND e.payload->>'newManagerId' IS NULL THEN 'Не назначен'
          ELSE COALESCE(NULLIF(next_user.payload->>'name',''),NULLIF(next_user.payload->>'username','')) END AS new_manager_name
      FROM accessible a JOIN crm_events e ON e.deal_id=a.id AND e.organization_id=$1
      LEFT JOIN users u ON u.id=e.actor_id AND u.organization_id=$1
      LEFT JOIN users previous_user ON e.type='deal_manager_changed' AND previous_user.id=e.payload->>'previousManagerId' AND previous_user.organization_id=$1
      LEFT JOIN users next_user ON e.type='deal_manager_changed' AND next_user.id=e.payload->>'newManagerId' AND next_user.organization_id=$1
      WHERE e.type<>'task_updated' OR e.payload->>'completed'='true' OR e.payload->>'deadlineChanged'='true'
    ), classified AS (
      SELECT id,type,created_at,cursor_at,actor,${categorySql} AS category,${titleSql} AS title,${detailsSql} AS raw_details
      FROM source
    ), projected AS MATERIALIZED (
      SELECT id,type,created_at,cursor_at,actor,category,title,
        COALESCE((SELECT jsonb_agg(item) FROM jsonb_array_elements(raw_details) AS item WHERE item<>'null'::jsonb),'[]'::jsonb) AS details
      FROM classified
    ), matched AS MATERIALIZED (
      SELECT * FROM projected
      WHERE ($4='all' OR category=$4)
      AND ($5='' OR strpos(replace(lower(concat_ws(' ',title,actor,${categoryLabelSql},
        (SELECT string_agg(concat_ws(' ',item->>'label',item->>'value',item->>'before',item->>'after'),' ')
         FROM jsonb_array_elements(details) AS item))),'ё','е'),replace(lower($5),'ё','е'))>0)
    ), page AS (
      SELECT * FROM matched WHERE ($6::timestamptz IS NULL OR (created_at,id)<($6::timestamptz,$7::text))
        ORDER BY created_at DESC,id DESC LIMIT $8
    )
    SELECT EXISTS(SELECT 1 FROM accessible) AS allowed, (SELECT COUNT(*)::int FROM projected) AS total,
      COALESCE((SELECT jsonb_object_agg(category,n) FROM (SELECT category,COUNT(*)::int AS n FROM projected GROUP BY category) counts),'{}'::jsonb) AS counts,
      (SELECT COUNT(*)::int FROM matched) AS filtered_total,
      COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at DESC,id DESC) FROM page),'[]'::jsonb) AS items`,
    [organizationId, dealId, managerId, category, q, afterAt, afterId, limit + 1]
  );
  const row = result.rows[0];
  if (!row?.allowed) return null;
  const items = row.items.slice(0, limit),
    last = items.at(-1);
  return {
    total: row.total,
    counts: Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, Number(row.counts[k] || 0)])),
    filteredTotal: row.filtered_total,
    items,
    next: row.items.length > limit && last ? { at: last.cursor_at, id: last.id } : null
  };
}
module.exports = { CATEGORIES, historyFilters, dealHistory };
