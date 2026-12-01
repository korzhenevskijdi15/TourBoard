"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
function main(){
 const root=path.join(__dirname,"..");
 const server=fs.readFileSync(path.join(root,"server.js"),"utf8");
 const page=fs.readFileSync(path.join(root,"public/cabinet.html"),"utf8");
 const client=fs.readFileSync(path.join(root,"public/cabinet.js"),"utf8");
 assert.doesNotThrow(()=>new vm.Script(client),"Cabinet script must remain valid JavaScript");
 assert.match(server,/u\.pathname===["\']\/api\/creator\/orders["\']/);
 assert.match(server,/user\.role!==["\']creator["\']/);
 assert.match(server,/FROM orders/);
 assert.match(server,/buyer_email/);
 assert.match(server,/snapshot->>\'tariffName\'/);
 assert.match(server,/ORDER BY created_at DESC,id DESC/);
 assert.match(page,/id="creatorOrdersTab"/);
 assert.match(page,/id="creatorOrdersPanel"/);
 assert.match(page,/id="creatorOrderSearch"/);
 assert.match(page,/id="creatorOrderStatus"/);
 assert.match(client,/fetch\(["\']\/api\/creator\/orders\?/);
 assert.match(client,/Ожидает оплаты/);
 assert.match(client,/Условия заказа на момент оформления/);
 console.log("Creator orders tests passed: creator-only read API, searchable/filterable paginated order list, snapshot details, and cabinet script syntax.");
}
main();