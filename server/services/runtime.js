"use strict";

// Изменяемое состояние сервера, общее для всех модулей. Значения задаются при запуске
// (start() в server.js) и в write(); модули читают их как runtime.pgStore и т. п.
const runtime = {
  pgStore: null,
  dbCache: null,
  pendingDbWrite: Promise.resolve(),
  crmHandler: null,
  subscriptionNotifications: null,
  creatorNotifications: null,
  trialActivation: null
};

module.exports = { runtime };
