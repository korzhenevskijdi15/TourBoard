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
