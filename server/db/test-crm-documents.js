"use strict";

// Договор из сделки: суммы прописью, сборка данных, шаблон по умолчанию, проверка своих шаблонов
// и главное правило — паспортные данные попадают в файл, но не сохраняются в базе.

const assert = require("node:assert/strict");
const fs = require("fs");
const { Pool } = require("pg");
const PizZip = require("pizzip");
const {
  buildContractData,
  renderDocx,
  templateTags,
  validateTemplate,
  rublesInWords,
  money,
  KNOWN_TAGS,
  DEFAULT_TEMPLATE_PATH,
  DEFAULT_TEMPLATES
} = require("../crm/documents");
const { createCrmExtendedHandler } = require("../crm/extended-routes");

function docText(buffer) {
  return new PizZip(buffer)
    .file("word/document.xml")
    .asText()
    .replace(/<[^>]+>/g, "");
}

function unitTests() {
  assert.equal(rublesInWords(24500000), "двести сорок пять тысяч рублей 00 копеек");
  assert.equal(rublesInWords(2100150), "двадцать одна тысяча один рубль 50 копеек");
  assert.equal(rublesInWords(300000000), "три миллиона рублей 00 копеек");
  assert.equal(rublesInWords(200), "два рубля 00 копеек");
  assert.equal(money(24500000), "245 000 руб.");

  const template = fs.readFileSync(DEFAULT_TEMPLATE_PATH);
  const unknown = templateTags(template).filter((t) => !KNOWN_TAGS.has(t));
  assert.deepEqual(unknown, [], "The default template must only use known variables");
  const invoiceTemplate = fs.readFileSync(DEFAULT_TEMPLATES.invoice);
  assert.deepEqual(
    templateTags(invoiceTemplate).filter((t) => !KNOWN_TAGS.has(t)),
    [],
    "The default invoice template must only use known variables"
  );

  const data = buildContractData({
    deal: {
      destination: "Турция, Анталья",
      date_from: "2027-01-10",
      date_to: null,
      adults: 2,
      children: 1,
      sale_amount: 24500000,
      booking_number: "B-77"
    },
    client: { name: "Петров Пётр", phone: "+79990000000" },
    tour: { hotel: "Rixos", stars: 5, nights: 7, meal: "AI", departureCity: "Москва", flights: "SU 123" },
    plans: [{ comment: "Предоплата 30%", amount: 7350000, due_at: "2026-12-20T00:00:00Z" }],
    requisites: { fullName: "ООО «Агентство»", inn: "9100000000" },
    operator: { name: "Anex", fullName: "ООО «Анекс Туризм»" },
    managerName: "Анна",
    number: "2026-0007",
    date: "2026-12-18",
    input: {
      customer: { birthDate: "1985-02-01", document: "39 00 123456" },
      tourists: [{ name: "PETROV PETR", gender: "М", birthDate: "1985-02-01", document: "75 1234567" }, {}]
    }
  });
  assert.equal(data.тур.дата_окончания, "17.01.2027", "The end date is derived from nights when the deal has none");
  assert.equal(data.туристы.length, 1, "Empty tourist rows are dropped");
  assert.equal(data.оплата.график[0].сумма, "73 500 руб.");

  const out = docText(renderDocx(template, data));
  for (const expected of ["2026-0007", "PETROV PETR", "75 1234567", "Rixos", "SU 123", "Предоплата 30%", "B-77"])
    assert.ok(out.includes(expected), "The filled contract must contain " + expected);
  assert.ok(!out.includes("{{"), "No template tags may remain in the filled contract");
  assert.ok(out.includes("Экскурсионная программа") && out.includes("Не входит в Туристский продукт"));

  assert.throws(() => validateTemplate(Buffer.from("not a docx")), /Word/);
}

