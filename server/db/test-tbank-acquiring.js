"use strict";

const assert = require("node:assert/strict");
const {createToken,verifyToken} = require("../tbank-acquiring");

async function main() {
  const password = "test-terminal-password";
  const request = {TerminalKey:"TEST123",Amount:149000,OrderId:"order_123",Description:"TourBoard тариф",PayType:"O",Language:"ru",DATA:{Email:"client@example.com"}};
  const token = createToken(request,password);
  assert.match(token,/^[a-f0-9]{64}$/);
  assert.equal(verifyToken({...request,Token:token},password),true);
  assert.equal(verifyToken({...request,Token:token},"wrong-password"),false);
  assert.equal(verifyToken({...request,Token:"invalid"},password),false);
  assert.equal(createToken({...request,DATA:{Email:"other@example.com"}},password),token,"Nested DATA must be excluded from the T-Bank signature");
  const reordered = Object.fromEntries(Object.entries(request).reverse());
  assert.equal(createToken(reordered,password),token,"Parameter order must not affect the signature");
  await assert.rejects(()=>require("../tbank-acquiring").initPayment({amount:100,orderId:"x"}),/не настроена/);
  console.log("T-Bank acquiring tests passed: request signature, notification signature, nested DATA exclusion and safe missing credentials.");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
