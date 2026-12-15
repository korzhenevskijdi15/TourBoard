"use strict";

// Показатели VPS для мониторинга Создателя: процессор и память.
// Перенесено из server.js без изменений логики.

const fs = require("fs");

function readProcCpuCounters() {
  const result = {};
  for (const line of fs.readFileSync("/proc/stat", "utf8").split(/\r?\n/)) {
    const match = line.match(/^(cpu\d*)\s+(.+)$/);
    if (!match) continue;
    const values = match[2].trim().split(/\s+/).map(Number);
    result[match[1]] = {
      total: values.reduce((sum, value) => sum + value, 0),
      idle: (values[3] || 0) + (values[4] || 0)
    };
  }
  return result;
}
function calculateCpuUsage(before, after, key) {
  const a = before[key],
    b = after[key];
  if (!a || !b) return null;
  const total = b.total - a.total,
    idle = b.idle - a.idle;
  return total > 0 ? Math.max(0, Math.min(100, ((total - idle) / total) * 100)) : null;
}
function readProcMemory() {
  const values = {};
  for (const line of fs.readFileSync("/proc/meminfo", "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_]+):\s+(\d+)/);
    if (match) values[match[1]] = Number(match[2]) * 1024;
  }
  const total = values.MemTotal || 0,
    available = values.MemAvailable ?? values.MemFree ?? 0;
  return {
    totalBytes: total,
    availableBytes: available,
    usedBytes: Math.max(0, total - available),
    swapTotalBytes: values.SwapTotal || 0,
    swapFreeBytes: values.SwapFree || 0,
    swapUsedBytes: Math.max(0, (values.SwapTotal || 0) - (values.SwapFree || 0))
  };
}

module.exports = { readProcCpuCounters, calculateCpuUsage, readProcMemory };
