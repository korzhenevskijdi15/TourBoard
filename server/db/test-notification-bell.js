"use strict";
const { compactSource } = require("./source-text");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const server = compactSource(path.join(root, "server.js"));
const client = compactSource(path.join(root, "public/cabinet.js"));
const html = fs.readFileSync(path.join(root, "public/cabinet.html"), "utf8");
const css = fs.readFileSync(path.join(root, "public/style.css"), "utf8");
assert.doesNotThrow(() => new vm.Script(server));
assert.doesNotThrow(() => new vm.Script(client));
const start = server.indexOf('u.pathname==="/api/notifications/unread-count"');
assert.notEqual(start, -1, "Unread count endpoint exists");
const route = server.slice(start - 35, start + 1900);
assert.match(route, /user\.role==="creator"/);
assert.match(route, /notification_deliveries WHERE status='unknown'/);
assert.match(route, /organization_notifications WHERE organization_id=\$1 AND read_at IS NULL/);
assert.match(route, /user\.role==="admin"\?user\.id:user\.adminId/);
assert.match(client, /fetch\(["']\/api\/notifications\/unread-count["']/);
assert.match(client, /notificationsBellCount/);
assert.match(client, /setInterval\(\(\)=>\{if\(!document\.hidden\)refreshNotificationBell\(\)\},(?:60000|6e4)\)/);
assert.match(html, /id="notificationsBellCount"/);
assert.match(css, /\.notifications-bell-count/);
assert.match(css, /prefers-reduced-motion/);
console.log(
  "Notification bell tests passed: role-specific unread count, refresh behavior, badge UI and accessible reduced motion."
);
