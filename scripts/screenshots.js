"use strict";

// Screenshots of every page and cabinet tab for a guest, the Creator, an administrator and a manager,
// on a desktop and a phone screen, and a pixel comparison of two versions of the site.
//
// Usage (needs PostgreSQL in DATABASE_URL, server dependencies installed and Playwright with Chromium):
//   node scripts/screenshots.js --out shots
//       screenshots of the current working tree;
//   node scripts/screenshots.js --before-ref origin/main --out shots
//       the same for the given git ref and for the working tree, then a comparison in shots/report.html.
//
// Both versions run against copies of one seeded database on the same port and with a frozen clock,
// so any pixel that differs comes from the code.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const SERVER_DIR = path.join(ROOT, "server");
const harness = require(path.join(SERVER_DIR, "db", "server-harness.js"));
const { Client } = require(path.join(SERVER_DIR, "node_modules", "pg"));

const PORT = 4555;
const CREATOR_PASSWORD = "shots-creator-password";
const PASSWORD = "shots-password-123";
const FROZEN_TIME = "2026-12-15T09:00:00Z";
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 }
};
// Screens with live data that differ on every run whatever the code is.
const LIVE_SCREENS = {
  "creator--cabinet-databaseControlPanel.png": "live server load, memory and database size"
};
const TEMPLATES = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"];

function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    console.error(
      "Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium"
    );
    process.exit(1);
  }
}

function parseArgs(argv) {
  const args = { out: "shots", beforeRef: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") args.out = argv[++i];
    else if (argv[i] === "--before-ref") args.beforeRef = argv[++i];
    else throw new Error("Unknown argument: " + argv[i]);
  }
  return args;
}

async function adminQuery(sql) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

const OFFERS = [
  {
    hotel: "Rixos Premium Belek",
    location: "Турция, Белек",
    date: "2027-06-12",
    nights: "10",
    adults: "2",
    children: "1",
    childAges: "7",
    meal: "Ультра всё включено",
    room: "Deluxe Room Sea View",
    departureCity: "Москва",
    flightIncluded: true,
    price: "485000",
    currency: "RUB",
    cancellation: "Бесплатная отмена до 1 мая",
    description: "Первая линия, собственный песчаный пляж, аквапарк и детский клуб.",
    comment: "Лучший вариант для семьи с ребёнком."
  },
  {
    hotel: "Jumeirah Beach Hotel",
    location: "ОАЭ, Дубай",
    date: "2027-03-05",
    nights: "7",
    adults: "2",
    meal: "Завтраки",
    room: "Ocean Deluxe",
    departureCity: "Санкт-Петербург",
    flightIncluded: true,
    price: "362000",
    currency: "RUB",
    description: "Отель в форме волны на берегу Персидского залива.",
    comment: "Хороший вариант на весенние каникулы."
  },
  {
    hotel: "Ozen Reserve Bolifushi",
    location: "Мальдивы, Южный Мале атолл",
    date: "2027-02-20",
    nights: "9",
    adults: "2",
    meal: "Всё включено",
    room: "Beach Pool Villa",
    departureCity: "Москва",
    flightIncluded: false,
    price: "1250000",
    currency: "RUB",
    cancellation: "Невозвратный тариф",
    description: "Виллы на воде и на пляже, рестораны над лагуной.",
    comment: ""
  }
];

