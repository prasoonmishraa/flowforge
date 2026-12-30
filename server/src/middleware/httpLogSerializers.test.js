import { describe, it, expect } from "vitest";
import { httpLogSerializers } from "./httpLogSerializers.js";

describe("HTTP log serializers", () => {
  it("retains request metadata without exposing sensitive information", () => {
    const result = httpLogSerializers.req({
      id: "request-123",
      method: "POST",
      url: "/api/auth/login?token=sensitive-token",
      headers: {
        authorization: "Bearer sensitive-token",
        cookie: "session=secret-session",
      },
      body: {
        email: "test@example.com",
        password: "secret-password",
      },
    });

    expect(result).toEqual({
      id: "request-123",
      method: "POST",
      url: "/api/auth/login",
    });
  });

  it("retains the response status without exposing response headers", () => {
    const result = httpLogSerializers.res({
      statusCode: 200,
      headers: {
        "set-cookie": "session=secret-session",
      },
    });

    expect(result).toEqual({
      statusCode: 200,
    });
  });

  it("does not expose sensitive error details", () => {
    const result = httpLogSerializers.err({
      type: "Error",
      message: "Sensitive database information",
      stack: "Internal stack trace",
      body: "Sensitive request body",
    });

    expect(result).toEqual({
      type: "Error",
    });
  });
});
