import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  registerUser: vi.fn(),
  loginUser: vi.fn(),
}));

vi.mock("../services/authService.js", () => {
  class AuthServiceError extends Error {
    constructor(message, statusCode, code) {
      super(message);
      this.name = "AuthServiceError";
      this.statusCode = statusCode;
      this.code = code;
    }
  }

  return {
    registerUser: mocks.registerUser,
    loginUser: mocks.loginUser,
    AuthServiceError,
  };
});

import app from "../app.js";
import { AuthServiceError } from "../services/authService.js";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/auth/register", () => {
  it("registers a user and returns an access token", async () => {
    mocks.registerUser.mockResolvedValueOnce({
      user: {
        id: "1",
        email: "test@example.com",
      },
      accessToken: "test-access-token",
    });

    const response = await request(app).post("/api/auth/register").send({
      email: "test@example.com",
      password: "StrongPassword123!",
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      user: {
        id: "1",
        email: "test@example.com",
      },
      accessToken: "test-access-token",
    });
    expect(response.body.user).not.toHaveProperty("password_hash");

    expect(mocks.registerUser).toHaveBeenCalledWith({
      email: "test@example.com",
      password: "StrongPassword123!",
    });
  });

  it("returns the service error when the email already exists", async () => {
    mocks.registerUser.mockRejectedValueOnce(
      new AuthServiceError(
        "An account with this email already exists",
        409,
        "EMAIL_ALREADY_EXISTS",
      ),
    );

    const response = await request(app).post("/api/auth/register").send({
      email: "existing@example.com",
      password: "StrongPassword123!",
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("EMAIL_ALREADY_EXISTS");
  });
});

describe("POST /api/auth/login", () => {
  it("authenticates a user and returns an access token", async () => {
    mocks.loginUser.mockResolvedValueOnce({
      user: {
        id: "1",
        email: "test@example.com",
      },
      accessToken: "test-access-token",
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "test@example.com",
      password: "StrongPassword123!",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: {
        id: "1",
        email: "test@example.com",
      },
      accessToken: "test-access-token",
    });

    expect(mocks.loginUser).toHaveBeenCalledWith({
      email: "test@example.com",
      password: "StrongPassword123!",
    });
  });

  it("returns 401 when credentials are invalid", async () => {
    mocks.loginUser.mockRejectedValueOnce(
      new AuthServiceError(
        "Invalid email or password",
        401,
        "INVALID_CREDENTIALS",
      ),
    );

    const response = await request(app).post("/api/auth/login").send({
      email: "test@example.com",
      password: "WrongPassword123!",
    });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_CREDENTIALS");
  });
});