// CRM data for the "Сегодня", deals, client and reports screens: deals on several stages and tasks.
async function seedCrm(admin, expectStatus, clients) {
  for (const [name, phone, email] of [
    ["Мария Белова", "+7 900 777-88-99", "maria@example.com"],
    ["Семья Орловых", "+7 900 222-33-44", ""]
  ]) {
    const created = await expectStatus(admin, "POST", "/api/clients", [200, 201], { name, phone, email });
    clients.push(created.json.client || created.json);
  }
  const deals = [
    [0, "Турция, Белек", "2027-06-12", "2027-06-22", 48500000, ["collection_sent", "discussion"]],
    [1, "Египет, Шарм-эль-Шейх", "2027-03-05", "2027-03-12", 36200000, ["collection_sent"]],
    [2, "ОАЭ, Дубай", "2027-01-10", "2027-01-17", 25000000, []],
    [3, "Мальдивы", "2027-02-20", "2027-03-01", 125000000, []]
  ];
  const created = [];
  for (const [clientIndex, destination, dateFrom, dateTo, budget, stages] of deals) {
    let deal = (
      await expectStatus(admin, "POST", "/api/crm/deals", 201, {
        clientId: clients[clientIndex].id,
        destination,
        dateFrom,
        dateTo,
        adults: 2,
        budget
      })
    ).json;
    for (const stage of stages) {
      const moved = await expectStatus(admin, "POST", "/api/crm/deals/" + deal.id + "/stage", 200, {
        stage,
        channel: "email",
        version: deal.version
      });
      deal = moved.json.deal || moved.json;
    }
    created.push({ deal, client: clients[clientIndex] });
  }
  const tasks = [
    [0, "call", "Позвонить: обсудить подборку", "2026-12-15T12:00:00Z"],
    [1, "other", "Напомнить о доплате", "2026-12-15T15:00:00Z"],
    [2, "other", "Отправить документы перед вылетом", "2026-12-15T16:00:00Z"],
    [3, "call", "Перезвонить после подборки", "2026-12-14T10:00:00Z"]
  ];
  for (const [index, type, text, dueAt] of tasks) {
    await expectStatus(admin, "POST", "/api/crm/tasks", [200, 201], {
      dealId: created[index].deal.id,
      clientId: created[index].client.id,
      type,
      text,
      dueAt
    });
  }
}

// Fills a fresh database through the API: tariffs, an organization with a manager, clients,
// a collection for every template, and orders.
async function seed(baseUrl, server) {
  const { session, expectStatus } = harness;
  const creator = session(baseUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: await server.creatorLogin(),
    password: CREATOR_PASSWORD
  });
  await expectStatus(creator, "POST", "/api/creator/notification-settings", 200, { email: "owner@example.com" });
  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Агентство Стандарт",
      publishOnSite: true,
      crmEnabled: true,
      userLimit: 5,
      analyticsLevel: "advanced",
      periodPrices: { 1: 2990, 3: 8490, 6: 15990, 12: 29990 },
      availableTemplates: TEMPLATES
    })
  ).json;
  const tariffId = (tariff.tariff || tariff).id;
  await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Агентство (Тестовый период)",
    userLimit: 3,
    analyticsLevel: "basic",
    periodPrices: { 1: 0, 3: 0, 6: 0, 12: 0 },
    availableTemplates: ["modern"]
  });
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Солнечный тур",
    username: "shots-admin",
    password: PASSWORD,
    adminName: "Анна Администратор",
    email: "admin@example.com",
    tariffId,
    trialPeriod: false,
    periodMonths: 12
  });
  const admin = session(baseUrl);
  await expectStatus(admin, "POST", "/api/auth/login", 200, { username: "shots-admin", password: PASSWORD });
  await expectStatus(admin, "POST", "/api/managers", 201, {
    username: "shots-manager",
    password: PASSWORD,
    name: "Максим Менеджер"
  });
  const clients = [];
  for (const [name, phone, email] of [
    ["Ирина Петрова", "+7 900 111-22-33", "irina@example.com"],
    ["Олег Смирнов", "+7 900 444-55-66", "oleg@example.com"]
  ]) {
    const created = await expectStatus(admin, "POST", "/api/clients", [200, 201], { name, phone, email });
    clients.push(created.json.client || created.json);
  }
  const collections = [];
  for (const [index, template] of TEMPLATES.entries()) {
    const created = await expectStatus(admin, "POST", "/api/collections", [200, 201], {
      title: "Летний отдых: шаблон " + template,
      clientId: clients[index % clients.length].id,
      template,
      offers: OFFERS.map((offer, number) => ({ ...offer, id: "offer_" + template + "_" + number }))
    });
    collections.push({ template, id: (created.json.collection || created.json).id });
  }
  await seedCrm(admin, expectStatus, clients);
  const guest = session(baseUrl);
  for (const [email, months] of [
    ["buyer.one@example.com", 1],
    ["buyer.two@example.com", 12]
  ]) {
    const request = (method, pathname, payload) =>
      guest(method, pathname, payload, { "Idempotency-Key": "shots-order-" + email.replace(/[^a-z0-9]/g, "-") });
    await expectStatus(request, "POST", "/api/orders", 201, { email, tariffId, periodMonths: months });
  }
  return { collections };
}

