"use strict";

const { isPrimaryAdmin, organizationIdForMember } = require("../services/organization-membership");

// Заказы и оплата: заказы для Создателя (подтверждение, возврат), публичный заказ тарифа, оплата Т-Банк.
// Маршруты перенесены из server.js без изменений; зависимости приходят из контекста сервера.

const crypto = require("crypto");
const { addCalendarMonths } = require("../order-provisioning");
const {
  createOrderSnapshot,
  normalizeIdempotencyKey,
  normalizeOrderEmail,
  serializeOrder
} = require("../order-service");
const { cancelPayment: cancelTbankPayment } = require("../tbank-acquiring");

const { NOT_HANDLED } = require("./not-handled");

function createOrdersRoutes(context) {
  return async function handleOrdersRoute(req, res, u, db) {
    const {
      applyConfirmedTbankRefund,
      body,
      createTbankPaymentForOrder,
      creatorNotifications,
      currentUser,
      defaultOrganization,
      issueAccountSetupToken,
      personalKeys,
      pgStore,
      processTbankNotification,
      read,
      recordAccessEvent,
      recordTariffAssignment,
      refreshTbankRefundStatus,
      requireUser,
      restoreOrganizationTariffAfterTbankRefund,
      send,
      sendAccountSetupEmail,
      suspendOrganizationAfterTbankRefund,
      tbankConfig,
      write
    } = context;
    if (req.method === "GET" && /^\/api\/creator\/orders\/[^/]+$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const orderId = decodeURIComponent(u.pathname.split("/").pop());
        await refreshTbankRefundStatus(orderId);
        const result = await pgStore.pool.query(
          "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at,paid_at,access_starts_at,access_expires_at,organization_id,payment_provider,provider_payment_id,refund_status,refund_amount,refunded_at,refund_error,updated_at FROM orders WHERE id=$1",
          [orderId]
        );
        if (!result.rowCount) return send(res, 404, { error: "Заказ не найден" });
        const history = await pgStore.pool.query(
          "SELECT id,previous_status,new_status,source,comment,actor_user_id,created_at FROM order_status_history WHERE order_id=$1 ORDER BY created_at ASC,id ASC",
          [orderId]
        );
        const row = result.rows[0];
        const admin = row.organization_id ? db.users?.[row.organization_id] : null;
        return send(res, 200, {
          order: {
            ...row,
            amount: Number(row.amount),
            period_months: Number(row.period_months),
            snapshot: row.snapshot || {},
            passwordSetupPending: !!(admin && !admin.passwordHash)
          },
          history: history.rows
        });
      } catch (error) {
        console.error("Creator order detail error:", error.message);
        return send(res, 503, { error: "Не удалось загрузить карточку заказа" });
      }
    }
    if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/refund$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      const orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]);
      const client = await pgStore.pool.connect();
      let order = null;
      try {
        await client.query("BEGIN");
        const locked = await client.query(
          "SELECT id,amount,status,organization_id,payment_provider,provider_payment_id,refund_status FROM orders WHERE id=$1 FOR UPDATE",
          [orderId]
        );
        if (!locked.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 404, { error: "Заказ не найден" });
        }
        order = locked.rows[0];
        if (order.status !== "paid" || order.payment_provider !== "tbank" || !order.provider_payment_id) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "Возврат доступен только для оплаченного заказа Т-Банка" });
        }
        if (order.refund_status === "refunded") {
          await client.query("COMMIT");
          return send(res, 200, {
            ok: true,
            alreadyRefunded: true,
            refundStatus: "refunded",
            message: "Этот заказ уже возвращён."
          });
        }
        if (["processing", "unknown"].includes(order.refund_status)) {
          await client.query("ROLLBACK");
          return send(res, 409, {
            error:
              "Результат предыдущего запроса ещё не подтверждён. Сначала проверьте статус возврата; повторять запрос нельзя."
          });
        }
        await client.query(
          "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1",
          [orderId]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("T-Bank refund preparation error:", error.message);
        return send(res, 503, { error: "Не удалось подготовить возврат" });
      } finally {
        client.release();
      }
      let refund;
      try {
        const config = tbankConfig();
        refund = await cancelTbankPayment({
          terminalKey: config.terminalKey,
          password: config.password,
          paymentId: order.provider_payment_id,
          amount: Math.round(Number(order.amount) * 100),
          apiUrl: config.apiUrl
        });
      } catch (error) {
        const state = error.ambiguous ? "unknown" : "failed",
          message = String(error.message || "Ошибка возврата").slice(0, 500);
        await pgStore.pool
          .query(
            "UPDATE orders SET refund_status=$2,refund_error=$3,updated_at=NOW() WHERE id=$1 AND refund_status='processing'",
            [orderId, state, message]
          )
          .catch((dbError) => console.error("T-Bank refund state persistence error:", dbError.message));
        console.error("T-Bank refund error:", message);
        return send(res, 502, {
          error: error.ambiguous
            ? "Т-Банк не дал однозначного ответа. Статус будет дополнительно проверен; повторять возврат нельзя."
            : "Т-Банк отклонил возврат: " + message,
          refundStatus: state
        });
      }
      if (!refund.finalized) {
        await pgStore.pool.query(
          "UPDATE orders SET refund_status='processing',refund_error=NULL,updated_at=NOW() WHERE id=$1 AND refund_status<>'refunded'",
          [orderId]
        );
        const latest = await pgStore.pool.query("SELECT refund_status FROM orders WHERE id=$1", [orderId]);
        if (latest.rows[0]?.refund_status === "refunded")
          return send(res, 200, { ok: true, refundStatus: "refunded", message: "Возврат уже подтверждён Т-Банком." });
        return send(res, 200, {
          ok: true,
          refundStatus: "processing",
          message: "Т-Банк принял запрос на возврат. Ожидаем окончательного подтверждения от банка."
        });
      }
      let finalization, refundedOrder;
      const finalize = await pgStore.pool.connect();
      try {
        await finalize.query("BEGIN");
        // snapshot, tariff_id and access_expires_at are needed to restore the tariff after the refund.
        const current = await finalize.query(
          "SELECT id,amount,status,organization_id,refund_status,snapshot,access_expires_at,tariff_id FROM orders WHERE id=$1 FOR UPDATE",
          [orderId]
        );
        if (!current.rowCount) throw new Error("Заказ не найден при сохранении возврата");
        refundedOrder = current.rows[0];
        finalization = await applyConfirmedTbankRefund(finalize, refundedOrder, "tbank_refund", user.id);
        await finalize.query("COMMIT");
      } catch (error) {
        await finalize.query("ROLLBACK").catch(() => {});
        await pgStore.pool
          .query(
            "UPDATE orders SET refund_status='unknown',refund_error=$2,updated_at=NOW() WHERE id=$1 AND refund_status='processing'",
            [orderId, String(error.message || "Ошибка сохранения результата").slice(0, 500)]
          )
          .catch(() => {});
        console.error("T-Bank refund finalization error:", error.message);
        return send(res, 503, {
          error:
            "Банк подтвердил возврат, но TourBoard не смог сохранить результат. Статус можно восстановить проверкой в Т-Банке; повторять операцию нельзя.",
          refundStatus: "unknown"
        });
      } finally {
        finalize.release();
      }
      const tariffRestored = await restoreOrganizationTariffAfterTbankRefund(refundedOrder).catch((error) => {
        console.error("Refunded tariff restoration error:", error.message);
        return false;
      });
      if (!tariffRestored)
        await suspendOrganizationAfterTbankRefund(finalization.organizationId, finalization.hasOtherActiveAccess).catch(
          (error) => console.error("Refund access suspension persistence error:", error.message)
        );
      return send(res, 200, {
        ok: true,
        refundStatus: "refunded",
        message: finalization.hasOtherActiveAccess
          ? "Возврат выполнен. Доступ сохранён: у организации есть другой действующий оплаченный заказ."
          : "Возврат выполнен. Доступ организации приостановлен."
      });
    }
    if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/refund-status$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      const orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]);
      try {
        const order = await refreshTbankRefundStatus(orderId);
        if (!order) return send(res, 404, { error: "Заказ не найден" });
        return send(res, 200, {
          ok: true,
          refundStatus: order.refund_status || "none",
          refundAmount: order.refund_amount || null,
          refundedAt: order.refunded_at || null,
          refundError: order.refund_error || null,
          providerStatus: order.provider_status || null,
          message:
            order.refund_status === "refunded"
              ? "Возврат подтверждён Т-Банком."
              : order.refund_status === "processing"
                ? "Банк обрабатывает возврат."
                : order.refund_status === "failed"
                  ? "Банк не подтвердил возврат."
                  : order.refund_error || "Статус получен из Т-Банка."
        });
      } catch (error) {
        console.error("T-Bank refund status check error:", error.message);
        return send(res, 502, { error: "Не удалось проверить статус возврата в Т-Банке" });
      }
    }
    if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/confirm$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      let client = null,
        transactionOpen = false,
        setupToken = null,
        setupEmail = "",
        emailSent = false,
        orderId = "";
      try {
        orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]);
        client = await pgStore.pool.connect();
        await client.query("BEGIN");
        transactionOpen = true;
        const locked = await client.query(
          "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,organization_id,access_starts_at,access_expires_at FROM orders WHERE id=$1 FOR UPDATE",
          [orderId]
        );
        if (!locked.rowCount) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 404, { error: "Заказ не найден" });
        }
        const order = locked.rows[0];
        if (order.status === "paid") {
          await client.query("COMMIT");
          transactionOpen = false;
          return send(res, 200, { ok: true, alreadyPaid: true, emailSent: false, message: "Заказ уже подтверждён." });
        }
        if (order.status !== "pending") {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, { error: "Подтвердить можно только заказ со статусом «Ожидает оплаты»" });
        }
        const snapshot = order.snapshot || {},
          purpose = String(snapshot.orderPurpose || ""),
          buyerEmail = String(order.buyer_email || "")
            .trim()
            .toLowerCase(),
          periodMonths = Number(order.period_months) || 1;
        const db = read();
        db.users = db.users || {};
        db.organizations = db.organizations || {};
        let admin =
          purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade"
            ? db.users?.[order.organization_id || snapshot.organizationId]
            : Object.values(db.users).find((item) => String(item.username || "").toLowerCase() === buyerEmail);
        let isNewAccount = false;
        if (admin && !isPrimaryAdmin(admin)) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 409, {
            error: "Этот Email уже используется другой учётной записью. Проверьте заказ вручную."
          });
        }
        if (!admin) {
          if (purpose === "auto_renewal" || purpose === "tariff_upgrade" || purpose === "tariff_downgrade") {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return send(res, 409, { error: "Организация для этого заказа не найдена" });
          }
          const id = "admin_" + crypto.createHash("sha256").update(order.id).digest("hex").slice(0, 24);
          const existingId = Object.values(db.users).find((item) => item.id === id);
          if (existingId && String(existingId.username || "").toLowerCase() !== buyerEmail) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return send(res, 409, { error: "Не удалось безопасно создать учётную запись для заказа" });
          }
          admin = existingId || {
            id,
            username: buyerEmail,
            role: "admin",
            managerId: null,
            adminId: null,
            organizationId: id,
            name: "Администратор",
            settings: { ...Object.fromEntries(personalKeys.map((key) => [key, ""])), name: "Администратор" },
            createdAt: new Date().toISOString()
          };
          if (!existingId) {
            db.users[id] = admin;
            isNewAccount = true;
          }
        }
        const orgId = admin.id;
        let org = db.organizations[orgId];
        if (!org) {
          if (!isNewAccount) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return send(res, 409, { error: "Для существующей учётной записи не найдена организация" });
          }
          const localPart =
            buyerEmail
              .split("@")[0]
              .replace(/[^a-zA-Z0-9а-яА-Я_-]/g, " ")
              .trim()
              .slice(0, 80) || "клиента";
          const settings = {
            ...defaultOrganization,
            companyName: "Организация " + localPart,
            logo: "",
            address: "",
            website: "",
            phone: "",
            email: buyerEmail,
            telegram: "",
            whatsapp: "",
            max: "",
            vk: "",
            welcomeText: ""
          };
          org = db.organizations[orgId] = {
            id: orgId,
            adminId: orgId,
            userLimit: null,
            tariffId: order.tariff_id,
            accessType: "paid",
            settings
          };
        }
        const processed = org.processedOrderResults || {};
        let accessStartsAt,
          accessExpiresAt,
          oldTariffId = org.tariffId || null;
        if (processed[order.id]) {
          accessStartsAt = processed[order.id].accessStartsAt;
          accessExpiresAt = processed[order.id].accessExpiresAt;
        } else {
          const now = new Date(),
            currentExpiry = new Date(org.accessExpiresAt || 0),
            hasFuturePaid =
              org.accessType === "paid" && Number.isFinite(currentExpiry.getTime()) && currentExpiry > now;
          if (purpose === "tariff_downgrade") {
            accessStartsAt = order.access_starts_at || snapshot.effectiveAt || org.accessExpiresAt;
            accessExpiresAt = order.access_expires_at || addCalendarMonths(accessStartsAt, periodMonths);
            await client.query(
              "INSERT INTO organization_tariff_changes(organization_id,previous_tariff_id,new_tariff_id,effective_at,actor_user_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organization_id) DO UPDATE SET previous_tariff_id=EXCLUDED.previous_tariff_id,new_tariff_id=EXCLUDED.new_tariff_id,effective_at=EXCLUDED.effective_at,actor_user_id=EXCLUDED.actor_user_id,created_at=NOW()",
              [
                orgId,
                snapshot.previousTariffId || oldTariffId,
                order.tariff_id,
                snapshot.effectiveAt || accessStartsAt,
                user.id
              ]
            );
          } else if (purpose === "tariff_upgrade") {
            accessStartsAt = order.access_starts_at || org.accessStartsAt || now.toISOString();
            accessExpiresAt = order.access_expires_at || org.accessExpiresAt || null;
            org.tariffId = order.tariff_id;
          } else {
            accessStartsAt = hasFuturePaid ? currentExpiry.toISOString() : now.toISOString();
            accessExpiresAt = addCalendarMonths(accessStartsAt, periodMonths);
            if (!oldTariffId || oldTariffId === order.tariff_id || purpose === "auto_renewal")
              org.tariffId = order.tariff_id;
            else if (!purpose) {
              await client.query("ROLLBACK");
              transactionOpen = false;
              return send(res, 409, {
                error: "Для действующей организации смена тарифа оформляется через раздел тарифа в личном кабинете."
              });
            }
          }
          if (purpose !== "tariff_downgrade") {
            org.accessType = "paid";
            org.accessExpiresAt = accessExpiresAt;
            org.accessStartsAt = accessStartsAt;
            org.processedOrderResults = {
              ...processed,
              [order.id]: { accessStartsAt, accessExpiresAt, tariffId: org.tariffId }
            };
          }
        }
        admin.organizationId = orgId;
        admin.adminId = null;
        if (isNewAccount) admin.username = buyerEmail;
        if (!admin.passwordHash) setupEmail = buyerEmail;
        write(db);
        await context.pendingDbWrite;
        if (!processed[order.id]) {
          if (purpose !== "tariff_downgrade") {
            if (oldTariffId !== org.tariffId)
              await recordTariffAssignment(
                orgId,
                oldTariffId,
                org.tariffId,
                user.id,
                purpose === "tariff_upgrade" ? "Подтверждена доплата за повышение тарифа" : "Подтверждён заказ",
                accessExpiresAt
              );
            await recordAccessEvent(
              orgId,
              purpose === "tariff_upgrade"
                ? "paid_tariff_upgraded"
                : purpose === "auto_renewal"
                  ? "paid_access_renewed"
                  : "paid_access_created",
              user.id,
              "Создатель подтвердил оплату заказа",
              { orderId: order.id, tariffId: org.tariffId, periodMonths, accessStartsAt, accessExpiresAt },
              "manual-order-paid:" + order.id,
              "paid"
            );
          } else {
            await client.query(
              "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'tariff_downgrade_paid',$3,$4,$5::jsonb,$6) ON CONFLICT(event_key) DO NOTHING",
              [
                crypto.randomBytes(12).toString("hex"),
                orgId,
                "Оплачен заказ на понижение тарифа",
                {
                  orderId: order.id,
                  previousTariffId: oldTariffId,
                  newTariffId: order.tariff_id,
                  effectiveAt: snapshot.effectiveAt,
                  amount: Number(order.amount)
                },
                user.id,
                JSON.stringify({
                  orderId: order.id,
                  previousTariffId: oldTariffId,
                  newTariffId: order.tariff_id,
                  effectiveAt: snapshot.effectiveAt,
                  amount: Number(order.amount)
                }),
                "tariff-downgrade-paid:" + order.id
              ]
            );
          }
        }
        if (setupEmail) setupToken = await issueAccountSetupToken(client, order.id, admin.id);
        await client.query(
          "UPDATE orders SET status='paid',paid_at=COALESCE(paid_at,NOW()),access_starts_at=$2,access_expires_at=$3,organization_id=$4,updated_at=NOW() WHERE id=$1",
          [order.id, accessStartsAt, accessExpiresAt, orgId]
        );
        await client.query(
          "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment,actor_user_id) VALUES($1,$2,'pending','paid','creator_manual',$3,$4)",
          [
            crypto.randomBytes(12).toString("hex"),
            order.id,
            purpose === "tariff_upgrade"
              ? "Создатель подтвердил доплату и применил новый тариф"
              : purpose === "tariff_downgrade"
                ? "Создатель подтвердил оплату понижения тарифа"
                : "Создатель вручную подтвердил оплату",
            user.id
          ]
        );
        await client.query(
          "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'order_paid',$3,$4,$5::jsonb,$6) ON CONFLICT(event_key) DO NOTHING",
          [
            crypto.randomBytes(12).toString("hex"),
            orgId,
            "Создатель подтвердил заказ «" + order.id + "»",
            user.id,
            JSON.stringify({
              orderId: order.id,
              buyerEmail,
              tariffId: order.tariff_id,
              amount: Number(order.amount),
              periodMonths,
              accessStartsAt,
              accessExpiresAt
            }),
            "order-paid:" + order.id
          ]
        );
        if (purpose === "auto_renewal")
          await client.query(
            "UPDATE organization_auto_renewals SET status='active',pending_order_id=NULL,next_charge_at=$2,updated_at=NOW() WHERE organization_id=$1",
            [orgId, accessExpiresAt]
          );
        await client.query("COMMIT");
        transactionOpen = false;
        if (setupToken) {
          try {
            await sendAccountSetupEmail(setupEmail, setupToken);
            emailSent = true;
          } catch (error) {
            console.error("Account setup email error:", error.code || "", error.message);
          }
        }
        return send(res, 200, {
          ok: true,
          alreadyPaid: false,
          organizationId: orgId,
          accessStartsAt,
          accessExpiresAt,
          emailSent,
          setupEmail: setupEmail || null,
          message: emailSent
            ? "Оплата подтверждена. Ссылка для создания пароля отправлена клиенту."
            : setupToken
              ? "Оплата подтверждена, но письмо не отправлено. Используйте повторную отправку ссылки из карточки заказа."
              : "Оплата подтверждена, доступ организации обновлён."
        });
      } catch (error) {
        if (client && transactionOpen) await client.query("ROLLBACK").catch(() => {});
        console.error("Manual order confirmation error:", error.message);
        return send(res, 400, { error: error.message || "Не удалось подтвердить заказ" });
      } finally {
        if (client) client.release();
      }
    }
    if (req.method === "POST" && /^\/api\/creator\/orders\/[^/]+\/resend-setup-link$/.test(u.pathname)) {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      let client = null;
      try {
        const orderId = decodeURIComponent(u.pathname.split("/").slice(-2, -1)[0]),
          db = read();
        client = await pgStore.pool.connect();
        await client.query("BEGIN");
        const result = await client.query(
          "SELECT id,buyer_email,status,organization_id FROM orders WHERE id=$1 FOR UPDATE",
          [orderId]
        );
        if (!result.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 404, { error: "Заказ не найден" });
        }
        const order = result.rows[0],
          admin = db.users?.[order.organization_id];
        if (order.status !== "paid" || !admin) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "Ссылка доступна только для оплаченного заказа с созданной организацией" });
        }
        if (admin.passwordHash) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "Клиент уже создал пароль. Повторная ссылка не требуется." });
        }
        const token = await issueAccountSetupToken(client, orderId, admin.id);
        await client.query("COMMIT");
        try {
          await sendAccountSetupEmail(order.buyer_email, token);
          return send(res, 200, {
            ok: true,
            emailSent: true,
            message: "Ссылка для создания пароля отправлена повторно."
          });
        } catch (error) {
          console.error("Account setup resend error:", error.code || "", error.message);
          return send(res, 503, { error: "Не удалось отправить письмо. Повторите попытку позже." });
        }
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        console.error("Account setup resend error:", error.message);
        return send(res, 503, { error: "Не удалось повторно отправить ссылку" });
      } finally {
        if (client) client.release();
      }
    }
    if (req.method === "GET" && u.pathname === "/api/creator/orders") {
      const user = requireUser(req, res);
      if (!user) return;
      if (user.role !== "creator") return send(res, 403, { error: "Доступно только Создателю" });
      try {
        const status = String(u.searchParams.get("status") || "").trim(),
          query = String(u.searchParams.get("q") || "")
            .trim()
            .slice(0, 200);
        const from = String(u.searchParams.get("from") || "").trim(),
          to = String(u.searchParams.get("to") || "").trim();
        const validDate = (value) =>
          !value ||
          (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
            !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
            new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value);
        if (!validDate(from) || !validDate(to)) return send(res, 400, { error: "Укажите корректный период фильтра" });
        if (from && to && from > to) return send(res, 400, { error: "Начало периода не может быть позже окончания" });
        const allowedStatuses = ["pending", "paid", "failed", "cancelled"];
        if (status && !allowedStatuses.includes(status)) return send(res, 400, { error: "Неизвестный статус заказа" });
        const conditions = [],
          params = [];
        if (status) {
          params.push(status);
          conditions.push("status=$" + params.length);
        }
        if (query) {
          params.push("%" + query + "%");
          conditions.push(
            "(id ILIKE $" +
              params.length +
              " OR buyer_email ILIKE $" +
              params.length +
              " OR COALESCE(snapshot->>'tariffName','') ILIKE $" +
              params.length +
              ")"
          );
        }
        if (from) {
          params.push(from);
          conditions.push("created_at >= $" + params.length + "::date");
        }
        if (to) {
          params.push(to);
          conditions.push("created_at < ($" + params.length + "::date + INTERVAL '1 day')");
        }
        const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
        const page = Math.max(1, Math.min(100000, Number.parseInt(u.searchParams.get("page") || "1", 10) || 1)),
          pageSize = 50,
          offset = (page - 1) * pageSize;
        const countResult = await pgStore.pool.query("SELECT COUNT(*)::int AS total FROM orders" + where, params);
        const ordersResult = await pgStore.pool.query(
          "SELECT id,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at,paid_at,access_starts_at,access_expires_at,organization_id,payment_provider,refund_status,refund_amount,refunded_at FROM orders" +
            where +
            " ORDER BY created_at DESC,id DESC LIMIT $" +
            (params.length + 1) +
            " OFFSET $" +
            (params.length + 2),
          [...params, pageSize, offset]
        );
        return send(res, 200, {
          orders: ordersResult.rows.map((row) => ({
            ...row,
            amount: Number(row.amount),
            period_months: Number(row.period_months),
            snapshot: row.snapshot || {}
          })),
          total: countResult.rows[0]?.total || 0,
          page,
          pageSize,
          statuses: allowedStatuses
        });
      } catch (error) {
        console.error("Creator orders list error:", error.message);
        return send(res, 503, { error: "Не удалось загрузить список заказов" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/payments/tbank/notification") {
      try {
        const notification = await body(req);
        await processTbankNotification(notification);
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("OK");
      } catch (error) {
        console.error("T-Bank notification error:", error.message);
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("ERROR");
      }
    }
    const publicOrderPaymentMatch = u.pathname.match(/^\/api\/orders\/([^/]+)\/payment$/);
    if (req.method === "POST" && publicOrderPaymentMatch) {
      try {
        const orderId = decodeURIComponent(publicOrderPaymentMatch[1]);
        const order = await pgStore.pool.query("SELECT id,organization_id,snapshot FROM orders WHERE id=$1", [orderId]);
        if (!order.rowCount) return send(res, 404, { error: "Заказ не найден" });
        if (order.rows[0].organization_id || order.rows[0].snapshot?.orderPurpose)
          return send(res, 403, { error: "Этот заказ оплачивается из личного кабинета организации" });
        const payment = await createTbankPaymentForOrder(orderId);
        return send(res, 200, {
          ok: true,
          paymentUrl: payment.paymentUrl,
          paymentId: payment.paymentId,
          reused: payment.reused
        });
      } catch (error) {
        console.error("Public T-Bank payment init error:", error.message);
        return send(res, error.statusCode || 503, { error: error.message || "Не удалось начать оплату" });
      }
    }
    const adminOrderPaymentMatch = u.pathname.match(/^\/api\/organization\/orders\/([^/]+)\/payment$/);
    if (req.method === "POST" && adminOrderPaymentMatch) {
      const user = currentUser(req);
      if (!user) return send(res, 401, { error: "Требуется авторизация" });
      if (user.role !== "admin") return send(res, 403, { error: "Доступно только администратору" });
      try {
        const orderId = decodeURIComponent(adminOrderPaymentMatch[1]);
        const order = await pgStore.pool.query("SELECT id,organization_id,snapshot FROM orders WHERE id=$1", [orderId]);
        if (
          !order.rowCount ||
          order.rows[0].organization_id !== organizationIdForMember(user) ||
          !["tariff_upgrade", "tariff_downgrade"].includes(String(order.rows[0].snapshot?.orderPurpose || ""))
        )
          return send(res, 404, { error: "Заказ на смену тарифа не найден" });
        const payment = await createTbankPaymentForOrder(orderId);
        return send(res, 200, {
          ok: true,
          paymentUrl: payment.paymentUrl,
          paymentId: payment.paymentId,
          reused: payment.reused
        });
      } catch (error) {
        console.error("Organization T-Bank payment init error:", error.message);
        return send(res, error.statusCode || 503, { error: error.message || "Не удалось начать оплату" });
      }
    }
    const orderPaymentStatusMatch = u.pathname.match(/^\/api\/orders\/([^/]+)\/status$/);
    if (req.method === "GET" && orderPaymentStatusMatch) {
      try {
        const orderId = decodeURIComponent(orderPaymentStatusMatch[1]);
        const result = await pgStore.pool.query(
          "SELECT id,status,amount,buyer_email,snapshot,organization_id,paid_at FROM orders WHERE id=$1",
          [orderId]
        );
        if (!result.rowCount) return send(res, 404, { error: "Заказ не найден" });
        const order = result.rows[0];
        return send(res, 200, {
          id: order.id,
          status: order.status,
          amount: Number(order.amount),
          tariffName: order.snapshot?.tariffName || "",
          paidAt: order.paid_at || null,
          organizationCreated: !!order.organization_id
        });
      } catch (error) {
        console.error("Order payment status error:", error.message);
        return send(res, 503, { error: "Не удалось проверить статус заказа" });
      }
    }
    if (req.method === "POST" && u.pathname === "/api/orders") {
      let client = null,
        transactionOpen = false;
      try {
        const input = await body(req),
          buyerEmail = normalizeOrderEmail(input.email),
          idempotencyKey = normalizeIdempotencyKey(req.headers["idempotency-key"] || input.idempotencyKey),
          tariffId = String(input.tariffId || "").trim(),
          periodMonths = Number(input.periodMonths || 1);
        if (!tariffId || tariffId.length > 100) return send(res, 400, { error: "Выберите тариф" });
        if (![1, 3, 6, 12].includes(periodMonths))
          return send(res, 400, { error: "Выберите период 1, 3, 6 или 12 месяцев" });
        client = await pgStore.pool.connect();
        await client.query("BEGIN");
        transactionOpen = true;
        const existing = await client.query(
          "SELECT id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at FROM orders WHERE idempotency_key=$1",
          [idempotencyKey]
        );
        if (existing.rowCount) {
          const row = existing.rows[0];
          if (row.buyer_email !== buyerEmail || row.tariff_id !== tariffId || row.period_months !== periodMonths) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return send(res, 409, { error: "Этот ключ запроса уже использован для другого заказа" });
          }
          await client.query("COMMIT");
          transactionOpen = false;
          return send(res, 200, serializeOrder(row));
        }
        const tariffResult = await client.query(
          "SELECT id,name,monthly_price,period_prices,user_limit,available_templates,analytics_level FROM tariffs WHERE id=$1 AND status='active' AND publish_on_site=TRUE FOR SHARE",
          [tariffId]
        );
        if (!tariffResult.rowCount) {
          await client.query("ROLLBACK");
          transactionOpen = false;
          return send(res, 404, { error: "Опубликованный активный тариф не найден" });
        }
        const tariffRow = tariffResult.rows[0],
          tariff = {
            id: tariffRow.id,
            name: tariffRow.name,
            monthlyPrice: Number(tariffRow.monthly_price),
            periodPrices: tariffRow.period_prices || { 1: Number(tariffRow.monthly_price) },
            userLimit: tariffRow.user_limit,
            availableTemplates: tariffRow.available_templates || [],
            analyticsLevel: tariffRow.analytics_level
          };
        const createdAt = new Date().toISOString(),
          snapshot = createOrderSnapshot(tariff, periodMonths, createdAt),
          orderId = "order_" + crypto.randomBytes(12).toString("hex");
        const inserted = await client.query(
          "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot) VALUES($1,$2,$3,$4,$5,'one_time',$6,'pending',$7::jsonb) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at",
          [orderId, idempotencyKey, buyerEmail, tariffId, periodMonths, snapshot.amount, JSON.stringify(snapshot)]
        );
        if (!inserted.rowCount) {
          const duplicate = await client.query(
            "SELECT id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,status,snapshot,created_at FROM orders WHERE idempotency_key=$1",
            [idempotencyKey]
          );
          const row = duplicate.rows[0];
          if (
            !row ||
            row.buyer_email !== buyerEmail ||
            row.tariff_id !== tariffId ||
            row.period_months !== periodMonths
          ) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return send(res, 409, { error: "Этот ключ запроса уже использован для другого заказа" });
          }
          await client.query("COMMIT");
          transactionOpen = false;
          return send(res, 200, serializeOrder(row));
        }
        const order = inserted.rows[0];
        await client.query(
          "INSERT INTO order_status_history(id,order_id,previous_status,new_status,source,comment) VALUES($1,$2,NULL,$3,$4,$5)",
          [crypto.randomBytes(12).toString("hex"), order.id, order.status, "checkout", "Заказ создан"]
        );
        await client.query(
          "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,NULL,'order_created',$2,NULL,$3::jsonb,$4) ON CONFLICT(event_key) DO NOTHING",
          [
            crypto.randomBytes(12).toString("hex"),
            "Клиент оформил заказ на тариф «" + tariff.name + "» на " + periodMonths + " мес.",
            {
              orderId: order.id,
              buyerEmail,
              tariffId,
              tariffName: tariff.name,
              amount: snapshot.amount,
              periodMonths,
              paymentType: "one_time"
            },
            "order-created:" + order.id
          ]
        );
        await client.query("COMMIT");
        transactionOpen = false;
        try {
          await creatorNotifications?.enqueue("new_order", {
            organizationId: null,
            organizationName: "Заказ " + order.id,
            details: { orderId: order.id, buyerEmail, tariffName: tariff.name, periodMonths, amount: snapshot.amount },
            eventKey: "new-order:" + order.id
          });
        } catch (noticeError) {
          console.error("Creator new order notification error:", noticeError.message);
        }
        return send(res, 201, serializeOrder(order));
      } catch (error) {
        if (client && transactionOpen) await client.query("ROLLBACK").catch(() => {});
        if (
          error.message === "Укажите корректный Email" ||
          error.message === "Для создания заказа передайте корректный ключ Idempotency-Key" ||
          error.message === "Заказ доступен только для тарифа с положительной стоимостью"
        )
          return send(res, 400, { error: error.message });
        console.error("Order creation error:", error.message);
        return send(res, 503, { error: "Не удалось оформить заказ" });
      } finally {
        if (client) client.release();
      }
    }
    return NOT_HANDLED;
  };
}

module.exports = { createOrdersRoutes };
