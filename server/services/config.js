"use strict";

// Настройки сервера из окружения: порт, адрес, публичный URL, файл зеркала данных.
// Перенесено из server.js без изменений логики.

const path = require("path");

// Папка server/: от неё считаются data.json и public/.
const SERVER_DIR = path.join(__dirname, "..");
const PORT = Number(process.env.PORT || 8787),
  HOST = String(process.env.HOST || "0.0.0.0"),
  DATA = path.join(SERVER_DIR, "data.json"),
  PUBLIC_URL = String(process.env.PUBLIC_URL || "https://tourboard.online").replace(/\/$/, "");

module.exports = { PORT, HOST, DATA, PUBLIC_URL, SERVER_DIR };
