"use strict";

// A request that makes a route throw must get an error answer and must not stop the
// server. Malformed percent-encoding in the address used to crash the whole process.

const assert = require("node:assert/strict");
const { startTestServer, session, expectStatus } = require("./server-harness");

async function main() {
  const server = await startTestServer({ name: "errors" });
  try {
    const guest = session(server.baseUrl);
    for (const pathname of ["/s/%E0%A4%A", "/t/p/%E0%A4%A.gif"]) {
      const result = await expectStatus(guest, "GET", pathname, 400);
      assert.equal(result.json.error, "Некорректный адрес запроса");
      assert.ok(server.isRunning(), "the server keeps running after " + pathname);
    }

    const creator = session(server.baseUrl);
    await expectStatus(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    // This route catches its own errors and answers 503; it must not stop the server either.
    await expectStatus(creator, "GET", "/api/creator/orders/%E0%A4%A", [400, 503]);
    assert.ok(server.isRunning(), "the server keeps running after a bad Creator request");

    // Other requests keep working.
    await expectStatus(guest, "GET", "/api/auth/status", 200);
    await expectStatus(creator, "GET", "/api/auth/me", 200);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
  }
}

main()
  .then(() =>
    console.log("Request error tests passed: malformed addresses get 400, the server keeps running and answering.")
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