async function shootSite({ playwright, baseUrl, outDir, collections, creatorLogin }) {
  const browser = await playwright.chromium.launch();
  const shots = [];
  try {
    for (const [viewportName, viewport] of Object.entries(VIEWPORTS)) {
      const roles = [
        { role: "guest" },
        { role: "creator", username: creatorLogin, password: CREATOR_PASSWORD },
        { role: "admin", username: "shots-admin", password: PASSWORD },
        { role: "manager", username: "shots-manager", password: PASSWORD }
      ];
      for (const account of roles) {
        const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "ru-RU" });
        await context.clock.setFixedTime(new Date(FROZEN_TIME));
        // Only the local server is reachable, so outside fonts and pictures cannot make two runs differ.
        await context.route("**/*", (route) =>
          route.request().url().startsWith(baseUrl) || route.request().url().startsWith("data:")
            ? route.continue()
            : route.abort()
        );
        const page = await context.newPage();
        const shoot = async (name) => {
          await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
          await page.waitForTimeout(400);
          const file = path.join(viewportName, account.role + "--" + name + ".png");
          fs.mkdirSync(path.join(outDir, viewportName), { recursive: true });
          await page.screenshot({ path: path.join(outDir, file), fullPage: true, animations: "disabled" });
          shots.push(file);
        };
        const visit = async (pathname, name) => {
          await page.goto(baseUrl + pathname, { waitUntil: "load" });
          await shoot(name);
        };
        if (account.role === "guest") {
          const pages = {
            home: "/",
            privacy: "/privacy",
            "payment-terms": "/payment-terms",
            tariffs: "/tariffs",
            "tariff-request": "/tariff-request",
            "trial-request": "/trial-request",
            "payment-result": "/payment-result",
            login: "/login",
            "password-recovery": "/password-recovery",
            "create-password": "/create-password",
            setup: "/setup",
            "setup-form": "/setup.html",
            booking: "/booking",
            "not-found": "/no-such-page"
          };
          for (const [name, pathname] of Object.entries(pages)) await visit(pathname, name);
          for (const item of collections) await visit("/c/" + item.id, "collection-" + item.template);
        } else {
          const login = await context.request.post(baseUrl + "/api/auth/login", {
            data: { username: account.username, password: account.password },
            headers: { Origin: baseUrl }
          });
          if (!login.ok()) throw new Error("Login failed for " + account.role + ": " + login.status());
          await visit("/cabinet", "cabinet");
          // Tabs of the header menus (account, platform) count too, although their menu is closed.
          const tabs = await page.$$eval(".cabinet-tab", (buttons) =>
            buttons
              .filter(
                (button) =>
                  button.dataset.tab &&
                  !button.hidden &&
                  button.style.display !== "none" &&
                  (button.offsetParent !== null || button.closest(".tb10-dropdown"))
              )
              .map((button) => button.dataset.tab)
          );
          if (await page.$("#accountMenuToggle")) {
            await page.click(viewportName === "phone" ? ".tb10-more" : "#accountMenuToggle");
            await shoot("cabinet-account-menu");
            await page.keyboard.press("Escape");
          }
          // Each tab starts from a fresh cabinet, because some tabs lead to another page (clients open in the CRM).
          for (const tab of tabs) {
            if (new URL(page.url()).pathname !== "/cabinet")
              await page.goto(baseUrl + "/cabinet", { waitUntil: "load" });
            await page.$eval(`.cabinet-tab[data-tab="${tab}"]`, (button) => button.click());
            await shoot("cabinet-" + tab);
          }
          if (account.role !== "creator") {
            await visit("/crm", "crm");
            const views = await page.$$eval("[data-view]", (buttons) => [
              ...new Set(
                buttons
                  .map((button) => button.dataset.view)
                  .filter((view) => !["detail", "settings"].includes(view) && document.getElementById(view + "View"))
              )
            ]);
            for (const view of views) {
              if (new URL(page.url()).pathname !== "/crm") await page.goto(baseUrl + "/crm", { waitUntil: "load" });
              await page.$eval(`[data-view="${view}"]`, (button) => button.click());
              await shoot("crm-" + view);
            }
            // An open deal (the one with a collection sent and talks going on) and a client card.
            await page.goto(baseUrl + "/crm#deals", { waitUntil: "load" });
            await page.waitForSelector(".kanban-col[data-stage='discussion'] .deal-card, .kanban-col .deal-card");
            await page.click(".kanban-col .deal-card >> nth=-1");
            await page.waitForSelector("#detailView:not([hidden]) #dealDetail > *");
            await shoot("crm-deal");
            await page.goto(baseUrl + "/crm#clients", { waitUntil: "load" });
            await page.waitForSelector("#clientsList [data-client]");
            await page.click("#clientsList [data-client] >> nth=0");
            await page.waitForTimeout(400);
            await shoot("crm-client");
          }
          if (account.role === "admin") {
            await visit("/edit/" + collections[0].id, "editor");
            await visit("/cabinet#new", "editor-new");
            await visit("/analytics/" + collections[0].id, "analytics");
            await visit("/social-templates", "social-templates");
          }
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return shots;
}

// Compares two PNG files pixel by pixel inside the browser and returns the number of differing pixels
// together with a picture where they are painted red.
async function comparePictures(page, beforeFile, afterFile) {
  const toDataUrl = (file) => "data:image/png;base64," + fs.readFileSync(file).toString("base64");
  return page.evaluate(
    async ({ before, after }) => {
      const load = (src) =>
        new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = src;
        });
      const [a, b] = await Promise.all([load(before), load(after)]);
      if (a.width !== b.width || a.height !== b.height)
        return { differing: -1, size: [a.width, a.height, b.width, b.height] };
      const pixels = (image) => {
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        return { canvas, context, data: context.getImageData(0, 0, image.width, image.height) };
      };
      const first = pixels(a),
        second = pixels(b);
      let differing = 0;
      const diff = second.data;
      for (let i = 0; i < first.data.data.length; i += 4) {
        const same =
          first.data.data[i] === diff.data[i] &&
          first.data.data[i + 1] === diff.data[i + 1] &&
          first.data.data[i + 2] === diff.data[i + 2];
        if (!same) {
          differing++;
          diff.data[i] = 255;
          diff.data[i + 1] = 0;
          diff.data[i + 2] = 0;
          diff.data[i + 3] = 255;
        } else diff.data[i + 3] = 60;
      }
      if (!differing) return { differing: 0 };
      second.context.putImageData(diff, 0, 0);
      return { differing, diff: second.canvas.toDataURL("image/png") };
    },
    { before: toDataUrl(beforeFile), after: toDataUrl(afterFile) }
  );
}

