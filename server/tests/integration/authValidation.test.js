import { describe, it, expect } from "vitest";
import request from "supertest";

import app from "../../src/app.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error("Integration tests must use flowforge_test");
}

describe("Authentication input validation", () => {
  it("rejects an invalid registration email", async () => {
    const response = await request(app).post("/api/auth/register").send({
      email: "invalid-email",
      password: "valid-test-password",
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a missing registration password", async () => {
    const response = await request(app).post("/api/auth/register").send({
      email: "test@example.com",
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a non-string login password", async () => {
    const response = await request(app).post("/api/auth/login").send({
      email: "test@example.com",
      password: 12345678,
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects an empty login request", async () => {
    const response = await request(app).post("/api/auth/login").send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });
});
