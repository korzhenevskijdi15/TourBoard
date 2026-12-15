"use strict";

// Finds CSS that can never apply: selectors with a class or id that appears nowhere in the HTML and JS
// of server/ and extension/ (tests excluded), and rules repeated word for word later in the same file
// and context, where the earlier copy changes nothing. Class names assembled in code ("prefix-" + value,
// `prefix-${value}`) count as used. Only reports; nothing is changed.
//
// Usage: node scripts/find-unused-css.js
const fs = require("fs");
const path = require("path");
const postcss = require("postcss");
const selectorParser = require("postcss-selector-parser");
const ROOT = path.resolve(__dirname, "..");
const { execFileSync } = require("child_process");
const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
const corpusFiles = tracked.filter(
  (f) =>
    /^(server|extension)\//.test(f) && /\.(js|html)$/.test(f) && !/^server\/db\//.test(f) && !/node_modules/.test(f)
);
const corpus = corpusFiles.map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
const cssFiles = tracked.filter((f) => /^(server\/public|extension)\/.*\.css$/.test(f));

const cache = new Map();
function used(token) {
  if (cache.has(token)) return cache.get(token);
  let result = corpus.includes(token);
  if (!result) {
    // a class may be assembled in code: "prefix-" + value, `prefix-${value}`
    const parts = token.split(/(?<=[-_])/);
    for (let i = parts.length - 1; i >= 1 && !result; i--) {
      const prefix = parts.slice(0, i).join("");
      const re = new RegExp(prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:[\"'`]|\\$\\{)");
      if (re.test(corpus)) result = "dynamic:" + prefix;
    }
  }
  cache.set(token, result);
  return result;
}

const report = { files: {} };
for (const file of cssFiles) {
  const css = fs.readFileSync(path.join(ROOT, file), "utf8");
  const root = postcss.parse(css);
  const deadSelectors = [];
  const deadRules = [];
  root.walkRules((rule) => {
    if (rule.parent && rule.parent.type === "atrule" && /keyframes/i.test(rule.parent.name)) return;
    const selectors = rule.selectors;
    const dead = selectors.filter((sel) => {
      let missing = null;
      selectorParser((s) => {
        s.walk((n) => {
          if (missing) return;
          if (n.type === "class" && !used(n.value)) missing = "." + n.value;
          if (n.type === "id" && !used(n.value)) missing = "#" + n.value;
        });
      }).processSync(sel);
      return missing;
    });
    if (dead.length === selectors.length)
      deadRules.push({ line: rule.source.start.line, selector: rule.selector.replace(/\s+/g, " ") });
    else if (dead.length)
      deadSelectors.push({ line: rule.source.start.line, dead, keep: selectors.length - dead.length });
  });
  // exact duplicates: same context, same selector, same declarations; the earlier one is redundant
  const seen = new Map();
  const duplicates = [];
  root.walkRules((rule) => {
    const ctx = [];
    for (let p = rule.parent; p && p.type !== "root"; p = p.parent)
      ctx.push(p.type === "atrule" ? "@" + p.name + " " + p.params : p.selector);
    const key = ctx.join("|") + "§" + rule.selectors.join(",") + "§" + rule.nodes.map((d) => d.toString()).join(";");
    if (seen.has(key))
      duplicates.push({ earlier: seen.get(key), later: rule.source.start.line, selector: rule.selector.slice(0, 80) });
    seen.set(key, rule.source.start.line);
  });
  let total = 0;
  root.walkRules(() => total++);
  report.files[file] = { totalRules: total, deadRules, deadSelectors, duplicates };
  console.log(
    `${file}: rules ${total}, dead rules ${deadRules.length}, rules with some dead selectors ${deadSelectors.length}, exact duplicates ${duplicates.length}`
  );
}
for (const [file, info] of Object.entries(report.files)) {
  for (const rule of info.deadRules) console.log(`  ${file}:${rule.line} unused rule ${rule.selector}`);
  for (const rule of info.deadSelectors) console.log(`  ${file}:${rule.line} unused selectors ${rule.dead.join(", ")}`);
  for (const rule of info.duplicates)
    console.log(`  ${file}:${rule.earlier} repeated at line ${rule.later}: ${rule.selector}`);
}