async function compare({ playwright, outDir, beforeShots, afterShots }) {
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage();
  const rows = [];
  try {
    for (const file of [...new Set([...beforeShots, ...afterShots])].sort()) {
      const beforeFile = path.join(outDir, "before", file),
        afterFile = path.join(outDir, "after", file);
      if (!fs.existsSync(beforeFile) || !fs.existsSync(afterFile)) {
        rows.push({ file, status: fs.existsSync(afterFile) ? "only after" : "only before" });
        continue;
      }
      const result = await comparePictures(page, beforeFile, afterFile);
      const live = LIVE_SCREENS[path.basename(file)];
      if (result.differing === 0) rows.push({ file, status: "same" });
      else if (live) rows.push({ file, status: "same (differs: " + live + ")" });
      else if (result.differing < 0) rows.push({ file, status: "size " + result.size.join("×") });
      else {
        const diffFile = path.join("diff", file);
        fs.mkdirSync(path.dirname(path.join(outDir, diffFile)), { recursive: true });
        fs.writeFileSync(path.join(outDir, diffFile), Buffer.from(result.diff.split(",")[1], "base64"));
        rows.push({ file, status: result.differing + " px", diffFile });
      }
    }
  } finally {
    await browser.close();
  }
  const changed = rows.filter((row) => !row.status.startsWith("same"));
  const html = [
    '<!doctype html><meta charset="utf-8"><title>Screenshots</title>',
    "<style>body{font:14px sans-serif;margin:24px}td,th{padding:4px 10px;text-align:left}img{max-width:32vw;border:1px solid #ccc;vertical-align:top}</style>",
    `<h1>${rows.length - changed.length} of ${rows.length} screenshots are identical</h1>`,
    "<table><tr><th>Screenshot</th><th>Result</th></tr>",
    ...rows.map((row) => `<tr><td>${row.file}</td><td>${row.status}</td></tr>`),
    "</table>",
    ...changed
      .filter((row) => row.diffFile)
      .map(
        (row) =>
          `<h2>${row.file}</h2><img src="before/${row.file}"> <img src="after/${row.file}"> <img src="${row.diffFile}">`
      )
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "report.html"), html);
  return { rows, changed };
}

