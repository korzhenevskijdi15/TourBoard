"use strict";

// Checks the syntax of every JavaScript file in the repository and of the inline
// <script> blocks in HTML pages. Replaces the hand-written `node --check` lists in CI,
// so a new file is checked without editing the workflow.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const files = execFileSync("git", ["ls-files", "*.js", "*.html"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((file) => !file.startsWith("extension-tests/fixtures/"));

const failures = [];
let scripts = 0;

for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  if (file.endsWith(".js")) {
    try {
      execFileSync(process.execPath, ["--check", file], { cwd: root, stdio: "pipe" });
    } catch (error) {
      failures.push(file + "\n" + String(error.stderr || error.message));
    }
    continue;
  }
  // Inline classic scripts only: skip external, JSON-LD and module scripts.
  const pattern = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(source))) {
    const attributes = match[1] || "";
    if (/\bsrc\s*=/.test(attributes)) continue;
    const type = (attributes.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
    if (type && !/^(text|application)\/javascript$/i.test(type)) continue;
    scripts += 1;
    try {
      new vm.Script(match[2], { filename: file });
    } catch (error) {
      const line = source.slice(0, match.index).split("\n").length;
      failures.push(`${file} (inline script at line ${line})\n${error.message}`);
    }
  }
}

if (failures.length) {
  console.error("JavaScript syntax errors:\n\n" + failures.join("\n\n"));
  process.exit(1);
}
const jsCount = files.filter((file) => file.endsWith(".js")).length;
console.log(`JavaScript syntax OK: ${jsCount} files and ${scripts} inline HTML scripts.`);
