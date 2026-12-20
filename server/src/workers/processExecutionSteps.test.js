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
  initialDelayMs: 0,
  backoffMultiplier: 2,
  maxDelayMs: 10000,
};

const retryHandler = vi.fn();

registerStepHandler("retry-idempotency-test", retryHandler);

function createStep(overrides = {}) {
  return {
    id: "1",
    name: "Test Step",
    step_type: "retry-idempotency-test",
    config: {},
    retry_policy: { ...defaultRetryPolicy },
    position: 1,
    status: "pending",
    attempts: 0,
    last_error: null,
    ...overrides,
  };
}

function createHarness({
  steps = [],
  dependencies = [],
  failCompletion = false,
} = {}) {
  const state = steps.map((step) => ({ ...step }));
  const calls = [];

  pool.query.mockImplementation(async (query, values = []) => {
    calls.push({ query, values });

    if (query.includes("FROM execution_step_dependencies")) {
      return { rows: dependencies, rowCount: dependencies.length };
    }

    if (
      query.includes("FROM execution_steps") &&
      query.includes("last_error") &&
      !query.includes("config")
    ) {
      return {
        rows: state.map((step) => ({
          id: step.id,
          name: step.name,
          status: step.status,
          attempts: step.attempts,
          last_error: step.last_error,
        })),
        rowCount: state.length,
      };
    }

    if (query.includes("FROM execution_steps")) {
      return {
        rows: state.map((step) => ({ ...step })),
        rowCount: state.length,
      };
    }

    if (query.includes("SET status = 'running'")) {
      const step = state.find((item) => item.id === values[0]);

      if (
        !step ||
        !["pending", "failed"].includes(step.status) ||
        step.attempts >= values[3]
      ) {
        return { rows: [], rowCount: 0 };
      }

      step.status = "running";
      step.attempts += 1;
      step.last_error = null;

      return {
        rows: [{ id: step.id, attempts: step.attempts }],
        rowCount: 1,
      };
    }

    if (query.includes("SET status = 'completed'")) {
      if (failCompletion) {
        throw new Error("Database unavailable");
      }

      const step = state.find((item) => item.id === values[1]);

      if (!step || step.status !== "running") {
        return { rows: [], rowCount: 0 };
      }

      step.status = "completed";

      return {
        rows: [{ id: step.id }],
        rowCount: 1,
      };
    }

    if (query.includes("SET status = 'failed'")) {
      const step = state.find((item) => item.id === values[1]);

      if (!step || step.status !== "running") {
        return { rows: [], rowCount: 0 };
      }

      step.status = "failed";
      step.last_error = values[0];

      return {
        rows: [{ id: step.id }],
        rowCount: 1,
      };
    }

    if (query.includes("SET status = 'skipped'")) {
      const step = state.find((item) => item.id === values[0]);

      if (!step || step.status !== "pending") {
        return { rows: [], rowCount: 0 };
      }

      step.status = "skipped";
      step.last_error = "Skipped because a dependency did not complete";

      return {
        rows: [{ id: step.id }],
        rowCount: 1,
      };
    }

    throw new Error(`Unexpected SQL in test: ${query}`);
  });

  return { state, calls };
}

