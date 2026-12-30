import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

vi.mock("../db.js", () => ({
  default: {
    query: vi.fn(),
  },
}));

import pool from "../db.js";

import {
  createSession,
  getSessionUser,
  revokeSession,
  SESSION_TTL_SECONDS,
} from "./authSessionService.js";

const refreshToken = "a".repeat(64);

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("createSession", () => {
  it("creates a session with a securely generated refresh token", async () => {
    pool.query.mockResolvedValueOnce({ rowCount: 1 });

    const token = await createSession("1");

    expect(token).toMatch(/^[a-f0-9]{64}$/);

    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO auth_sessions"),
      ["1", hashToken(token), SESSION_TTL_SECONDS],
    );
  });

  it("generates a different token for each session", async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });

    const firstToken = await createSession("1");
    const secondToken = await createSession("1");

    expect(firstToken).not.toBe(secondToken);
  });
});

describe("getSessionUser", () => {
  it("returns the user associated with a valid session", async () => {
    const user = {
      id: "1",
      email: "test@example.com",
    };

    pool.query.mockResolvedValueOnce({
      rows: [user],
    });

    const result = await getSessionUser(refreshToken);

    expect(result).toEqual(user);

    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining("INNER JOIN users"),
      [hashToken(refreshToken)],
    );
  });

  it("returns null when no active session exists", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [],
    });

    const result = await getSessionUser(refreshToken);

    expect(result).toBeNull();
  });

  it("checks expiration and revocation when validating a session", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [],
    });

    await getSessionUser(refreshToken);

    const [query] = pool.query.mock.calls[0];

    expect(query).toContain("revoked_at IS NULL");
    expect(query).toContain("expires_at > NOW()");
  });

  it.each([undefined, null, "", "invalid-token", 123])(
    "rejects an invalid refresh token: %s",
    async (token) => {
      const result = await getSessionUser(token);

      expect(result).toBeNull();
      expect(pool.query).not.toHaveBeenCalled();
    },
  );
});

describe("revokeSession", () => {
  it("revokes an active session", async () => {
    pool.query.mockResolvedValueOnce({
      rowCount: 1,
    });

    const result = await revokeSession(refreshToken);

    expect(result).toBe(true);

    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining("SET revoked_at = NOW()"),
      [hashToken(refreshToken)],
    );
  });

  it("returns false when no active session exists", async () => {
    pool.query.mockResolvedValueOnce({
      rowCount: 0,
    });

    const result = await revokeSession(refreshToken);

    expect(result).toBe(false);
  });

  it("rejects invalid tokens without querying PostgreSQL", async () => {
    const result = await revokeSession("invalid-token");

    expect(result).toBe(false);
    expect(pool.query).not.toHaveBeenCalled();
  });
});
