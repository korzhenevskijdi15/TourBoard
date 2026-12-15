"use strict";

// Proves that a formatting change did not change behaviour: every JavaScript and CSS file that
// differs from the base revision must compile to exactly the same code once whitespace,
// comments and quote style are normalized by esbuild. Any real code change fails the check.
// For CSS, spaces that CSS ignores are also removed: after a custom property's colon, after commas,
// inside parentheses and around "/". HTML is checked by scripts/screenshots.js instead.
//
// Usage: node scripts/check-format-equivalence.js [base-ref]   (default: origin/main)

const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { transformSync } = require("esbuild");

const root = path.resolve(__dirname, "..");
const base = process.argv[2] || "origin/main";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function compact(source, file) {
  if (file.endsWith(".css"))
    return transformSync(source, { loader: "css", minify: true, legalComments: "none", sourcefile: file })
      .code.replace(/(--[\w-]+):\s+/g, "$1:")
      .replace(/,\s+/g, ",")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")")
      .replace(/\s*\/\s*/g, "/");
  return transformSync(source, {
    minifyWhitespace: true,
    loader: "js",
    charset: "utf8",
    legalComments: "none",
    sourcefile: file
  }).code;
}

const changed = git("diff", "--name-only", "--diff-filter=M", base, "--", "*.js", "*.css").split("\n").filter(Boolean);
const differing = [];
for (const file of changed) {
  const before = git("show", `${base}:${file}`);
  const after = require("node:fs").readFileSync(path.join(root, file), "utf8");
  const a = compact(before, file);
  const b = compact(after, file);
  if (a !== b) {
    let index = 0;
    while (index < a.length && a[index] === b[index]) index += 1;
    differing.push(
      `${file}\n  before: …${a.slice(Math.max(0, index - 60), index + 80)}…\n  after:  …${b.slice(Math.max(0, index - 60), index + 80)}…`
    );
  }
}

if (differing.length) {
  console.error(
    `Code differs from ${base} beyond formatting in ${differing.length} file(s):\n\n` + differing.join("\n\n")
  );
  process.exit(1);
}
console.log(
  `Formatting-only change confirmed: ${changed.length} modified JS/CSS file(s) compile to identical code as ${base}.`
);
