import { createHash, randomBytes } from "node:crypto";
import pool from "../db.js";

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function isValidToken(token) {
  return typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
}

export async function createSession(userId) {
  const refreshToken = randomBytes(32).toString("hex");
  const tokenHash = hashToken(refreshToken);

  await pool.query(
    `INSERT INTO auth_sessions (
       user_id,
       token_hash,
       expires_at
     )
     VALUES (
       $1,
       $2,
       NOW() + ($3::integer * INTERVAL '1 second')
     )`,
    [userId, tokenHash, SESSION_TTL_SECONDS],
  );

  return refreshToken;
}

export async function getSessionUser(refreshToken) {
  if (!isValidToken(refreshToken)) {
    return null;
  }

  const tokenHash = hashToken(refreshToken);

  const result = await pool.query(
    `SELECT
   users.id,
   users.email,
   users.created_at
     FROM auth_sessions
     INNER JOIN users
       ON users.id = auth_sessions.user_id
     WHERE auth_sessions.token_hash = $1
       AND auth_sessions.revoked_at IS NULL
       AND auth_sessions.expires_at > NOW()`,
    [tokenHash],
  );

  return result.rows[0] ?? null;
}

export async function revokeSession(refreshToken) {
  if (!isValidToken(refreshToken)) {
    return false;
  }

  const tokenHash = hashToken(refreshToken);

  const result = await pool.query(
    `UPDATE auth_sessions
     SET revoked_at = NOW()
     WHERE token_hash = $1
       AND revoked_at IS NULL`,
    [tokenHash],
  );

  return result.rowCount > 0;
}
