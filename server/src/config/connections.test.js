import { describe, it, expect } from "vitest";

import { createPostgresOptions, createRedisOptions } from "./connections.js";

describe("PostgreSQL connection configuration", () => {
  it("supports local PostgreSQL without TLS", () => {
    const options = createPostgresOptions({
      DB_HOST: "localhost",
      DB_PORT: "5432",
      DB_NAME: "flowforge_test",
    });

    expect(options.host).toBe("localhost");
    expect(options.port).toBe(5432);
    expect(options.ssl).toBeUndefined();
    expect(options.max).toBe(10);
  });

  it("enables verified TLS for cloud PostgreSQL", () => {
    const certificate = "test-ca-certificate";

    const options = createPostgresOptions({
      DB_HOST: "database.example.com",
      DB_SSL: "true",
      DB_SSL_CA_BASE64: Buffer.from(certificate).toString("base64"),
      DB_POOL_MAX: "3",
    });

    expect(options.ssl).toEqual({
      rejectUnauthorized: true,
      ca: certificate,
    });

    expect(options.max).toBe(3);
  });

  it("rejects TLS configuration without a CA certificate", () => {
    expect(() =>
      createPostgresOptions({
        DB_SSL: "true",
      }),
    ).toThrow("DB_SSL_CA_BASE64 is required");
  });
});

describe("Redis connection configuration", () => {
  it("supports local Redis without authentication or TLS", () => {
    const options = createRedisOptions({
      REDIS_HOST: "localhost",
      REDIS_PORT: "6379",
    });

    expect(options).toEqual({
      host: "localhost",
      port: 6379,
    });
  });

  it("supports authenticated cloud connections with verified TLS", () => {
    const options = createRedisOptions({
      REDIS_HOST: "redis.example.com",
      REDIS_PORT: "12345",
      REDIS_USERNAME: "default",
      REDIS_PASSWORD: "test-password",
      REDIS_TLS: "true",
    });

    expect(options).toEqual({
      host: "redis.example.com",
      port: 12345,
      username: "default",
      password: "test-password",
      tls: {
        servername: "redis.example.com",
        rejectUnauthorized: true,
      },
    });
  });

  it("supports a custom Redis CA certificate", () => {
    const certificate = "test-redis-certificate";

    const options = createRedisOptions({
      REDIS_HOST: "redis.example.com",
      REDIS_TLS: "true",
      REDIS_CA_BASE64: Buffer.from(certificate).toString("base64"),
    });

    expect(options.tls.ca).toBe(certificate);
  });
});