async function integrationTests() {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable migrated test database");
  const pool = new Pool({ connectionString, max: 3 });
  const suffix = String(process.pid) + "-" + Date.now();
  const organizationId = "ci-crm-docs-org-" + suffix;
  const adminId = "ci-crm-docs-admin-" + suffix;
  const clientId = "ci-crm-docs-client-" + suffix;
  const dealId = "ci-crm-docs-deal-" + suffix;
  const passport = "PASSPORT-" + suffix;
  try {
    await pool.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$2,'{}'::jsonb)", [
      organizationId,
      adminId
    ]);
    await pool.query("INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,'admin',$3::jsonb)", [
      adminId,
      organizationId,
      JSON.stringify({ name: "Docs admin" })
    ]);
    await pool.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      clientId,
      organizationId,
      JSON.stringify({ name: "Иванов Иван", phone: "+79990001122" })
    ]);
    await pool.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,date_from,adults,sale_amount,operator) VALUES($1,$2,$3,$4,'booking','Египет','2027-02-01',2,15000000,'Anex')",
      [dealId, organizationId, clientId, adminId]
    );
    await pool.query("INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot) VALUES($1,$2,$3,$4::jsonb)", [
      "ci-crm-docs-tour-" + suffix,
      organizationId,
      dealId,
      JSON.stringify({ hotel: "Steigenberger", nights: 7 })
    ]);

    let requestBody = {};
    const state = { users: { [adminId]: { name: "Docs admin" } }, organizations: {} };
    const handler = createCrmExtendedHandler({
      pool,
      read: () => state,
      write: async () => {},
      requireCrmUser: () => ({ organizationId, user: { id: adminId, role: "admin" }, access: { mode: "full" } }),
      send: (response, statusCode, payload) => {
        response.statusCode = statusCode;
        response.payload = payload;
        return true;
      },
      body: async () => requestBody
    });
    const call = async (method, path, input = {}) => {
      requestBody = input;
      const chunks = [];
      const response = {
        writeHead(status, headers) {
          this.statusCode = status;
          this.headers = headers;
        },
        end(buffer) {
          if (buffer) chunks.push(buffer);
        }
      };
      const handled = await handler({ method }, response, new URL("http://localhost" + path));
      assert.equal(handled, true, path + " must be handled");
      response.buffer = chunks.length ? Buffer.concat(chunks) : null;
      return response;
    };

    let r = await call("PUT", "/api/crm/documents/settings", {
      requisites: {
        fullName: "ООО «Тест»",
        inn: "9100000000",
        address: "Симферополь",
        signerName: "Иванова И. И.",
        junk: "x"
      }
    });
    assert.equal(r.statusCode, 200);
    assert.equal(r.payload.requisites.junk, undefined, "Only known requisite fields are stored");

    // Реестр туроператоров: общий справочник сервиса из выписок ЕФРТ
    r = await call("GET", "/api/crm/documents/settings");
    assert.ok(r.payload.registry.length >= 6, "The registry is seeded by the migration");
    const anexEntry = r.payload.registry.find((e) => e.registryNumber === "РТО 018486");
    assert.equal(anexEntry.inn, "7743184470");
    r = await call("GET", "/api/crm/deals/" + dealId + "/contract");
    assert.equal(
      r.payload.registrySuggestion?.registryNumber,
      "РТО 018486",
      "A deal operator that is missing from the directory is suggested from the registry"
    );
    r = await call("POST", "/api/crm/documents/operators", { registryNumber: "РТО 016576" });
    assert.equal(r.statusCode, 200);
    assert.equal(r.payload.name, "Pegas Touristik");
    assert.equal(r.payload.inn, "7714126996");
    assert.equal(r.payload.shortName, "ООО «ПЕГАС ТУРИСТИК»");
    const pegasId = r.payload.id;
    await pool.query("UPDATE crm_deals SET operator='Пегас' WHERE id=$1", [dealId]);
    r = await call("GET", "/api/crm/deals/" + dealId + "/contract");
    assert.equal(r.payload.operatorId, pegasId, "«Пегас» in the deal finds Pegas Touristik through the registry");
    await pool.query("UPDATE crm_deals SET operator='Anex' WHERE id=$1", [dealId]);
    r = await call("POST", "/api/crm/documents/operators", { registryNumber: "РТО 000000" });
    assert.equal(r.statusCode, 404);

    r = await call("POST", "/api/crm/documents/operators", {
      name: "Anex",
      fullName: "ООО «Анекс Туризм»",
      registryNumber: "РТО 018486",
      address: "Москва",
      financialGuarantee: "Страхование, 200 000 000 руб."
    });
    assert.equal(r.statusCode, 200);
    r = await call("POST", "/api/crm/documents/operators", { name: "anex" });
    assert.equal(r.statusCode, 409, "Operator names are unique per organization regardless of case");

    r = await call("GET", "/api/crm/deals/" + dealId + "/contract");
    assert.equal(r.statusCode, 200);
    assert.ok(r.payload.operatorId, "The deal operator is matched to the directory by name");
    assert.deepEqual(r.payload.missing, [], "Nothing is missing once requisites, operator and tour are filled");
    assert.equal(r.payload.registrySuggestion, null, "No registry suggestion once the operator is in the directory");
    assert.match(r.payload.number, /^\d{4}-0001$/);

    r = await call("POST", "/api/crm/deals/" + dealId + "/contract", {
      format: "docx",
      number: r.payload.number,
      customer: { birthDate: "1980-01-01", document: passport, address: "Адрес " + suffix },
      tourists: [{ name: "IVANOV IVAN", gender: "М", birthDate: "1980-01-01", document: passport + "-T" }]
    });
    assert.equal(r.statusCode, 200);
    assert.match(r.headers["Content-Disposition"], /attachment/);
    const text = docText(r.buffer);
    assert.ok(text.includes(passport) && text.includes(passport + "-T"), "Passport data goes into the file");
    assert.ok(text.includes("Steigenberger") && text.includes("ООО «Анекс Туризм»"));

    const leaked = await pool.query(
      `SELECT 'events' AS t FROM crm_events WHERE organization_id=$1 AND payload::text LIKE $2
       UNION ALL SELECT 'deals' FROM crm_deals WHERE organization_id=$1 AND row_to_json(crm_deals)::text LIKE $2
       UNION ALL SELECT 'settings' FROM crm_settings WHERE organization_id=$1 AND row_to_json(crm_settings)::text LIKE $2
       UNION ALL SELECT 'drafts' FROM crm_drafts WHERE organization_id=$1 AND row_to_json(crm_drafts)::text LIKE $2`,
      [organizationId, "%" + passport + "%"]
    );
    assert.equal(leaked.rowCount, 0, "Passport data must not be stored anywhere: " + leaked.rows.map((x) => x.t));

    const deal = await pool.query("SELECT contract_number FROM crm_deals WHERE id=$1", [dealId]);
    assert.match(deal.rows[0].contract_number, /^\d{4}-0001$/, "The contract number is saved in the deal");
    const event = await pool.query("SELECT payload FROM crm_events WHERE deal_id=$1 AND type='contract_generated'", [
      dealId
    ]);
    assert.equal(event.rowCount, 1);

    r = await call("POST", "/api/crm/deals/" + dealId + "/contract", { format: "docx" });
    assert.equal(r.statusCode, 200);
    const again = await pool.query("SELECT contract_number FROM crm_deals WHERE id=$1", [dealId]);
    assert.equal(again.rows[0].contract_number, deal.rows[0].contract_number, "Regenerating keeps the number");
    const contractCounter = await pool.query("SELECT contract_counter FROM crm_settings WHERE organization_id=$1", [
      organizationId
    ]);
    assert.equal(
      contractCounter.rows[0].contract_counter,
      1,
      "Keeping the suggested contract number moves the counter"
    );

    const custom = new PizZip(fs.readFileSync(DEFAULT_TEMPLATE_PATH));
    custom.file(
      "word/document.xml",
      custom
        .file("word/document.xml")
        .asText()
        .replace("о реализации туристского продукта", "о реализации {{тур.неизвестно}}")
    );
    r = await call("PUT", "/api/crm/documents/template", {
      fileName: "Наш договор.docx",
      contentBase64: custom.generate({ type: "nodebuffer" }).toString("base64")
    });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.payload.unknownTags, ["тур.неизвестно"], "Unknown tags are reported on upload");
    r = await call("PUT", "/api/crm/documents/template", {
      fileName: "broken.docx",
      contentBase64: Buffer.from("plain text").toString("base64")
    });
    assert.equal(r.statusCode, 422, "A file that is not a Word document is rejected");
    r = await call("DELETE", "/api/crm/documents/template");
    assert.equal(r.statusCode, 200);
    assert.equal(r.payload.template.custom, false);

    // Счёт из сделки
    r = await call("GET", "/api/crm/deals/" + dealId + "/invoice");
    assert.equal(r.statusCode, 200);
    assert.match(r.payload.number, /^\d{4}-0001$/, "Invoices have their own counter");
    assert.ok(r.payload.options.some((o) => o.id === "balance" && o.amount === 15000000));
    const preparedInvoiceNumber = r.payload.number;
    r = await call("POST", "/api/crm/deals/" + dealId + "/invoice", {
      format: "docx",
      number: preparedInvoiceNumber,
      dueDate: "2027-01-10",
      items: [
        { name: "Туристский продукт: Египет", amount: 10000000 },
        { name: "Страховка", amount: 50050 }
      ]
    });
    assert.equal(r.statusCode, 200);
    assert.match(r.headers["Content-Disposition"], /attachment/);
    const invoiceText = docText(r.buffer);
    for (const expected of ["Туристский продукт: Египет", "Страховка", "100 500,50 руб.", "10.01.2027", "-0001"])
      assert.ok(invoiceText.includes(expected), "The invoice must contain " + expected);
    assert.ok(!invoiceText.includes("{{"), "No template tags may remain in the invoice");
    const invoiceEvent = await pool.query(
      "SELECT payload FROM crm_events WHERE deal_id=$1 AND type='invoice_generated'",
      [dealId]
    );
    assert.equal(invoiceEvent.rowCount, 1);
    assert.equal(invoiceEvent.rows[0].payload.amount, 10050050);
    r = await call("POST", "/api/crm/deals/" + dealId + "/invoice", { items: [{ name: "Без суммы", amount: 0 }] });
    assert.equal(r.statusCode, 400, "Invoice rows need a positive amount");
    r = await call("GET", "/api/crm/deals/" + dealId + "/invoice");
    assert.match(r.payload.number, /^\d{4}-0002$/, "Keeping the suggested number moves the counter on");
    r = await call("POST", "/api/crm/deals/" + dealId + "/invoice", {
      number: "С-15",
      items: [{ name: "Своя нумерация", amount: 100 }]
    });
    assert.equal(r.statusCode, 200);
    r = await call("GET", "/api/crm/deals/" + dealId + "/invoice");
    assert.match(r.payload.number, /^\d{4}-0002$/, "A custom number leaves the counter alone");

    r = await call("PUT", "/api/crm/documents/template?kind=invoice", {
      fileName: "Наш счёт.docx",
      contentBase64: fs.readFileSync(DEFAULT_TEMPLATES.invoice).toString("base64")
    });
    assert.equal(r.statusCode, 200);
    r = await call("GET", "/api/crm/documents/settings");
    assert.equal(r.payload.templates.invoice.custom, true, "The invoice template is stored separately");
    assert.equal(r.payload.templates.contract.custom, false);
    r = await call("DELETE", "/api/crm/documents/template?kind=invoice");
    assert.equal(r.statusCode, 200);
  } finally {
    await pool.query("DELETE FROM crm_events WHERE organization_id=$1", [organizationId]).catch(() => {});
    await pool.query("DELETE FROM organizations WHERE id=$1", [organizationId]).catch(() => {});
    await pool.end();
  }
}

(async () => {
  unitTests();
  await integrationTests();
  console.log(
    "CRM documents tests passed: amounts in words, default template variables, contract filling, passport data not stored, contract number, custom template checks, invoices, tour operator registry."
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
