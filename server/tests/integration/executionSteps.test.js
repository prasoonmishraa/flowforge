import { afterAll, beforeAll, describe, expect, it } from "vitest";

import pool from "../../src/db.js";
import { processExecutionSteps } from "../../src/workers/processExecutionSteps.js";
import { registerStepHandler } from "../../src/workers/stepHandlers.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

registerStepHandler("integration-failure", async () => {
  throw new Error("Simulated integration step failure");
});

describe("DAG execution step processing", () => {
  let workflowId;
  let executionId;

  const workerToken = "11111111-1111-4111-8111-111111111111";

  beforeAll(async () => {
    const workflowResult = await pool.query(
      `INSERT INTO workflows (name)
       VALUES ($1)
       RETURNING id`,
      ["Execution Steps Integration Test Workflow"],
    );

    workflowId = workflowResult.rows[0].id;

    const executionResult = await pool.query(
      `INSERT INTO executions (
         workflow_id,
         status,
         worker_token,
         locked_until
       )
       VALUES (
         $1,
         'running',
         $2,
         NOW() + INTERVAL '5 minutes'
       )
       RETURNING id`,
      [workflowId, workerToken],
    );

    executionId = executionResult.rows[0].id;

    await pool.query(
      `INSERT INTO execution_steps (
         execution_id,
         name,
         step_type,
         config,
         position
       )
       VALUES
         ($1, $2, $3, $4, $5),
         ($1, $6, $7, $8, $9)`,
      [
        executionId,
        "Compress Video",
        "compress",
        JSON.stringify({ quality: "high", format: "mp4" }),
        1,
        "Generate Thumbnail",
        "thumbnail",
        JSON.stringify({ width: 1280, height: 720 }),
        2,
      ],
    );
  });

  afterAll(async () => {
    if (workflowId !== undefined) {
      await pool.query("DELETE FROM executions WHERE workflow_id = $1", [
        workflowId,
      ]);

      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowId]);
    }

    await pool.end();
  });

  it("processes independent steps sequentially and persists their results", async () => {
    const controller = new AbortController();

    const summary = await processExecutionSteps(
      executionId,
      workerToken,
      controller.signal,
    );

    expect(summary).toEqual({
      executionId,
      totalSteps: 2,
      completedSteps: 2,
      skippedSteps: 0,
      failedSteps: [],
      status: "completed",
    });

    const result = await pool.query(
      `SELECT
         name,
         status,
         attempts,
         result,
         started_at,
         finished_at,
         last_error
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    expect(result.rows).toHaveLength(2);

    expect(result.rows[0]).toMatchObject({
      name: "Compress Video",
      status: "completed",
      attempts: 1,
      result: {
        message: "Video compression simulated successfully",
        config: { quality: "high", format: "mp4" },
      },
      last_error: null,
    });

    expect(result.rows[1]).toMatchObject({
      name: "Generate Thumbnail",
      status: "completed",
      attempts: 1,
      result: {
        message: "Thumbnail generation simulated successfully",
        config: { width: 1280, height: 720 },
      },
      last_error: null,
    });

    for (const step of result.rows) {
      expect(step.started_at).not.toBeNull();
      expect(step.finished_at).not.toBeNull();
    }
  });

  it("does not rerun previously completed steps when processing again", async () => {
    const controller = new AbortController();

    const summary = await processExecutionSteps(
      executionId,
      workerToken,
      controller.signal,
    );

    expect(summary).toEqual({
      executionId,
      totalSteps: 2,
      completedSteps: 2,
      skippedSteps: 0,
      failedSteps: [],
      status: "completed",
    });

    const result = await pool.query(
      `SELECT name, status, attempts
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    expect(result.rows).toEqual([
      {
        name: "Compress Video",
        status: "completed",
        attempts: 1,
      },
      {
        name: "Generate Thumbnail",
        status: "completed",
        attempts: 1,
      },
    ]);
  });

  it("skips a dependent step when its prerequisite fails", async () => {
    const failureToken = "22222222-2222-4222-8222-222222222222";

    const executionResult = await pool.query(
      `INSERT INTO executions (
         workflow_id,
         status,
         worker_token,
         locked_until
       )
       VALUES (
         $1,
         'running',
         $2,
         NOW() + INTERVAL '5 minutes'
       )
       RETURNING id`,
      [workflowId, failureToken],
    );

    const failureExecutionId = executionResult.rows[0].id;

    await pool.query(
      `INSERT INTO execution_steps (
         execution_id,
         name,
         step_type,
         config,
         position,
         retry_policy
       )
       VALUES
         ($1, $2, $3, $4, $5, $6),
         ($1, $7, $8, $9, $10, $11)`,
      [
        failureExecutionId,
        "Failing Step",
        "integration-failure",
        JSON.stringify({ shouldFail: true }),
        1,
        JSON.stringify({
          maxAttempts: 1,
          initialDelayMs: 0,
          backoffMultiplier: 2,
          maxDelayMs: 0,
        }),
        "Step After Failure",
        "compress",
        JSON.stringify({ quality: "low" }),
        2,
        JSON.stringify({
          maxAttempts: 1,
          initialDelayMs: 0,
          backoffMultiplier: 2,
          maxDelayMs: 0,
        }),
      ],
    );

    const stepResult = await pool.query(
      `SELECT id, name
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [failureExecutionId],
    );

    const prerequisiteStep = stepResult.rows[0];
    const dependentStep = stepResult.rows[1];

    await pool.query(
      `INSERT INTO execution_step_dependencies (
         execution_id,
         step_id,
         depends_on_step_id
       )
       VALUES ($1, $2, $3)`,
      [failureExecutionId, dependentStep.id, prerequisiteStep.id],
    );

    const controller = new AbortController();

    const summary = await processExecutionSteps(
      failureExecutionId,
      failureToken,
      controller.signal,
    );

    expect(summary).toMatchObject({
      executionId: failureExecutionId,
      totalSteps: 2,
      completedSteps: 0,
      skippedSteps: 1,
      status: "failed",
    });

    expect(summary.failedSteps).toHaveLength(1);
    expect(summary.failedSteps[0]).toMatchObject({
      stepId: prerequisiteStep.id,
      stepName: "Failing Step",
      attempts: 1,
      error: "Simulated integration step failure",
    });

    const result = await pool.query(
      `SELECT
         name,
         status,
         attempts,
         last_error,
         finished_at
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [failureExecutionId],
    );

    expect(result.rows).toHaveLength(2);

    expect(result.rows[0]).toMatchObject({
      name: "Failing Step",
      status: "failed",
      attempts: 1,
      last_error: "Simulated integration step failure",
    });

    expect(result.rows[0].finished_at).not.toBeNull();

    expect(result.rows[1]).toMatchObject({
      name: "Step After Failure",
      status: "skipped",
      attempts: 0,
      last_error: "Skipped because a dependency did not complete",
    });

    expect(result.rows[1].finished_at).not.toBeNull();
  });
});
