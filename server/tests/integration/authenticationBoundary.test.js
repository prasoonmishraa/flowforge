import { describe, it, expect } from "vitest";
import request from "supertest";

import app from "../../src/app.js";

describe("API authentication boundary", () => {
  it("rejects workflow requests without an access token", async () => {
    const response = await request(app).get("/api/workflows");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("keeps the health endpoint public", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
  });
});
