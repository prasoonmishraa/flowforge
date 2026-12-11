import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db.js", () => ({
  default: {
    query: vi.fn(),
  },
}));

import pool from "../db.js";
import { processExecutionSteps } from "./processExecutionSteps.js";

describe("processExecutionSteps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
            position: 1,
            status: "pending",
          },
          {
            id: "2",
            name: "Generate Thumbnail",
            step_type: "thumbnail",
            config: { width: 1280, height: 720 },
            position: 2,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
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

    expect(pool.query.mock.calls[1][1]).toEqual(["1", "42", "worker-token"]);

    expect(pool.query.mock.calls[3][1]).toEqual(["2", "42", "worker-token"]);

    expect(pool.query.mock.calls[2][0]).toContain("SET status = 'completed'");

    expect(pool.query.mock.calls[4][0]).toContain("SET status = 'completed'");
  });

  it("stops processing when a step handler fails", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "1",
            name: "Unknown Step",
            step_type: "unknown-test-type",
            config: {},
            position: 1,
            status: "pending",
          },
          {
            id: "2",
            name: "Generate Thumbnail",
            step_type: "thumbnail",
            config: {},
            position: 2,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow("No handler registered for step type: unknown-test-type");

    expect(pool.query).toHaveBeenCalledTimes(3);

    expect(pool.query.mock.calls[2][0]).toContain("SET status = 'failed'");

    expect(pool.query.mock.calls[2][1][0]).toBe(
      "No handler registered for step type: unknown-test-type",
    );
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
            position: 2,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1 })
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

    expect(pool.query.mock.calls[1][1]).toEqual(["2", "42", "worker-token"]);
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
            position: 1,
            status: "pending",
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 0 });

    const controller = new AbortController();

    await expect(
      processExecutionSteps("42", "worker-token", controller.signal),
    ).rejects.toThrow(
      "Cannot start step 1: step is not eligible to run or execution lease was lost",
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
});
