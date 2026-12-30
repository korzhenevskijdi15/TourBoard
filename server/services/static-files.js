"use strict";

// Отдача файлов из server/public: правильный тип содержимого и кэширование.
// Скрипты, стили и прочий текст браузер перепроверяет при каждом заходе (Cache-Control: no-cache):
// если файл не менялся, сервер отвечает 304 без тела, а после деплоя браузер сразу получает новую версию.
// Картинки и шрифты меняются редко, их браузер хранит сутки без перепроверки.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { SERVER_DIR } = require("./config");

const PUBLIC_DIR = path.resolve(SERVER_DIR, "public");
const NOT_FOUND_PAGE = path.join(PUBLIC_DIR, "404.html");
const DAY = 24 * 60 * 60;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2"
};
const LONG_LIVED = new Set([".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".ttf", ".woff", ".woff2"]);

function cacheControlFor(extension) {
  return LONG_LIVED.has(extension) ? "public, max-age=" + DAY : "no-cache";
}

// Метка версии файла по его содержимому: совпадает, пока файл не изменился.
function entityTag(data) {
  return '"' + crypto.createHash("sha1").update(data).digest("base64url").slice(0, 27) + '"';
}

function sendNotFound(res) {
  fs.readFile(NOT_FOUND_PAGE, (pageError, page) => {
    res.writeHead(404, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, follow"
    });
    if (pageError) return res.end("404 — Страница не найдена");
    return res.end(page);
  });
}

function sendStaticFile(req, res, pathname) {
  const full = path.resolve(PUBLIC_DIR, pathname.replace(/^\/+/, ""));
  if (!full.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(full, (err, data) => {
    if (err) return sendNotFound(res);
    const extension = path.extname(full).toLowerCase();
    sendStaticPayload(req, res, data, extension);
  });
}

// Used for static files and the generated sitemap, with identical HTTP cache semantics.
function sendStaticPayload(req, res, data, extension) {
  const etag = entityTag(data);
  const headers = {
    "Content-Type": TYPES[extension] || "application/octet-stream",
    "Cache-Control": cacheControlFor(extension),
    "ETag": etag,
    ...(extension === ".html" ? { "X-Robots-Tag": "noindex, nofollow" } : {})
  };
  const known = String(req.headers["if-none-match"] || "")
    .split(",")
    .map((value) => value.trim().replace(/^W\//, ""));
  if (known.includes(etag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, headers);
  res.end(data);
}
module.exports = { sendStaticFile, sendNotFound, sendStaticPayload };
