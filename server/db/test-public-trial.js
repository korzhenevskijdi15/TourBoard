"use strict";
const { compactSource } = require("./source-text");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = __dirname;
const page = fs.readFileSync(path.join(root, "../public/trial-request.html"), "utf8");
const pageScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
assert.equal(pageScripts.length, 1, "Trial registration page should contain one inline script");
assert.doesNotThrow(() => new vm.Script(pageScripts[0][1]), "Trial registration script must be valid JavaScript");
assert.match(page, /type="email"/);
assert.match(page, /fetch|send\s*=\s*async/);
assert.match(page, /api\/public\/trial/);
assert.match(page, /api\/public\/trial\/resend-setup-link/);
assert.match(page, /7 дней/);
assert.match(page.replace(/\s+/g, " "), /политикой обработки персональных данных/);

const site = compactSource(path.join(root, "../public/site.js"));
assert.doesNotThrow(() => new vm.Script(site), "Public website script must remain valid JavaScript");
assert.match(site, /href="\/trial-request"/, "Homepage and pricing page should link to the trial form");
assert.match(site, /7 дней бесплатно на тарифе/);

console.log(
  "Public trial registration tests passed: page scripts, email form, retry link and homepage/pricing CTAs. The server side is covered by test-trial-flow.js."
);
