"use strict";

const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { readClientFile, classifyClients, exportClients } = require("../client-transfer");
const { startTestServer, session, expectStatus } = require("./server-harness");

function file(format, data) {
  return { format, content: Buffer.from(data).toString("base64") };
}

async function main() {
  const csv = file(
    "csv",
    '\uFEFFИмя;Телефон;Email;Дата рождения\r\n"Иванова; Анна";"+7 900 000 00 01";ANNA@example.com;29.02.1992\r\nДубль;89000000001;;\r\nОшибка;;bad;\r\nНовый;;new@example.com;'
  );
  const rows = await readClientFile(csv);
  assert.equal(rows[0].name, "Иванова; Анна");
  assert.equal(rows[0].email, "anna@example.com");
  assert.equal(rows[0].birthday, "1992-02-29");
  assert.equal(rows[3].birthday, null);
  const plan = classifyClients(rows, []);
  assert.equal(plan.add.length, 2);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.invalid.length, 1);
  const clients = [{ name: "=1+1", phone: "+79001234567", email: "one@example.com", birthday: "1985-06-15" }];
  const badDates = await readClientFile(
    file("csv", "Имя;Дата рождения\nA;29.02.2023\nB;31.04.2000\nC;2999-01-01\nD;2000-02-29")
  );
  assert.equal(badDates.filter((row) => row.error).length, 3);
  assert.equal(badDates[3].birthday, "2000-02-29");
  const oldFormat = await readClientFile(file("csv", "Имя;Email\nИван;ivan@example.com"));
  assert.equal(oldFormat[0].birthday, null);
  const dateWorkbook = new ExcelJS.Workbook();
  const dateSheet = dateWorkbook.addWorksheet("Clients");
  dateSheet.addRow(["Имя", "Дата рождения"]);
  dateSheet.addRow(["Анна", new Date("1992-02-29T00:00:00Z")]);
  dateSheet.getCell("B2").numFmt = "dd.mm.yyyy";
  const dateRows = await readClientFile(file("xlsx", await dateWorkbook.xlsx.writeBuffer()));
  assert.equal(dateRows[0].birthday, "1992-02-29");
  const csvOut = await exportClients(clients, "csv");
  assert.match(csvOut.toString("utf8"), /"'=1\+1"/);
  assert.match(csvOut.toString("utf8"), /"'\+79001234567"/);
  const csvAgain = await readClientFile(file("csv", csvOut));
  assert.equal(csvAgain[0].name, clients[0].name);
  assert.equal(csvAgain[0].phone, clients[0].phone);
  assert.equal(csvAgain[0].birthday, clients[0].birthday);
  const xlsx = await exportClients(clients, "xlsx");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(xlsx);
  assert.equal(workbook.worksheets[0].getCell("A2").value, "=1+1");
  assert.equal(workbook.worksheets[0].getCell("B2").value, "+79001234567");
  const xlsxAgain = await readClientFile(file("xlsx", xlsx));
  assert.equal(xlsxAgain[0].phone, clients[0].phone);
  assert.equal(xlsxAgain[0].birthday, clients[0].birthday);
  await assert.rejects(() => readClientFile(file("xlsx", "not a workbook")));
  const formula = new ExcelJS.Workbook();
  const sheet = formula.addWorksheet("Clients");
  sheet.addRow(["Имя", "Телефон", "Email"]);
  sheet.addRow([{ formula: "1+1", result: 2 }, "", ""]);
  const formulaRows = await readClientFile(file("xlsx", await formula.xlsx.writeBuffer()));
  assert.ok(formulaRows[0].error);

  const server = await startTestServer({ name: "clienttransfer" });
  try {
    const creator = session(server.baseUrl);
    const guest = session(server.baseUrl);
    await expectStatus(guest, "GET", "/api/clients/export?format=csv", 401);
    await expectStatus(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    await expectStatus(creator, "GET", "/api/clients/export?format=csv", 403);
    const tariff = (
      await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
        name: "Transfer test",
        userLimit: 5,
        analyticsLevel: "basic",
        crmEnabled: true,
        periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
        availableTemplates: ["modern"]
      })
    ).json;
    async function adminFor(key) {
      await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
        companyName: "Transfer " + key,
        username: "transfer-" + key,
        password: "transfer-password",
        adminName: "Admin",
        email: key + "@example.com",
        tariffId: (tariff.tariff || tariff).id,
        trialPeriod: true
      });
      const admin = session(server.baseUrl);
      await expectStatus(admin, "POST", "/api/auth/login", 200, {
        username: "transfer-" + key,
        password: "transfer-password"
      });
      return admin;
    }
    const admin = await adminFor("one");
    const other = await adminFor("two");
    await expectStatus(admin, "POST", "/api/managers", 201, {
      username: "transfer-manager",
      password: "transfer-password",
      name: "Manager"
    });
    const manager = session(server.baseUrl);
    await expectStatus(manager, "POST", "/api/auth/login", 200, {
      username: "transfer-manager",
      password: "transfer-password"
    });
    await expectStatus(manager, "GET", "/api/clients/export?format=csv", 403);
    await expectStatus(manager, "POST", "/api/clients/import/preview", 403, csv);
    await expectStatus(manager, "POST", "/api/clients/import", 403, csv);
    const preview = (await expectStatus(admin, "POST", "/api/clients/import/preview", 200, csv)).json;
    assert.equal(preview.added, 2);
    assert.equal(preview.sample[0].birthday, "1992-02-29");
    assert.equal((await expectStatus(admin, "GET", "/api/clients", 200)).json.length, 0);
    const imported = (await expectStatus(admin, "POST", "/api/clients/import", 200, csv)).json;
    assert.equal(imported.added, 2);
    const repeat = (await expectStatus(admin, "POST", "/api/clients/import", 200, csv)).json;
    assert.equal(repeat.added, 0);
    assert.equal(repeat.duplicates, 3);
    const legacy = (await expectStatus(admin, "GET", "/api/clients", 200)).json;
    assert.equal(legacy.length, 2);
    const crm = (await expectStatus(admin, "GET", "/api/crm/clients", 200)).json;
    assert.equal(crm.total, 2);
    const anna = crm.items.find((client) => client.email === "anna@example.com");
    const profile = (await expectStatus(admin, "GET", "/api/crm/clients/" + anna.id + "/profile", 200)).json;
    assert.equal(String(profile.birthday).slice(0, 10), "1992-02-29");
    await expectStatus(admin, "PUT", "/api/crm/clients/" + anna.id + "/profile", 200, {
      ...profile,
      birthday: "1993-03-01"
    });
    const output = await expectStatus(admin, "GET", "/api/clients/export?format=csv", 200);
    assert.match(output.text, /anna@example.com/);
    assert.match(output.text, /01\.03\.1993/);
    assert.doesNotMatch(output.text, /29\.02\.1992/);
    const isolated = await expectStatus(other, "GET", "/api/clients/export?format=csv", 200);
    assert.doesNotMatch(isolated.text, /anna@example.com/);
    const template = await expectStatus(admin, "GET", "/api/clients/export?format=csv&template=1", 200);
    assert.doesNotMatch(template.text, /anna@example.com/);
    await expectStatus(other, "POST", "/api/clients/import", 200, file("xlsx", xlsx));
    assert.equal((await expectStatus(other, "GET", "/api/clients", 200)).json.length, 1);
    console.log(
      "Client transfer tests passed: preview, duplicate protection, CSV/XLSX round trip and tenant isolation."
    );
  } finally {
    await server.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
