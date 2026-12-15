"use strict";

// Source-text helpers for tests that check what a file contains.
// The text is compacted with esbuild (whitespace and comments removed, quotes and
// spacing normalized) so the checks do not depend on how the file is formatted.

const fs = require("node:fs");
const path = require("node:path");
const { transformSync } = require("esbuild");

const SERVER_DIR = path.join(__dirname, "..");

function compactCode(source) {
  return transformSync(source, { minifyWhitespace: true, loader: "js", charset: "utf8", legalComments: "none" }).code;
}

function compactSource(file) {
  return compactCode(fs.readFileSync(file, "utf8"));
}

// The server code: server.js plus its modules in server/services/ and server/routes/.
// Each module is wrapped in its own function scope so the joined text still parses as one script.
function compactServerSource() {
  const moduleFiles = ["services", "routes"].flatMap((folder) =>
    fs
      .readdirSync(path.join(SERVER_DIR, folder))
      .filter((name) => name.endsWith(".js"))
      .sort()
      .map((name) => path.join(SERVER_DIR, folder, name))
  );
  return [compactSource(path.join(SERVER_DIR, "server.js"))]
    .concat(moduleFiles.map((file) => "(function(){" + compactSource(file) + "})();"))
    .join("\n");
}

module.exports = { compactCode, compactSource, compactServerSource };
