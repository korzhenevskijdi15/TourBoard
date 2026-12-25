"use strict";

const assert = require("node:assert/strict");
const { allowedOrigin, requestOrigin, validateRequestOrigin } = require("../csrf");

const options = { publicUrl: "https://tourboard.online", allowLocalhost: true };
assert.equal(allowedOrigin("https://tourboard.online", options), true);
assert.equal(allowedOrigin("https://www.tourboard.online", options), false);
assert.equal(allowedOrigin("chrome-extension://pnhhakielfikginbamegicaednabcbmi", options), true);
assert.equal(
  allowedOrigin("chrome-extension://abcdefghijklmnopabcdefghijklmnop", options),
  false,
  "other extensions are not trusted"
);
assert.equal(
  allowedOrigin("chrome-extension://abcdefghijklmnopabcdefghijklmnop", {
    ...options,
    extensionIds: ["abcdefghijklmnopabcdefghijklmnop"]
  }),
  true,
  "extra extension IDs can be allowed"
);
assert.equal(allowedOrigin("chrome-extension://abcdefghijklmnopabcdefghijklmnox", options), false);
const testOrigin = "chrome-extension://gaejegcfjkaegmfhfdmnnboaoiebidfg";
const until = Date.parse("2026-12-27T09:10:00Z");
assert.equal(allowedOrigin(testOrigin, { ...options, now: until - 1 }), true);
assert.equal(validateRequestOrigin({ headers: { origin: testOrigin } }, { ...options, now: until - 1 }).allowed, true);
assert.equal(allowedOrigin(testOrigin, { ...options, now: until }), false);
assert.equal(allowedOrigin(testOrigin, { ...options, now: until + 1 }), false);
assert.equal(
  allowedOrigin("chrome-extension://pnhhakielfikginbamegicaednabcbmi", { ...options, now: until + 1 }),
  true
);
assert.equal(
  allowedOrigin("chrome-extension://gaejegcfjkaegmfhfdmnnboaoiebidfa", { ...options, now: until - 1 }),
  false
);
assert.equal(allowedOrigin(testOrigin + ".attacker.example", { ...options, now: until - 1 }), false);
assert.equal(allowedOrigin("http://localhost:8787", options), true);
assert.equal(allowedOrigin("http://localhost:8787", { ...options, allowLocalhost: false }), false);
assert.equal(allowedOrigin("https://attacker.example", options), false);
assert.equal(allowedOrigin("null", options), false);
assert.equal(
  requestOrigin({ headers: { origin: "https://tourboard.online", referer: "https://attacker.example/x" } }),
  "https://tourboard.online"
);
assert.equal(requestOrigin({ headers: { referer: "https://tourboard.online/path" } }), "https://tourboard.online");
assert.equal(validateRequestOrigin({ headers: { origin: "https://tourboard.online" } }, options).allowed, true);
assert.equal(validateRequestOrigin({ headers: { origin: "https://attacker.example" } }, options).allowed, false);
assert.equal(validateRequestOrigin({ headers: {} }, options).reason, "missing_origin");
console.log("CSRF origin validation tests passed");
