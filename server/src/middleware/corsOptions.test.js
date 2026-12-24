import { describe, it, expect } from "vitest";

import { createCorsOptions } from "./corsOptions.js";

function checkOrigin(options, origin) {
  return new Promise((resolve, reject) => {
    options.origin(origin, (error, allowed) => {
      if (error) return reject(error);
      resolve(allowed);
    });
  });
}

describe("CORS configuration", () => {
  it("allows the local React development origin by default", async () => {
    const options = createCorsOptions({
      NODE_ENV: "development",
    });

    await expect(checkOrigin(options, "http://localhost:5173")).resolves.toBe(
      true,
    );
  });

  it("allows configured production origins", async () => {
    const options = createCorsOptions({
      NODE_ENV: "production",
      CORS_ORIGINS: "https://flowforge.example.com",
    });

    await expect(
      checkOrigin(options, "https://flowforge.example.com"),
    ).resolves.toBe(true);
  });

  it("rejects origins not in the allowlist", async () => {
    const options = createCorsOptions({
      NODE_ENV: "production",
      CORS_ORIGINS: "https://flowforge.example.com",
    });

    await expect(
      checkOrigin(options, "https://untrusted.example.com"),
    ).resolves.toBe(false);
  });

  it("rejects all browser origins when production allowlist is unset", async () => {
    const options = createCorsOptions({
      NODE_ENV: "production",
    });

    await expect(
      checkOrigin(options, "https://untrusted.example.com"),
    ).resolves.toBe(false);
  });

  it("allows requests without an Origin header", async () => {
    const options = createCorsOptions({
      NODE_ENV: "production",
    });

    await expect(checkOrigin(options, undefined)).resolves.toBe(true);
  });
});
