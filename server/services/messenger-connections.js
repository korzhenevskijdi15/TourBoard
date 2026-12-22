"use strict";

const crypto = require("node:crypto");

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function validateProvider(provider) {
  if (!["telegram", "max"].includes(provider)) throw new Error("Unsupported messenger");
}

// Only call from an authenticated account route after checking CRM access.
async function issueLinkToken(pool, { userId, organizationId, provider }) {
  validateProvider(provider);
  const token = crypto.randomBytes(32).toString("base64url");
  const result = await pool.query(
    `INSERT INTO messenger_link_tokens(user_id,organization_id,provider,token_hash,expires_at)
     SELECT id,organization_id,$3,$4,NOW()+INTERVAL '10 minutes' FROM users
     WHERE id=$1 AND organization_id=$2 AND role IN ('admin','manager')
       AND COALESCE(payload->>'disabled','false')<>'true'
     ON CONFLICT(user_id,provider) DO UPDATE SET organization_id=EXCLUDED.organization_id,
       token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at RETURNING user_id`,
    [userId, organizationId, provider, hashToken(token)]
  );
  if (!result.rowCount) throw new Error("Account unavailable");
  return token;
}

// Only call from an authenticated provider webhook with a verified private chat.
async function consumeLinkToken(pool, { provider, token, chatId, authorize }) {
  validateProvider(provider);
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(token))) return false;
  if (!/^[1-9]\d{0,19}$/.test(String(chatId))) return false;
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await db.query(
      `DELETE FROM messenger_link_tokens t USING users u
       WHERE t.provider=$1 AND t.token_hash=$2 AND t.expires_at>NOW()
         AND u.id=t.user_id AND u.organization_id=t.organization_id
         AND u.role IN ('admin','manager') AND COALESCE(u.payload->>'disabled','false')<>'true'
       RETURNING t.user_id,t.organization_id`,
      [provider, hashToken(token)]
    );
    if (!result.rowCount) {
      await db.query("ROLLBACK");
      return false;
    }
    const row = result.rows[0];
    if (typeof authorize !== "function" || !(await authorize(row.user_id, row.organization_id))) {
      await db.query("ROLLBACK");
      return false;
    }
    // Replacing a connection removes its pending deliveries. A chat owned by another
    // account cannot be silently transferred: the unique constraint rejects it.
    await db.query("DELETE FROM messenger_connections WHERE user_id=$1 AND provider=$2", [row.user_id, provider]);
    await db.query(
      "INSERT INTO messenger_connections(user_id,organization_id,provider,chat_id,generation) VALUES($1,$2,$3,$4,$5)",
      [row.user_id, row.organization_id, provider, String(chatId), crypto.randomUUID()]
    );
    await db.query("COMMIT");
    return true;
  } catch (error) {
    await db.query("ROLLBACK");
    if (error.code === "23505") return false;
    throw error;
  } finally {
    db.release();
  }
}

async function disconnect(pool, { userId, organizationId, provider }) {
  validateProvider(provider);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const args = [userId, organizationId, provider];
    await db.query("DELETE FROM messenger_link_tokens WHERE user_id=$1 AND organization_id=$2 AND provider=$3", args);
    await db.query("DELETE FROM messenger_connections WHERE user_id=$1 AND organization_id=$2 AND provider=$3", args);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

module.exports = { issueLinkToken, consumeLinkToken, disconnect };