describe("processExecutionSteps", () => {
  beforeEach(() => {
    pool.query.mockReset();
    retryHandler.mockReset();
  });

  it("executes independent steps sequentially and persists their results", async () => {
    const { state, calls } = createHarness({
      steps: [
        createStep({
          id: "1",
          name: "Compress Video",
          step_type: "compress",
          config: { quality: "high" },
          position: 1,
        }),
        createStep({
          id: "2",
          name: "Generate Thumbnail",
          step_type: "thumbnail",
          config: { width: 1280, height: 720 },
          position: 2,
        }),
      ],
    });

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
      skippedSteps: 0,
      failedSteps: [],
      status: "completed",
    });

    expect(state.map((step) => step.status)).toEqual([
      "completed",
      "completed",
    ]);

    expect(
      calls.some(({ query }) =>
        query.includes("FROM execution_step_dependencies"),
      ),
    ).toBe(true);

    expect(
      calls.filter(({ query }) => query.includes("SET status = 'running'")),
    ).toHaveLength(2);

    expect(
      calls.filter(({ query }) => query.includes("SET status = 'completed'")),
    ).toHaveLength(2);
  });

  it("rejects an unknown step type before starting that step", async () => {
    const { state, calls } = createHarness({
      steps: [
        createStep({
          id: "1",
          step_type: "unknown-test-type",
        }),
      ],
    });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("No handler registered for step type: unknown-test-type");

    expect(state[0].status).toBe("pending");

    expect(
      calls.some(({ query }) => query.includes("SET status = 'running'")),
    ).toBe(false);
  });

  it("does not rerun completed steps when processing is retried", async () => {
    const { state, calls } = createHarness({
      steps: [
        createStep({
          id: "1",
          status: "completed",
          attempts: 1,
        }),
        createStep({
          id: "2",
          step_type: "thumbnail",
          position: 2,
        }),
      ],
    });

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
      skippedSteps: 0,
      failedSteps: [],
      status: "completed",
    });

    expect(state[0].attempts).toBe(1);
    expect(state[0].status).toBe("completed");
    expect(state[1].status).toBe("completed");

    const startedIds = calls
      .filter(({ query }) => query.includes("SET status = 'running'"))
      .map(({ values }) => values[0]);

    expect(startedIds).toEqual(["2"]);
  });

  it("rejects processing when the worker loses its lease", async () => {
    const { state } = createHarness({
      steps: [createStep()],
    });

    pool.query.mockImplementation(async (query) => {
      const sql = query.trim().toUpperCase();

      if (sql.includes("EXECUTION_STEP_DEPENDENCIES")) {
        return { rows: [] };
      }

      if (
        sql.startsWith("UPDATE EXECUTION_STEPS") &&
        sql.includes("SET STATUS = 'RUNNING'")
      ) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.startsWith("SELECT") && sql.includes("EXECUTION_STEPS")) {
        return { rows: [state[0]] };
      }

      throw new Error(`Unexpected SQL: ${query}`);
    });
    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow(
      "Cannot start step 1: step is not eligible to run, retry limit reached, or execution lease was lost",
    );

    expect(state[0].status).toBe("pending");
  });

  it("handles executions with no steps", async () => {
    createHarness();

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
      skippedSteps: 0,
      failedSteps: [],
      status: "completed",
    });
  });

  it("retries a failed step and preserves its idempotency key", async () => {
    retryHandler
      .mockRejectedValueOnce(new Error("Temporary failure 1"))
      .mockRejectedValueOnce(new Error("Temporary failure 2"))
      .mockResolvedValueOnce({
        message: "Step succeeded",
      });

    const { state } = createHarness({
      steps: [
        createStep({
          id: "99",
          config: { value: "test" },
        }),
      ],
    });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(result.status).toBe("completed");
    expect(result.completedSteps).toBe(1);
    expect(result.failedSteps).toEqual([]);

    expect(retryHandler).toHaveBeenCalledTimes(3);

    const calls = retryHandler.mock.calls;

    expect(calls.map(([args]) => args.attempt)).toEqual([1, 2, 3]);

    expect(calls.map(([args]) => args.idempotencyKey)).toEqual([
      "flowforge:execution:42:step:99",
      "flowforge:execution:42:step:99",
      "flowforge:execution:42:step:99",
    ]);

    expect(calls[0][0].config).toEqual({ value: "test" });
    expect(state[0].attempts).toBe(3);
    expect(state[0].status).toBe("completed");
  });

  it("does not rerun a successful handler when result persistence fails", async () => {
    retryHandler.mockResolvedValueOnce({
      message: "Handler succeeded",
    });

    const { calls } = createHarness({
      steps: [
        createStep({
          id: "100",
        }),
      ],
      failCompletion: true,
    });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("Database unavailable");

    expect(retryHandler).toHaveBeenCalledOnce();

    expect(
      calls.some(({ query }) => query.includes("SET status = 'failed'")),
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

    createHarness({
      steps: [
        createStep({
          id: "101",
          retry_policy: {
            maxAttempts: 3,
            initialDelayMs: 10000,
            backoffMultiplier: 2,
            maxDelayMs: 30000,
          },
        }),
      ],
    });

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("Execution cancelled");

    expect(retryHandler).toHaveBeenCalledOnce();
  });

  it("runs a dependent step only after its prerequisite completes", async () => {
    const { state } = createHarness({
      steps: [
        createStep({
          id: "1",
          name: "Prerequisite",
          position: 1,
        }),
        createStep({
          id: "2",
          name: "Dependent",
          position: 2,
        }),
      ],
      dependencies: [
        {
          step_id: "2",
          depends_on_step_id: "1",
        },
      ],
    });

    const executionOrder = [];

    retryHandler.mockImplementation(async ({ stepExecutionId }) => {
      executionOrder.push(stepExecutionId);
      return { success: true };
    });

    const controller = new AbortController();

    await processExecutionSteps("42", "worker-token", controller.signal);

    expect(executionOrder).toEqual(["1", "2"]);
    expect(state.map((step) => step.status)).toEqual([
      "completed",
      "completed",
    ]);
  });

  it("skips dependent steps when a prerequisite exhausts its retries", async () => {
    retryHandler.mockRejectedValue(new Error("Permanent failure"));

    const { state } = createHarness({
      steps: [
        createStep({
          id: "1",
          retry_policy: {
            ...defaultRetryPolicy,
            maxAttempts: 1,
          },
        }),
        createStep({
          id: "2",
          position: 2,
        }),
      ],
      dependencies: [
        {
          step_id: "2",
          depends_on_step_id: "1",
        },
      ],
    });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(state.map((step) => step.status)).toEqual(["failed", "skipped"]);

    expect(result.status).toBe("failed");
    expect(result.completedSteps).toBe(0);
    expect(result.skippedSteps).toBe(1);
    expect(result.failedSteps).toHaveLength(1);
    expect(result.failedSteps[0].stepId).toBe("1");
  });

  it("continues an independent branch after another branch fails", async () => {
    retryHandler.mockRejectedValue(new Error("Branch failed"));

    const { state } = createHarness({
      steps: [
        createStep({
          id: "1",
          retry_policy: {
            ...defaultRetryPolicy,
            maxAttempts: 1,
          },
        }),
        createStep({
          id: "2",
          position: 2,
        }),
      ],
    });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(state.map((step) => step.status)).toEqual(["failed", "failed"]);

    expect(result.status).toBe("failed");
    expect(result.failedSteps).toHaveLength(2);
  });

  it("rejects a cyclic dependency graph before executing steps", async () => {
    const { state } = createHarness({
      steps: [createStep({ id: "1" }), createStep({ id: "2", position: 2 })],
      dependencies: [
        { step_id: "1", depends_on_step_id: "2" },
        { step_id: "2", depends_on_step_id: "1" },
      ],
    });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("Workflow contains a dependency cycle");

    expect(state.every((step) => step.status === "pending")).toBe(true);
  });
  it("retries a timed-out step and completes when a later attempt succeeds", async () => {
    const timeoutHandler = vi
      .fn()
      .mockImplementationOnce(
        ({ signal }) =>
          new Promise((resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          }),
      )
      .mockResolvedValueOnce({ success: true });

    registerStepHandler("timeout-retry-test", timeoutHandler);

    const { state } = createHarness({
      steps: [
        createStep({
          id: "102",
          step_type: "timeout-retry-test",
          retry_policy: {
            ...defaultRetryPolicy,
            maxAttempts: 2,
            initialDelayMs: 0,
            timeoutMs: 20,
          },
        }),
      ],
    });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(timeoutHandler).toHaveBeenCalledTimes(2);
    expect(timeoutHandler.mock.calls.map(([args]) => args.attempt)).toEqual([
      1, 2,
    ]);

    expect(timeoutHandler.mock.calls[0][0].signal.aborted).toBe(true);
    expect(state[0].attempts).toBe(2);
    expect(state[0].status).toBe("completed");
    expect(result.status).toBe("completed");
  });
  it("marks a step failed when its timeout exhausts the retry limit", async () => {
    const timeoutHandler = vi.fn(
      ({ signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );

    registerStepHandler("timeout-exhaustion-test", timeoutHandler);

    const { state } = createHarness({
      steps: [
        createStep({
          id: "103",
          step_type: "timeout-exhaustion-test",
          retry_policy: {
            ...defaultRetryPolicy,
            maxAttempts: 1,
            initialDelayMs: 0,
            timeoutMs: 20,
          },
        }),
      ],
    });

    const controller = new AbortController();

    const result = await processExecutionSteps(
      "42",
      "worker-token",
      controller.signal,
    );

    expect(timeoutHandler).toHaveBeenCalledOnce();
    expect(timeoutHandler.mock.calls[0][0].signal.aborted).toBe(true);

    expect(state[0].attempts).toBe(1);
    expect(state[0].status).toBe("failed");
    expect(state[0].last_error).toContain("timed out");

    expect(result.status).toBe("failed");
    expect(result.failedSteps).toHaveLength(1);
    expect(result.failedSteps[0].stepId).toBe("103");
  });
});
