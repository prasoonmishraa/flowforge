import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../../src/app.js";

describe("Authentication rate limiting", () => {
  it.each([
    { path: "/api/auth/login", limit: 10 },
    { path: "/api/auth/register", limit: 5 },
  ])("enforces the rate limit for $path", async ({ path, limit }) => {
    for (let attempt = 0; attempt < limit; attempt++) {
      const response = await request(app)
        .post(path)
        .set("Content-Type", "application/json")
        .send('{"email":');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_JSON");
    }

    const response = await request(app)
      .post(path)
      .set("Content-Type", "application/json")
      .send('{"email":');

    expect(response.status).toBe(429);

    expect(response.body.error.code).toBe("RATE_LIMIT_EXCEEDED");

    expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
    expect(response.headers["x-request-id"]).toBeTruthy();

    const healthResponse = await request(app).get("/api/health");

    expect(healthResponse.status).toBe(200);
  });
});
