"use strict";

// Тарифы: управление тарифами для Создателя и публичный список тарифов.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const { supportedSignalTypes, validateTariffSignalTypes } = require("../services/messenger-policy");
const { priceChangeNotice } = require("../auto-renewal");

const { NOT_HANDLED } = require("./not-handled");

function createTariffsRoutes(context) {
  return async function handleTariffsRoute(req, res, u, db) {
    const { body, pgStore, recordSystemEvent, requireUser, send } = context;
    if (req.method === "GET" && u.pathname === "/api/tariffs") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const result = await pgStore.pool.query(
          "SELECT id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types,status,created_at,updated_at FROM tariffs ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,name"
        );
        return send(
          res,
          200,
          result.rows.map((row) => ({
            id: row.id,
            name: row.name,
            publishOnSite: row.publish_on_site,
            monthlyPrice: Number(row.monthly_price) || 0,
            periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
            userLimit: row.user_limit,
            availableTemplates: row.available_templates || [],
            analyticsLevel: row.analytics_level,
            crmEnabled: row.crm_enabled === true,
            telegramEnabled: row.telegram_enabled === true,
            maxEnabled: row.max_enabled === true,
            messengerSignalTypes: row.messenger_signal_types,
            status: row.status,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          }))
        );
      } catch (error) {
        console.error("Tariff list error:", error.message);
        return send(res, 503, { error: "Не удалось загрузить тарифы" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/tariffs") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const input = await body(req),
          name = String(input.name || "").trim(),
          userLimit = Number(input.userLimit),
          analyticsLevel = String(input.analyticsLevel || "basic"),
          periodPrices =
            input.periodPrices && typeof input.periodPrices === "object"
              ? input.periodPrices
              : { 1: input.monthlyPrice },
          monthlyPrice = Number(periodPrices["1"]) || 0,
          templates = Array.isArray(input.availableTemplates) ? input.availableTemplates : [];
        const allowed = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"];
        if (!name || name.length > 100)
          return send(res, 400, { error: "Название тарифа должно содержать от 1 до 100 символов" });
        if (!Number.isInteger(userLimit) || userLimit < 1 || userLimit > 10000)
          return send(res, 400, { error: "Количество пользователей должно быть целым числом от 1 до 10 000" });
        if (
          ![1, 3, 6, 12].every(
            (period) =>
              Number.isFinite(Number(periodPrices[String(period)] ?? 0)) &&
              Number(periodPrices[String(period)] ?? 0) >= 0 &&
              Number(periodPrices[String(period)] ?? 0) <= 100000000
          )
        )
          return send(res, 400, { error: "Укажите корректные цены для периодов 1, 3, 6 и 12 месяцев" });
        if (!["basic", "advanced"].includes(analyticsLevel))
          return send(res, 400, { error: "Выберите доступный уровень аналитики" });
        if (templates.some((value) => !allowed.includes(value)) || new Set(templates).size !== templates.length)
          return send(res, 400, { error: "Список шаблонов содержит недопустимые значения" });
        let messengerSignalTypes;
        try {
          messengerSignalTypes =
            input.messengerSignalTypes === undefined
              ? [...supportedSignalTypes(input.crmEnabled)]
              : validateTariffSignalTypes(input.messengerSignalTypes, input.crmEnabled);
        } catch (error) {
          return send(res, 400, { error: error.message });
        }
        const id = "tariff_" + crypto.randomBytes(12).toString("hex");
        const result = await pgStore.pool.query(
          "INSERT INTO tariffs(id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9,$10,$11,$12) RETURNING id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types,status,created_at,updated_at",
          [
            id,
            name,
            input.publishOnSite === true,
            monthlyPrice,
            JSON.stringify(periodPrices),
            userLimit,
            JSON.stringify(templates),
            analyticsLevel,
            input.crmEnabled === true,
            input.telegramEnabled === true,
            input.maxEnabled === true,
            messengerSignalTypes
          ]
        );
        const row = result.rows[0],
          record = {
            id: row.id,
            name: row.name,
            publishOnSite: row.publish_on_site,
            monthlyPrice: Number(row.monthly_price) || 0,
            periodPrices: row.period_prices || periodPrices,
            userLimit: row.user_limit,
            availableTemplates: row.available_templates || [],
            analyticsLevel: row.analytics_level,
            crmEnabled: row.crm_enabled === true,
            telegramEnabled: row.telegram_enabled === true,
            maxEnabled: row.max_enabled === true,
            messengerSignalTypes: row.messenger_signal_types,
            status: row.status,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          };
        db.tariffs = db.tariffs || {};
        db.tariffs[row.id] = record;
        await recordSystemEvent(
          null,
          "tariff_created",
          "Создатель создал тариф «" + row.name + "»",
          {
            tariffId: row.id,
            monthlyPrice: Number(row.monthly_price) || 0,
            periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
            userLimit: row.user_limit,
            analyticsLevel: row.analytics_level,
            crmEnabled: row.crm_enabled === true,
            telegramEnabled: row.telegram_enabled === true,
            maxEnabled: row.max_enabled === true,
            messengerSignalTypes: row.messenger_signal_types
          },
          null,
          user.id
        );
        return send(res, 201, record);
      } catch (error) {
        console.error("Tariff create error:", error.message);
        return send(res, 503, { error: "Не удалось создать тариф" });
      }
    }
    const tariffMatch = u.pathname.match(/^\/api\/tariffs\/([^/]+)$/);
    if (req.method === "PATCH" && tariffMatch) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const id = decodeURIComponent(tariffMatch[1]),
          input = await body(req),
          name = String(input.name || "").trim(),
          userLimit = Number(input.userLimit),
          analyticsLevel = String(input.analyticsLevel || "basic"),
          periodPrices =
            input.periodPrices && typeof input.periodPrices === "object"
              ? input.periodPrices
              : { 1: input.monthlyPrice },
          monthlyPrice = Number(periodPrices["1"]) || 0,
          templates = Array.isArray(input.availableTemplates) ? input.availableTemplates : [],
          allowed = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"];
        if (!name || name.length > 100)
          return send(res, 400, { error: "Название тарифа должно содержать от 1 до 100 символов" });
        if (!Number.isInteger(userLimit) || userLimit < 1 || userLimit > 10000)
          return send(res, 400, { error: "Количество пользователей должно быть целым числом от 1 до 10 000" });
        if (
          ![1, 3, 6, 12].every(
            (period) =>
              Number.isFinite(Number(periodPrices[String(period)] ?? 0)) &&
              Number(periodPrices[String(period)] ?? 0) >= 0 &&
              Number(periodPrices[String(period)] ?? 0) <= 100000000
          )
        )
          return send(res, 400, { error: "Укажите корректные цены для периодов 1, 3, 6 и 12 месяцев" });
        if (!["basic", "advanced"].includes(analyticsLevel))
          return send(res, 400, { error: "Выберите доступный уровень аналитики" });
        if (templates.some((value) => !allowed.includes(value)) || new Set(templates).size !== templates.length)
          return send(res, 400, { error: "Список шаблонов содержит недопустимые значения" });
        const previousTariff = await pgStore.pool.query(
            "SELECT period_prices,messenger_signal_types FROM tariffs WHERE id=$1",
            [id]
          ),
          previousPrices = previousTariff.rows[0]?.period_prices || {};
        if (!previousTariff.rowCount) return send(res, 404, { error: "Тариф не найден" });
        let messengerSignalTypes;
        try {
          messengerSignalTypes =
            input.messengerSignalTypes === undefined
              ? supportedSignalTypes(input.crmEnabled).filter((type) =>
                  previousTariff.rows[0].messenger_signal_types.includes(type)
                )
              : validateTariffSignalTypes(input.messengerSignalTypes, input.crmEnabled);
        } catch (error) {
          return send(res, 400, { error: error.message });
        }
        const result = await pgStore.pool.query(
          "UPDATE tariffs SET name=$2,publish_on_site=$3,monthly_price=$4,period_prices=$5::jsonb,user_limit=$6,available_templates=$7::jsonb,analytics_level=$8,crm_enabled=$9,telegram_enabled=COALESCE($10,telegram_enabled),max_enabled=COALESCE($11,max_enabled),messenger_signal_types=$12,updated_at=NOW() WHERE id=$1 RETURNING id,name,publish_on_site,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types,status,created_at,updated_at",
          [
            id,
            name,
            input.publishOnSite === true,
            monthlyPrice,
            JSON.stringify(periodPrices),
            userLimit,
            JSON.stringify(templates),
            analyticsLevel,
            input.crmEnabled === true,
            typeof input.telegramEnabled === "boolean" ? input.telegramEnabled : null,
            typeof input.maxEnabled === "boolean" ? input.maxEnabled : null,
            messengerSignalTypes
          ]
        );
        if (!result.rowCount) return send(res, 404, { error: "Тариф не найден" });
        const row = result.rows[0];
        const activeRenewals = await pgStore.pool.query(
          "SELECT organization_id,period_months FROM organization_auto_renewals WHERE tariff_id=$1 AND enabled=TRUE AND status='active'",
          [id]
        );
        for (const renewal of activeRenewals.rows) {
          const period = Number(renewal.period_months),
            oldPrice = Number(previousPrices[String(period)] ?? 0),
            newPrice = Number(row.period_prices?.[String(period)] ?? 0),
            notice = priceChangeNotice(row.name, period, oldPrice, newPrice);
          if (!notice) continue;
          await pgStore.pool.query(
            "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload,notification_key) VALUES($1,$2,'auto_renewal_price_changed',$3,$4,$5::jsonb,$6) ON CONFLICT(notification_key) DO NOTHING",
            [
              crypto.randomBytes(12).toString("hex"),
              renewal.organization_id,
              notice.title,
              notice.body,
              JSON.stringify({ ...notice.payload, tariffId: id, notifiedAt: new Date().toISOString() }),
              "auto-renew-price:" + renewal.organization_id + ":" + id + ":" + period + ":" + newPrice
            ]
          );
        }
        const record = {
          id: row.id,
          name: row.name,
          publishOnSite: row.publish_on_site,
          monthlyPrice: Number(row.monthly_price) || 0,
          periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
          userLimit: row.user_limit,
          availableTemplates: row.available_templates || [],
          analyticsLevel: row.analytics_level,
          crmEnabled: row.crm_enabled === true,
          telegramEnabled: row.telegram_enabled === true,
          maxEnabled: row.max_enabled === true,
          messengerSignalTypes: row.messenger_signal_types,
          status: row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        };
        db.tariffs = db.tariffs || {};
        db.tariffs[row.id] = record;
        await recordSystemEvent(
          null,
          "tariff_updated",
          "Создатель изменил условия тарифа «" + row.name + "»",
          {
            tariffId: row.id,
            monthlyPrice: Number(row.monthly_price) || 0,
            periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
            userLimit: row.user_limit,
            analyticsLevel: row.analytics_level,
            crmEnabled: row.crm_enabled === true,
            telegramEnabled: row.telegram_enabled === true,
            maxEnabled: row.max_enabled === true,
            messengerSignalTypes: row.messenger_signal_types
          },
          null,
          user.id
        );
        return send(res, 200, record);
      } catch (error) {
        console.error("Tariff update error:", error.message);
        return send(res, 503, { error: "Не удалось сохранить тариф" });
      }
    }
    const tariffStatusMatch = u.pathname.match(/^\/api\/tariffs\/([^/]+)\/(archive|restore)$/);
    if (req.method === "POST" && tariffStatusMatch) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      const id = decodeURIComponent(tariffStatusMatch[1]),
        status = tariffStatusMatch[2] === "archive" ? "archived" : "active";
      try {
        const result = await pgStore.pool.query(
          "UPDATE tariffs SET status=$2,updated_at=NOW() WHERE id=$1 RETURNING id,status",
          [id, status]
        );
        if (!result.rowCount) return send(res, 404, { error: "Тариф не найден" });
        if (db.tariffs?.[id]) db.tariffs[id].status = status;
        await recordSystemEvent(
          null,
          status === "archived" ? "tariff_archived" : "tariff_restored",
          status === "archived" ? "Создатель архивировал тариф" : "Создатель восстановил тариф",
          { tariffId: id, tariffName: db.tariffs?.[id]?.name || id, status },
          null,
          user.id
        );
        return send(res, 200, { ok: true, id: result.rows[0].id, status: result.rows[0].status });
      } catch (error) {
        console.error("Tariff status error:", error.message);
        return send(res, 503, { error: "Не удалось изменить статус тарифа" });
      }
    }
    if (req.method === "GET" && u.pathname === "/api/public/tariffs") {
      try {
        const result = await pgStore.pool.query(
          "SELECT id,name,monthly_price,period_prices,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types FROM tariffs WHERE status='active' AND publish_on_site=TRUE ORDER BY user_limit,monthly_price,name"
        );
        return send(
          res,
          200,
          result.rows.map((row) => ({
            id: row.id,
            name: row.name,
            monthlyPrice: Number(row.monthly_price) || 0,
            periodPrices: row.period_prices || { 1: Number(row.monthly_price) || 0 },
            userLimit: row.user_limit,
            availableTemplates: row.available_templates || [],
            analyticsLevel: row.analytics_level,
            crmEnabled: row.crm_enabled === true,
            telegramEnabled: row.telegram_enabled === true,
            maxEnabled: row.max_enabled === true,
            messengerSignalTypes: row.messenger_signal_types
          }))
        );
      } catch (error) {
        console.error("Public tariff list error:", error.message);
        return send(res, 503, { error: "Не удалось загрузить тарифы" });
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createTariffsRoutes };
