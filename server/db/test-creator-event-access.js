"use strict";
const { compactSource } = require("./source-text");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const client = compactSource(path.join(root, "public/cabinet.js"));
const html = fs.readFileSync(path.join(root, "public/cabinet.html"), "utf8");
assert.doesNotThrow(() => new vm.Script(client), "Cabinet client script must parse");
const adminBranch = client.slice(
  client.indexOf('if(currentUser.role==="admin"){'),
  client.indexOf('}else if(currentUser.role==="creator"){')
);
const creatorBranch = client.slice(
  client.indexOf('}else if(currentUser.role==="creator"){'),
  client.indexOf("}else{", client.indexOf('}else if(currentUser.role==="creator"){'))
);
const managerBranch = client.slice(
  client.indexOf("}else{", client.indexOf('}else if(currentUser.role==="creator"){')),
  client.indexOf('$(\"passwordChangeSettings\")')
);
assert.match(adminBranch, /creatorEventsTab[\s\S]*?display="none"/, "Admin must not see the event journal tab");
assert.match(adminBranch, /creatorEventsPanel[\s\S]*?display="none"/, "Admin must not see the event journal panel");
assert.match(creatorBranch, /creatorEventsTab[\s\S]*?display=""/, "Creator must see the event journal tab");
assert.match(managerBranch, /creatorEventsTab[\s\S]*?display="none"/, "Manager must not see the event journal tab");
assert.match(managerBranch, /creatorEventsPanel[\s\S]*?display="none"/, "Manager must not see the event journal panel");
assert.match(
  client,
  /id==="creatorEventsPanel"&&currentUser\.role!=="creator"/,
  "Tab activation must reject non-creator roles"
);
assert.match(html, /id="creatorEventsTab"/);
console.log(
  "Creator event access tests passed: creator-only tab, panel and activation guard. The API rule is covered by test-creator-access.js."
);