async function runVersion({ playwright, serverDir, seedDb, collections, outDir, label }) {
  const database = "tourboard_shots_" + label;
  await adminQuery(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await adminQuery(`CREATE DATABASE "${database}" TEMPLATE "${seedDb}"`);
  const server = await harness.startTestServer({
    name: "shots",
    serverDir,
    database,
    port: PORT,
    creatorPassword: CREATOR_PASSWORD
  });
  try {
    fs.rmSync(outDir, { recursive: true, force: true });
    const creatorLogin = await server.creatorLogin();
    return await shootSite({ playwright, baseUrl: server.baseUrl, outDir, collections, creatorLogin });
  } catch (error) {
    if (server.output.length) console.error(server.output.join(""));
    throw error;
  } finally {
    await server.stop();
    await adminQuery(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const playwright = loadPlaywright();
  const outDir = path.resolve(args.out);
  fs.mkdirSync(outDir, { recursive: true });

  let beforeDir = null;
  if (args.beforeRef) {
    beforeDir = fs.mkdtempSync(path.join(os.tmpdir(), "tourboard-before-"));
    execFileSync("git", ["worktree", "add", "--detach", beforeDir, args.beforeRef], { cwd: ROOT, stdio: "ignore" });
  }
  const seedDb = "tourboard_shots_seed";
  try {
    // The database is seeded by the older version when there is one, so both versions see the same data.
    await adminQuery(`DROP DATABASE IF EXISTS "${seedDb}" WITH (FORCE)`);
    await harness.createDatabase(seedDb);
    const seeder = await harness.startTestServer({
      name: "shots",
      serverDir: beforeDir ? path.join(beforeDir, "server") : SERVER_DIR,
      database: seedDb,
      port: PORT,
      creatorPassword: CREATOR_PASSWORD
    });
    let collections;
    try {
      ({ collections } = await seed(seeder.baseUrl, seeder));
    } catch (error) {
      if (seeder.output.length) console.error(seeder.output.join(""));
      throw error;
    } finally {
      await seeder.stop();
    }

    if (!beforeDir) {
      const shots = await runVersion({
        playwright,
        serverDir: SERVER_DIR,
        seedDb,
        collections,
        outDir: path.join(outDir, "current"),
        label: "current"
      });
      console.log(`${shots.length} screenshots saved to ${path.join(outDir, "current")}`);
      return;
    }
    const beforeShots = await runVersion({
      playwright,
      serverDir: path.join(beforeDir, "server"),
      seedDb,
      collections,
      outDir: path.join(outDir, "before"),
      label: "before"
    });
    const afterShots = await runVersion({
      playwright,
      serverDir: SERVER_DIR,
      seedDb,
      collections,
      outDir: path.join(outDir, "after"),
      label: "after"
    });
    const { rows, changed } = await compare({ playwright, outDir, beforeShots, afterShots });
    console.log(`${rows.length - changed.length} of ${rows.length} screenshots are identical.`);
    for (const row of changed) console.log("  " + row.status.padEnd(14) + row.file);
    console.log("Report: " + path.join(outDir, "report.html"));
  } finally {
    await adminQuery(`DROP DATABASE IF EXISTS "${seedDb}" WITH (FORCE)`);
    if (beforeDir) execFileSync("git", ["worktree", "remove", "--force", beforeDir], { cwd: ROOT, stdio: "ignore" });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
