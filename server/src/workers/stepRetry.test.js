import { describe, it, expect, vi, afterEach } from "vitest";
import { calculateRetryDelay, waitForRetryDelay } from "./stepRetry.js";

describe("calculateRetryDelay", () => {
  const retryPolicy = {
    maxAttempts: 3,
    initialDelayMs: 1000,
    backoffMultiplier: 2,
    maxDelayMs: 10000,
  };

  it("calculates exponential retry delays", () => {
    expect(calculateRetryDelay(retryPolicy, 1)).toBe(1000);
    expect(calculateRetryDelay(retryPolicy, 2)).toBe(2000);
    expect(calculateRetryDelay(retryPolicy, 3)).toBe(4000);
  });

  it("does not exceed the maximum delay", () => {
    expect(calculateRetryDelay(retryPolicy, 5)).toBe(10000);
  });

  it("supports a zero initial delay", () => {
    expect(calculateRetryDelay({ ...retryPolicy, initialDelayMs: 0 }, 1)).toBe(
      0,
    );
  });
});

describe("waitForRetryDelay", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves after the requested delay", async () => {
    vi.useFakeTimers();

    const controller = new AbortController();
    const promise = waitForRetryDelay(1000, controller.signal);

    await vi.advanceTimersByTimeAsync(1000);

    await expect(promise).resolves.toBeUndefined();
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("Execution cancelled"));

    await expect(waitForRetryDelay(1000, controller.signal)).rejects.toThrow(
      "Execution cancelled",
    );
  });

  it("interrupts an active retry delay when aborted", async () => {
    vi.useFakeTimers();

    const controller = new AbortController();
    const promise = waitForRetryDelay(5000, controller.signal);

    controller.abort(new Error("Execution cancelled"));

    await expect(promise).rejects.toThrow("Execution cancelled");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves immediately for a zero delay", async () => {
    const controller = new AbortController();

    await expect(
      waitForRetryDelay(0, controller.signal),
    ).resolves.toBeUndefined();
  });
});
