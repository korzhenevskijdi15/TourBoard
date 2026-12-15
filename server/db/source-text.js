"use strict";

// Source-text helpers for tests that check what a file contains.
// The text is compacted with esbuild (whitespace and comments removed, quotes and
// spacing normalized) so the checks do not depend on how the file is formatted.

const fs = require("node:fs");
const path = require("node:path");
const { transformSync } = require("esbuild");

const SERVER_DIR = path.join(__dirname, "..");

function compactSource(file) {
  const source = fs.readFileSync(file, "utf8");
  return transformSync(source, { minifyWhitespace: true, loader: "js", charset: "utf8", legalComments: "none" }).code;
}

// The server code: server.js plus its route modules in server/routes/. Each route module
// is wrapped in its own function scope so the joined text still parses as one script.
function compactServerSource() {
  const routesDir = path.join(SERVER_DIR, "routes");
  const files = [path.join(SERVER_DIR, "server.js")].concat(
    fs
      .readdirSync(routesDir)
      .filter((name) => name.endsWith(".js"))
      .sort()
      .map((name) => path.join(routesDir, name))
  );
  return files
    .map((file, index) => (index === 0 ? compactSource(file) : "(function(){" + compactSource(file) + "})();"))
    .join("\n");
}

module.exports = { compactSource, compactServerSource };
