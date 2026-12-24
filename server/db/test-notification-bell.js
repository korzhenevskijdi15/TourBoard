"use strict";
const { compactSource } = require("./source-text");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const client = compactSource(path.join(root, "public/cabinet.js"));
const html = fs.readFileSync(path.join(root, "public/cabinet.html"), "utf8");
const css = fs.readFileSync(path.join(root, "public/style.css"), "utf8");
assert.doesNotThrow(() => new vm.Script(client));
assert.match(client, /fetch\(["']\/api\/notifications\/unread-count["']/);
assert.match(client, /notificationsBellCount/);
assert.match(client, /setInterval\(\(\)=>\{if\(!document\.hidden\)refreshNotificationBell\(\)\},(?:60000|6e4)\)/);
assert.match(html, /id="notificationsBellCount"/);
assert.match(css, /\.notifications-bell-count/);
assert.match(css, /prefers-reduced-motion/);
console.log(
  "Notification bell tests passed: refresh behavior, badge UI and accessible reduced motion. Counts per role are covered by test-creator-access.js."
);

const shared = fs.readFileSync(path.join(root, "public/notification-menu.js"), "utf8");
const crm = fs.readFileSync(path.join(root, "public/crm.js"), "utf8");
const crmHtml = fs.readFileSync(path.join(root, "public/crm.html"), "utf8");
const sharedCss = fs.readFileSync(path.join(root, "public/tb10.css"), "utf8");
assert.doesNotThrow(() => new vm.Script(shared));
assert.doesNotThrow(() => new vm.Script(crm));
for (const page of [html, crmHtml]) {
  assert.match(page, /notification-menu\.js/);
  assert.match(page, /class="tb10-bell-menu" hidden/);
}
assert.doesNotMatch(html, /id="organizationNotificationsNotice"/);
assert.match(sharedCss, /\.tb10-bell-menu\[hidden\]/);
assert.match(shared, /\/api\/organization\/notifications/);
assert.match(shared, /\/api\/notifications\/unread-count/);
assert.match(shared, /aria-expanded/);
assert.match(shared, /event\.key === "Escape"/);
assert.match(crm, /function openDealFromHash\(/);
assert.match(client, /TBNotificationMenu\.init/);
console.log("Shared notification menu is wired on both pages.");
