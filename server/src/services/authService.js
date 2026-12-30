import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import pool from "../db.js";

const BCRYPT_ROUNDS = 12;
const ACCESS_TOKEN_EXPIRY = "15m";
const JWT_ISSUER = "flowforge";
const JWT_AUDIENCE = "flowforge-api";

export class AuthServiceError extends Error {
  constructor(message, statusCode, code) {
    super(message);
    this.name = "AuthServiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;

  if (!secret || new TextEncoder().encode(secret).length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 bytes");
  }

  return new TextEncoder().encode(secret);
}

function validatePasswordLength(password) {
  if (Buffer.byteLength(password, "utf8") > 72) {
    throw new AuthServiceError(
      "Password must not exceed 72 UTF-8 bytes",
      400,
      "PASSWORD_TOO_LONG",
    );
  }
}

export async function createAccessToken(user) {
  return new SignJWT({ email: user.email })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(user.id))
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_EXPIRY)
    .sign(getJwtSecret());
}

export async function registerUser({ email, password }) {
  validatePasswordLength(password);

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let result;

  try {
    result = await pool.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id, email, created_at`,
      [email, passwordHash],
    );
  } catch (error) {
    if (
      error.code === "23505" &&
      error.constraint === "users_email_lower_unique_idx"
    ) {
      throw new AuthServiceError(
        "An account with this email already exists",
        409,
        "EMAIL_ALREADY_EXISTS",
      );
    }

    throw error;
  }

  const user = result.rows[0];
  const accessToken = await createAccessToken(user);

  return { user, accessToken };
}

export async function loginUser({ email, password }) {
  validatePasswordLength(password);

  const result = await pool.query(
    `SELECT id, email, password_hash, created_at
     FROM users
     WHERE LOWER(email) = LOWER($1)`,
    [email],
  );

  const user = result.rows[0];

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new AuthServiceError(
      "Invalid email or password",
      401,
      "INVALID_CREDENTIALS",
    );
  }

  const accessToken = await createAccessToken(user);

  return {
    user: {
      id: user.id,
      email: user.email,
      created_at: user.created_at,
    },
    accessToken,
  };
}
