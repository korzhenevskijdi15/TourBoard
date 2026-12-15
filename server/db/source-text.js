"use strict";

// Source-text helpers for tests that check what a file contains.
// The text is compacted with esbuild (whitespace and comments removed, quotes and
// spacing normalized) so the checks do not depend on how the file is formatted.

const fs = require("node:fs");
const { transformSync } = require("esbuild");

function compactSource(file) {
  const source = fs.readFileSync(file, "utf8");
  return transformSync(source, { minifyWhitespace: true, loader: "js", charset: "utf8", legalComments: "none" }).code;
}

module.exports = { compactSource };
