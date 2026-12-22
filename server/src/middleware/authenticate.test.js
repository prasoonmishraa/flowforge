import { describe, it, expect, beforeEach } from "vitest";
import { SignJWT } from "jose";

import { authenticate } from "./authenticate.js";

const secret = new TextEncoder().encode(
  "flowforge-test-secret-with-at-least-32-bytes",
);

async function createToken(overrides = {}) {
  return new SignJWT({
    email: "test@example.com",
    ...overrides,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("101")
    .setIssuer("flowforge")
    .setAudience("flowforge-api")
    .setExpirationTime("5m")
    .sign(secret);
}

function createResponse() {
  return {};
}

function createNext() {
  const calls = [];

  const next = (error) => {
    calls.push(error);
  };

  next.calls = calls;
  return next;
}

describe("authenticate middleware", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "flowforge-test-secret-with-at-least-32-bytes";
  });

  it("rejects requests without an authorization header", async () => {
    const req = { headers: {} };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0]).toMatchObject({
      statusCode: 401,
      code: "UNAUTHORIZED",
    });
    expect(req.user).toBeUndefined();
  });

  it("rejects a non-Bearer authorization header", async () => {
    const req = {
      headers: {
        authorization: "Basic abc123",
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0].statusCode).toBe(401);
  });

  it("rejects an empty Bearer token", async () => {
    const req = {
      headers: {
        authorization: "Bearer ",
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0].statusCode).toBe(401);
  });

  it("attaches the verified user identity", async () => {
    const token = await createToken();

    const req = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(req.user).toEqual({
      id: "101",
      email: "test@example.com",
    });
    expect(next.calls).toEqual([undefined]);
  });

  it("rejects an invalid token", async () => {
    const req = {
      headers: {
        authorization: "Bearer invalid.token.value",
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0].statusCode).toBe(401);
    expect(req.user).toBeUndefined();
  });

  it("rejects a token signed with another secret", async () => {
    const token = await new SignJWT({
      email: "test@example.com",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("101")
      .setIssuer("flowforge")
      .setAudience("flowforge-api")
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("another-secret-that-is-long-enough"));

    const req = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0].statusCode).toBe(401);
  });

  it("rejects a token with an unexpected issuer", async () => {
    const token = await new SignJWT({
      email: "test@example.com",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("101")
      .setIssuer("another-service")
      .setAudience("flowforge-api")
      .setExpirationTime("5m")
      .sign(secret);

    const req = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0].statusCode).toBe(401);
  });

  it("rejects a token without a valid user ID", async () => {
    const token = await new SignJWT({
      email: "test@example.com",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("not-a-user-id")
      .setIssuer("flowforge")
      .setAudience("flowforge-api")
      .setExpirationTime("5m")
      .sign(secret);

    const req = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0].statusCode).toBe(401);
  });

  it("reports missing JWT configuration as a server error", async () => {
    delete process.env.JWT_SECRET;

    const req = {
      headers: {
        authorization: "Bearer some-token",
      },
    };
    const next = createNext();

    await authenticate(req, createResponse(), next);

    expect(next.calls[0]).toBeInstanceOf(Error);
    expect(next.calls[0].statusCode).toBeUndefined();
  });
});
