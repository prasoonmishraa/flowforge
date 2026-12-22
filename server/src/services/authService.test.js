import { describe, it, expect, vi, beforeEach } from "vitest";

import bcrypt from "bcryptjs";
import { jwtVerify } from "jose";

const { queryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

vi.mock("../db.js", () => ({
  default: {
    query: queryMock,
  },
}));

import { registerUser, loginUser, AuthServiceError } from "./authService.js";

describe("Authentication service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.JWT_SECRET = "flowforge-test-secret-with-at-least-32-bytes";
  });

  describe("registerUser", () => {
    it("registers a user with a hashed password and returns a JWT", async () => {
      queryMock.mockImplementation(async (sql, values) => {
        const passwordHash = values[1];

        expect(await bcrypt.compare("StrongPassword123", passwordHash)).toBe(
          true,
        );

        return {
          rows: [
            {
              id: "101",
              email: "test@example.com",
              created_at: new Date().toISOString(),
            },
          ],
        };
      });

      const result = await registerUser({
        email: "test@example.com",
        password: "StrongPassword123",
      });

      expect(result.user.id).toBe("101");
      expect(result.user.email).toBe("test@example.com");
      expect(result.user.password_hash).toBeUndefined();
      expect(result.accessToken).toBeTypeOf("string");

      expect(queryMock).toHaveBeenCalledOnce();
      expect(queryMock.mock.calls[0][0]).toContain("INSERT INTO users");

      const { payload } = await jwtVerify(
        result.accessToken,
        new TextEncoder().encode(process.env.JWT_SECRET),
        {
          issuer: "flowforge",
          audience: "flowforge-api",
        },
      );

      expect(payload.sub).toBe("101");
      expect(payload.email).toBe("test@example.com");
    });

    it("rejects duplicate email registration", async () => {
      const databaseError = new Error("Duplicate email");

      databaseError.code = "23505";
      databaseError.constraint = "users_email_lower_unique_idx";

      queryMock.mockRejectedValueOnce(databaseError);

      await expect(
        registerUser({
          email: "test@example.com",
          password: "StrongPassword123",
        }),
      ).rejects.toMatchObject({
        name: "AuthServiceError",
        statusCode: 409,
        code: "EMAIL_ALREADY_EXISTS",
      });
    });

    it("rejects passwords exceeding 72 UTF-8 bytes", async () => {
      const password = "a".repeat(71) + "é";

      await expect(
        registerUser({
          email: "test@example.com",
          password,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: "PASSWORD_TOO_LONG",
      });

      expect(queryMock).not.toHaveBeenCalled();
    });

    it("does not expose database password hashes in the response", async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            id: "102",
            email: "safe@example.com",
            created_at: new Date().toISOString(),
          },
        ],
      });

      const result = await registerUser({
        email: "safe@example.com",
        password: "StrongPassword123",
      });

      expect(result.user).not.toHaveProperty("password_hash");
      expect(result.user).not.toHaveProperty("password");
    });
  });

  describe("loginUser", () => {
    it("authenticates a user with valid credentials", async () => {
      const passwordHash = await bcrypt.hash("StrongPassword123", 4);

      queryMock.mockResolvedValueOnce({
        rows: [
          {
            id: "201",
            email: "login@example.com",
            password_hash: passwordHash,
            created_at: new Date().toISOString(),
          },
        ],
      });

      const result = await loginUser({
        email: "login@example.com",
        password: "StrongPassword123",
      });

      expect(result.user.id).toBe("201");
      expect(result.user.email).toBe("login@example.com");
      expect(result.user.password_hash).toBeUndefined();
      expect(result.accessToken).toBeTypeOf("string");
    });

    it("rejects an incorrect password", async () => {
      const passwordHash = await bcrypt.hash("CorrectPassword123", 4);

      queryMock.mockResolvedValueOnce({
        rows: [
          {
            id: "202",
            email: "login@example.com",
            password_hash: passwordHash,
            created_at: new Date().toISOString(),
          },
        ],
      });

      await expect(
        loginUser({
          email: "login@example.com",
          password: "WrongPassword123",
        }),
      ).rejects.toMatchObject({
        name: "AuthServiceError",
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
      });
    });

    it("rejects an email that does not exist", async () => {
      queryMock.mockResolvedValueOnce({
        rows: [],
      });

      await expect(
        loginUser({
          email: "unknown@example.com",
          password: "StrongPassword123",
        }),
      ).rejects.toMatchObject({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
      });
    });

    it("rejects passwords exceeding 72 UTF-8 bytes", async () => {
      const password = "a".repeat(71) + "é";

      await expect(
        loginUser({
          email: "login@example.com",
          password,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: "PASSWORD_TOO_LONG",
      });

      expect(queryMock).not.toHaveBeenCalled();
    });
  });

  describe("AuthServiceError", () => {
    it("creates an authentication error with status and code", () => {
      const error = new AuthServiceError(
        "Invalid credentials",
        401,
        "INVALID_CREDENTIALS",
      );

      expect(error.message).toBe("Invalid credentials");
      expect(error.statusCode).toBe(401);
      expect(error.code).toBe("INVALID_CREDENTIALS");
    });
  });
});
