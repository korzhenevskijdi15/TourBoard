"use strict";

const crypto = require("node:crypto");
const { collectionMailbox } = require("../mail");
const { isPrimaryAdmin, organizationIdForMember } = require("./organization-membership");
const { NO_LOGIN, NO_COLLECTION, SUBJECTS, trialActivationEmail } = require("../trial-activation-emails");

const INTERVAL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TYPES = [NO_LOGIN, NO_COLLECTION];
const MIGRATION = "037_trial_activation_reminders.sql";
const hash = (token) => crypto.createHash("sha256").update(token).digest("hex");
const lower = (value) =>
  String(value || "")
    .trim()
    .toLowerCase();

function createTrialActivationService({
  pool,
  read,
  issueAccountSetupToken,
  resetMailTransport,
  mailFrom,
  recordSystemEvent,
  now = Date.now,
  logger = console
}) {
  // Created BEFORE sending the original password email. No backfill on startup,
  // even when an older trial owner later explicitly resends their setup link.
  async function enroll(organizationId, email) {
    if (!collectionMailbox(lower(email))) return;
    await pool.query(
      `INSERT INTO trial_activation_state(organization_id,user_id,recipient,registered_at)
       SELECT r.organization_id,u.id,r.normalized_email,r.first_trial_at
       FROM trial_registry r JOIN organizations o ON o.id=r.organization_id
       JOIN users u ON u.id=o.admin_id AND u.id=o.id AND u.role='admin'
       JOIN schema_migrations m ON m.version=$3 AND r.first_trial_at>=m.applied_at
       WHERE r.organization_id=$1 AND r.normalized_email=$2 AND r.payload->>'source'='public_site'
         AND o.payload->>'accessType'='trial'
       ON CONFLICT(organization_id) DO NOTHING`,
      [organizationId, lower(email), MIGRATION]
    );
  }

  // Start the two timers once, only after SMTP accepts the first setup email.
  // A later resend cannot reset the clock or create more deliveries.
  async function accessSent(organizationId, email) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const time = new Date(now()).toISOString();
      const result = await client.query(
        `UPDATE trial_activation_state SET access_sent_at=$3
         WHERE organization_id=$1 AND recipient=$2 AND access_sent_at IS NULL
         RETURNING access_sent_at`,
        [organizationId, lower(email), time]
      );
      if (result.rowCount) {
        for (const [type, delay] of [
          [NO_LOGIN, 20 * 60 * 1000],
          [NO_COLLECTION, DAY_MS]
        ]) {
          await client.query(
            `INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for,payload)
             VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(dedupe_key) DO NOTHING`,
            [
              crypto.randomUUID(),
              "trial-activation:" + organizationId + ":" + type,
              organizationId,
              lower(email),
              type,
              new Date(new Date(result.rows[0].access_sent_at).getTime() + delay).toISOString(),
              JSON.stringify({ subject: SUBJECTS[type] })
            ]
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function markLogin(user) {
    const organizationId = organizationIdForMember(user);
    if (!organizationId || read().organizations?.[organizationId]?.accessType !== "trial") return;
    await pool.query(
      `UPDATE trial_activation_state SET first_login_at=COALESCE(first_login_at,$2)
       WHERE organization_id=$1 AND first_login_at IS NULL`,
      [organizationId, new Date(now()).toISOString()]
    );
  }

  async function stateFor(client, organizationId, lock = false) {
    const result = await client.query(
      `SELECT t.*,u.role AS owner_role,u.payload AS owner_payload,o.payload AS org_payload,
        EXISTS(SELECT 1 FROM collections c WHERE c.organization_id=t.organization_id) AS has_collection
       FROM trial_activation_state t JOIN users u ON u.id=t.user_id
       JOIN organizations o ON o.id=t.organization_id
       WHERE t.organization_id=$1` + (lock ? " FOR UPDATE OF t" : ""),
      [organizationId]
    );
    return result.rows[0] || null;
  }

  // Eligibility is evaluated from durable markers AND current account state
  // immediately before SMTP. No credentials or raw tokens are kept in deliveries.
  function eligibility(item, state) {
    if (!state || !state.access_sent_at || state.opted_out_at)
      return { status: "cancelled", reason: "Пробный доступ не подтверждён или напоминания отключены" };
    const db = read(),
      owner = db.users?.[state.user_id],
      org = db.organizations?.[state.organization_id];
    const validOrg = (value) =>
      value?.accessType === "trial" &&
      Number.isFinite(new Date(value.accessExpiresAt || "").getTime()) &&
      new Date(value.accessExpiresAt).getTime() > now() &&
      !(value.accessSuspensionMode === "immediate" && value.accessSuspendedImmediatelyAt);
    if (
      !collectionMailbox(item.recipient) ||
      !isPrimaryAdmin(owner) ||
      owner.disabled ||
      state.owner_role !== "admin" ||
      state.owner_payload?.disabled ||
      lower(owner.username) !== lower(item.recipient) ||
      lower(state.owner_payload?.username) !== lower(item.recipient) ||
      lower(state.recipient) !== lower(item.recipient) ||
      !validOrg(org) ||
      !validOrg(state.org_payload)
    )
      return {
        status: "cancelled",
        reason: "Тестовый доступ закончился, приостановлен или изменились данные аккаунта"
      };
    const elapsed = now() - new Date(state.access_sent_at).getTime();
    if (item.notification_type === NO_LOGIN) {
      if (elapsed < 20 * 60 * 1000) return { status: "pending", reason: null };
      if (state.first_login_at) return { status: "skipped", reason: "Пользователь уже вошёл в личный кабинет" };
      // Never send both reminders at once after a long server outage.
      if (elapsed >= DAY_MS) return { status: "skipped", reason: "Окно первого напоминания прошло" };
    } else {
      if (elapsed < DAY_MS) return { status: "pending", reason: null };
      if (state.first_collection_at || state.has_collection)
        return { status: "skipped", reason: "В организации уже была сохранена подборка" };
      if (elapsed >= 2 * DAY_MS) return { status: "skipped", reason: "Окно второго напоминания прошло" };
    }
    return { status: "eligible", needsPassword: !owner.passwordHash && !state.owner_payload?.passwordHash };
  }

  async function finish(id, status, reason = null) {
    await pool.query(
      `UPDATE notification_deliveries SET status=$2,last_error=$3,
       sent_at=CASE WHEN $2='sent' THEN NOW() ELSE sent_at END,updated_at=NOW()
       WHERE id=$1 AND status='sending'`,
      [id, status, reason]
    );
  }

  async function prepare(item) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize with setup-link issuance and password completion. The
      // reminder never invalidates the first email's still-valid link.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["account-setup:" + item.organization_id]);
      const state = await stateFor(client, item.organization_id, true);
      const decision = eligibility(item, state);
      if (decision.status !== "eligible") {
        await client.query("COMMIT");
        return decision;
      }
      let setupToken = null;
      if (decision.needsPassword)
        setupToken = await issueAccountSetupToken(client, null, state.user_id, { preserveExisting: true });
      const optOutToken = crypto.randomBytes(32).toString("base64url");
      await client.query("INSERT INTO trial_activation_opt_out_tokens(token_hash,organization_id) VALUES($1,$2)", [
        hash(optOutToken),
        item.organization_id
      ]);
      await client.query("COMMIT");
      return { status: "eligible", setupToken, optOutToken };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function cancelPendingForOptOut(token) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(String(token || ""))) return false;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `UPDATE trial_activation_state t SET opted_out_at=COALESCE(t.opted_out_at,NOW())
         FROM trial_activation_opt_out_tokens k WHERE k.token_hash=$1 AND k.organization_id=t.organization_id
         RETURNING t.organization_id`,
        [hash(token)]
      );
      if (result.rowCount)
        await client.query(
          `UPDATE notification_deliveries SET status='cancelled',last_error='Пользователь отключил напоминания',updated_at=NOW()
           WHERE organization_id=$1 AND notification_type=ANY($2::text[]) AND status='pending'`,
          [result.rows[0].organization_id, TYPES]
        );
      await client.query("COMMIT");
      return !!result.rowCount;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function deliverPending() {
    // At-most-once: do not automatically resend even if SMTP delivery was uncertain.
    await pool.query(
      `UPDATE notification_deliveries SET status='unknown',last_error='Результат SMTP неизвестен; повтор напоминания отключён',updated_at=NOW()
       WHERE notification_type=ANY($1::text[]) AND status='sending' AND updated_at<NOW()-INTERVAL '30 minutes'`,
      [TYPES]
    );
    const due = await pool.query(
      `SELECT id FROM notification_deliveries WHERE notification_type=ANY($1::text[])
       AND status='pending' AND scheduled_for<=$2 ORDER BY scheduled_for,id LIMIT 50`,
      [TYPES, new Date(now()).toISOString()]
    );
    for (const row of due.rows) {
      const claimed = await pool.query(
        `UPDATE notification_deliveries SET status='sending',updated_at=NOW()
         WHERE id=$1 AND status='pending' AND scheduled_for<=$2 RETURNING *`,
        [row.id, new Date(now()).toISOString()]
      );
      if (!claimed.rowCount) continue;
      const item = claimed.rows[0];
      let smtpAttempted = false;
      try {
        const prepared = await prepare(item);
        if (prepared.status !== "eligible") {
          await finish(item.id, prepared.status, prepared.reason);
          continue;
        }
        // Re-read after preparing the email; a login, first collection,
        // access cancellation or opt-out may have happened in the meantime.
        const transport = resetMailTransport("info"),
          from = mailFrom("info");
        const decision = eligibility(item, await stateFor(pool, item.organization_id));
        if (decision.status !== "eligible") {
          await finish(item.id, decision.status, decision.reason);
          continue;
        }
        const notice = trialActivationEmail(item.notification_type, {
          setupToken: decision.needsPassword ? prepared.setupToken : null,
          optOutToken: prepared.optOutToken
        });
        // If a password was somehow removed concurrently, do not send a
        // misleading button. Account setup does not normally remove passwords.
        if (decision.needsPassword && !prepared.setupToken) {
          await finish(item.id, "cancelled", "Состояние пароля изменилось до отправки");
          continue;
        }
        const marked = await pool.query(
          "UPDATE notification_deliveries SET attempts=attempts+1,updated_at=NOW() WHERE id=$1 AND status='sending' RETURNING id",
          [item.id]
        );
        if (!marked.rowCount) continue;
        // Last check after the delivery mark; skip without attempting SMTP.
        const latest = eligibility(item, await stateFor(pool, item.organization_id));
        if (latest.status !== "eligible" || latest.needsPassword !== decision.needsPassword) {
          await finish(
            item.id,
            latest.status === "eligible" ? "cancelled" : latest.status,
            latest.reason || "Состояние пароля изменилось до отправки"
          );
          continue;
        }
        smtpAttempted = true;
        const info = await transport.sendMail({ from, to: { address: item.recipient }, ...notice });
        await finish(item.id, "sent");
        if (recordSystemEvent)
          await recordSystemEvent(
            item.organization_id,
            "trial_activation_email_sent",
            "Отправлено напоминание о начале работы в пробном периоде",
            { deliveryId: item.id, notificationType: item.notification_type, messageId: info.messageId },
            "trial-activation-sent:" + item.id
          );
      } catch (error) {
        const status = smtpAttempted ? "unknown" : "failed";
        await finish(
          item.id,
          status,
          smtpAttempted ? "Результат SMTP неизвестен; повтор напоминания отключён" : "Не удалось подготовить письмо"
        );
        // No raw setup/opt-out links in logs or in Creator's delivery history.
        logger.error("Trial activation reminder failed:", item.notification_type, error.code || error.name || "Error");
      }
    }
  }

  return { enroll, accessSent, markLogin, cancelPendingForOptOut, deliverPending };
}

module.exports = { createTrialActivationService, INTERVAL_MS };
