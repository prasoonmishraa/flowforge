import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db.js", () => ({
  default: {
    query: vi.fn(),
  },
}));

import pool from "../db.js";
import { processExecutionSteps } from "./processExecutionSteps.js";
import { registerStepHandler } from "./stepHandlers.js";

const defaultRetryPolicy = {
  maxAttempts: 3,
  initialDelayMs: 1000,
  backoffMultiplier: 2,
  maxDelayMs: 10000,
};

const retryHandler = vi.fn();

registerStepHandler("retry-idempotency-test", retryHandler);

describe("processExecutionSteps", () => {
  beforeEach(() => {
    pool.query.mockReset();
    retryHandler.mockReset();
  });

  it("executes steps sequentially and persists their results", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "1",
            name: "Compress Video",
            step_type: "compress",
            config: { quality: "high" },
            retry_policy: defaultRetryPolicy,
            position: 1,
            status: "pending",
          },
          {
            id: "2",
            name: "Generate Thumbnail",
            step_type: "thumbnail",
            config: { width: 1280, height: 720 },
            retry_policy: defaultRetryPolicy,
            position: 2,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "1", attempts: 1 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "2", attempts: 1 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(result).toEqual({
      executionId: "42",
      totalSteps: 2,
      completedSteps: 2,
    });

    expect(pool.query).toHaveBeenCalledTimes(5);

    expect(pool.query.mock.calls[0][0]).toContain("ORDER BY position");

    expect(pool.query.mock.calls[1][1]).toEqual([
      "1",
      "42",
      "worker-token",
      defaultRetryPolicy.maxAttempts,
    ]);

    expect(pool.query.mock.calls[2][0]).toContain("SET status = 'completed'");

    expect(pool.query.mock.calls[3][1]).toEqual([
      "2",
      "42",
      "worker-token",
      defaultRetryPolicy.maxAttempts,
    ]);

    expect(pool.query.mock.calls[4][0]).toContain("SET status = 'completed'");
  });

  it("rejects an unknown step type before starting the step", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [
        {
          id: "1",
          name: "Unknown Step",
          step_type: "unknown-test-type",
          config: {},
          retry_policy: defaultRetryPolicy,
          position: 1,
          status: "pending",
        },
        {
          id: "2",
          name: "Generate Thumbnail",
          step_type: "thumbnail",
          config: {},
          retry_policy: defaultRetryPolicy,
          position: 2,
          status: "pending",
        },
      ],
    });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("No handler registered for step type: unknown-test-type");

    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("skips completed steps when processing is retried", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "1",
            name: "Compress Video",
            step_type: "compress",
            config: {},
            position: 1,
            status: "completed",
          },
          {
            id: "2",
            name: "Generate Thumbnail",
            step_type: "thumbnail",
            config: {},
            retry_policy: defaultRetryPolicy,
            position: 2,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "2", attempts: 1 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(result).toEqual({
      executionId: "42",
      totalSteps: 2,
      completedSteps: 2,
    });

    expect(pool.query).toHaveBeenCalledTimes(3);

    expect(pool.query.mock.calls[1][1]).toEqual([
      "2",
      "42",
      "worker-token",
      defaultRetryPolicy.maxAttempts,
    ]);
  });

  it("rejects processing when the worker loses its lease", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "1",
            name: "Compress Video",
            step_type: "compress",
            config: {},
            retry_policy: defaultRetryPolicy,
            position: 1,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow(
      "Cannot start step 1: step is not eligible to run, retry limit reached, or execution lease was lost",
    );

    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  it("handles executions with no steps", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [],
    });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(result).toEqual({
      executionId: "42",
      totalSteps: 0,
      completedSteps: 0,
    });

    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("retries a failed step and preserves its idempotency key", async () => {
    retryHandler
      .mockRejectedValueOnce(new Error("Temporary failure 1"))
      .mockRejectedValueOnce(new Error("Temporary failure 2"))
      .mockResolvedValueOnce({
        message: "Step succeeded",
      });

    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "99",
            name: "Retryable Step",
            step_type: "retry-idempotency-test",
            config: { value: "test" },
            retry_policy: {
              maxAttempts: 3,
              initialDelayMs: 0,
              backoffMultiplier: 2,
              maxDelayMs: 0,
            },
            position: 1,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "99", attempts: 1 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "99", attempts: 2 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "99", attempts: 3 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(result).toEqual({
      executionId: "42",
      totalSteps: 1,
      completedSteps: 1,
    });

    expect(retryHandler).toHaveBeenCalledTimes(3);

    const calls = retryHandler.mock.calls;

    expect(calls.map(([args]) => args.attempt)).toEqual([1, 2, 3]);

    const idempotencyKeys = calls.map(([args]) => args.idempotencyKey);

    expect(idempotencyKeys).toEqual([
      "flowforge:execution:42:step:99",
      "flowforge:execution:42:step:99",
      "flowforge:execution:42:step:99",
    ]);

    expect(calls[0][0].config).toEqual({ value: "test" });

    expect(pool.query).toHaveBeenCalledTimes(7);

    expect(pool.query.mock.calls[6][0]).toContain("SET status = 'completed'");
  });

  it("does not rerun a successful handler when result persistence fails", async () => {
    const persistenceError = new Error("Database unavailable");

    retryHandler.mockResolvedValueOnce({
      message: "Handler succeeded",
    });

    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "100",
            name: "Persistence Test Step",
            step_type: "retry-idempotency-test",
            config: {},
            retry_policy: {
              maxAttempts: 3,
              initialDelayMs: 0,
              backoffMultiplier: 2,
              maxDelayMs: 0,
            },
            position: 1,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "100", attempts: 1 }],
      })
      .mockRejectedValueOnce(persistenceError);

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("Database unavailable");

    expect(retryHandler).toHaveBeenCalledOnce();
    expect(pool.query).toHaveBeenCalledTimes(3);

    expect(pool.query.mock.calls[2][0]).toContain("SET status = 'completed'");

    expect(
      pool.query.mock.calls.some(([query]) =>
        query.includes("SET status = 'failed'"),
      ),
    ).toBe(false);
  });

  it("interrupts the retry delay when execution is cancelled", async () => {
    const controller = new AbortController();
    const cancellationError = new Error("Execution cancelled");

    retryHandler.mockImplementationOnce(async () => {
      setTimeout(() => {
        controller.abort(cancellationError);
      }, 20);

      throw new Error("Temporary handler failure");
    });

    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "101",
            name: "Cancellable Step",
            step_type: "retry-idempotency-test",
            config: {},
            retry_policy: {
              maxAttempts: 3,
              initialDelayMs: 10000,
              backoffMultiplier: 2,
              maxDelayMs: 30000,
            },
            position: 1,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "101", attempts: 1 }],
      })
      .mockResolvedValueOnce({ rowCount: 1 });

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("Execution cancelled");

    expect(retryHandler).toHaveBeenCalledOnce();
    expect(pool.query).toHaveBeenCalledTimes(3);
  });
});
