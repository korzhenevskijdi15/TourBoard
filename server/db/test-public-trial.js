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
assert.match(page, /политикой обработки персональных данных/);

const site = compactSource(path.join(root, "../public/site.js"));
assert.doesNotThrow(() => new vm.Script(site), "Public website script must remain valid JavaScript");
assert.match(site, /href="\/trial-request"/, "Homepage and pricing page should link to the trial form");
assert.match(site, /7 дней бесплатно на тарифе/);

const server = compactSource(path.join(root, "../server.js"));
assert.match(server, /u\.pathname==="\/api\/public\/trial"/);
assert.match(
  server,
  /creatorNotifications\?\.enqueue\("new_organization"/,
  "Public trial registration should notify the creator"
);
assert.match(server, /Агентство \(Тестовый период\)/);
assert.match(server, /trial_registry/);
assert.match(
  server,
  /const settings=\{\.\.\.defaultOrganization,companyName:"Моя организация",address:"",website:"",phone:"",telegram:"",whatsapp:"",max:"",vk:"",email,timeZone:DEFAULT_TIME_ZONE\}/,
  "Public trial organizations must start with blank contact and social profile fields"
);
assert.match(server, /issueAccountSetupToken\(client,null,id\)/);
assert.match(server, /u\.pathname==="\/api\/public\/trial\/resend-setup-link"/);
assert.match(server, /u\.pathname==="\/trial-request"/);
console.log(
  "Public trial registration tests passed: page scripts, email form, retry link, homepage/pricing CTAs, tariff lookup, trial registry, and account setup token."
);
