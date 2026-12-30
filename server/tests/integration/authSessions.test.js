import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID, createHash } from "node:crypto";

import pool from "../../src/db.js";
import app from "../../src/app.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

describe("Authentication session lifecycle", () => {
  const email = `session-${randomUUID()}@flowforge.local`;
  const password = "FlowForgeTestPassword123!";

  let userId;
  let registrationResponse;
  let registrationCookie;

  function getCookie(response) {
    return response.headers["set-cookie"]?.[0]?.split(";")[0];
  }

  function getToken(cookie) {
    return cookie.slice(cookie.indexOf("=") + 1);
  }

  function hashToken(token) {
    return createHash("sha256").update(token).digest("hex");
  }

  async function login() {
    const response = await request(app)
      .post("/api/auth/login")
      .set("X-FlowForge-Session", "1")
      .send({ email, password });

    expect(response.status).toBe(200);
    expect(getCookie(response)).toBeDefined();

    return response;
  }

  beforeAll(async () => {
    registrationResponse = await request(app)
      .post("/api/auth/register")
      .set("X-FlowForge-Session", "1")
      .send({ email, password });

    userId = registrationResponse.body.user?.id;

    expect(registrationResponse.status).toBe(201);

    registrationCookie = getCookie(registrationResponse);

    expect(registrationCookie).toBeDefined();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE email = $1", [email]);

    await pool.end();
  });

  it("creates a persistent session during registration", async () => {
    const cookieHeader = registrationResponse.headers["set-cookie"][0];

    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Strict");
    expect(cookieHeader).toContain("Max-Age=604800");

    const token = getToken(registrationCookie);

    const result = await pool.query(
      `SELECT user_id, token_hash, expires_at, revoked_at
       FROM auth_sessions
       WHERE token_hash = $1`,
      [hashToken(token)],
    );

    expect(result.rows).toHaveLength(1);

    expect(String(result.rows[0].user_id)).toBe(String(userId));

    expect(result.rows[0].token_hash).not.toBe(token);

    expect(result.rows[0].revoked_at).toBeNull();

    expect(new Date(result.rows[0].expires_at).getTime()).toBeGreaterThan(
      Date.now(),
    );
  });

  it("restores authentication using a refresh cookie", async () => {
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("X-FlowForge-Session", "1")
      .set("Cookie", registrationCookie);

    expect(response.status).toBe(200);

    expect(String(response.body.user.id)).toBe(String(userId));

    expect(response.body.user.email).toBe(email);

    expect(response.body.accessToken).toBeDefined();

    const workflowsResponse = await request(app)
      .get("/api/workflows")
      .set("Authorization", `Bearer ${response.body.accessToken}`);

    expect(workflowsResponse.status).toBe(200);
  });

  it("rejects refresh requests without the session header", async () => {
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", registrationCookie);

    expect(response.status).toBe(403);

    expect(response.body.error.code).toBe("INVALID_SESSION_REQUEST");
  });

  it("rejects refresh requests from untrusted origins", async () => {
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("X-FlowForge-Session", "1")
      .set("Origin", "https://untrusted.example.com")
      .set("Cookie", registrationCookie);

    expect(response.status).toBe(403);
  });

  it("rejects refresh requests without a cookie", async () => {
    const response = await request(app)
      .post("/api/auth/refresh")
      .set("X-FlowForge-Session", "1");

    expect(response.status).toBe(401);

    expect(response.body.error.code).toBe("SESSION_EXPIRED");
  });

  it("creates a persistent session during login", async () => {
    const response = await login();

    expect(response.body.accessToken).toBeDefined();

    const tokenHash = hashToken(getToken(getCookie(response)));

    const result = await pool.query(
      `SELECT user_id, revoked_at
       FROM auth_sessions
       WHERE token_hash = $1`,
      [tokenHash],
    );

    expect(result.rows).toHaveLength(1);
    expect(String(result.rows[0].user_id)).toBe(String(userId));
    expect(result.rows[0].revoked_at).toBeNull();
  });

  it("rejects expired sessions", async () => {
    const loginResponse = await login();

    const cookie = getCookie(loginResponse);
    const tokenHash = hashToken(getToken(cookie));

    await pool.query(
      `UPDATE auth_sessions
       SET created_at = NOW() - INTERVAL '8 days',
           expires_at = NOW() - INTERVAL '1 day'
       WHERE token_hash = $1`,
      [tokenHash],
    );

    const response = await request(app)
      .post("/api/auth/refresh")
      .set("X-FlowForge-Session", "1")
      .set("Cookie", cookie);

    expect(response.status).toBe(401);

    expect(response.body.error.code).toBe("SESSION_EXPIRED");
  });

  it("revokes the session during logout", async () => {
    const loginResponse = await login();

    const cookie = getCookie(loginResponse);
    const tokenHash = hashToken(getToken(cookie));

    const logoutResponse = await request(app)
      .post("/api/auth/logout")
      .set("X-FlowForge-Session", "1")
      .set("Cookie", cookie);

    expect(logoutResponse.status).toBe(204);

    const result = await pool.query(
      `SELECT revoked_at
       FROM auth_sessions
       WHERE token_hash = $1`,
      [tokenHash],
    );

    expect(result.rows[0].revoked_at).not.toBeNull();

    const refreshResponse = await request(app)
      .post("/api/auth/refresh")
      .set("X-FlowForge-Session", "1")
      .set("Cookie", cookie);

    expect(refreshResponse.status).toBe(401);

    expect(refreshResponse.body.error.code).toBe("SESSION_EXPIRED");
  });
});
