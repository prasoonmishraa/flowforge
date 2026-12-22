import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { QueueEvents, Worker } from "bullmq";
import IORedis from "ioredis";

import { createTestAccessToken } from "../helpers/authToken.js";
import pool from "../../src/db.js";
import app from "../../src/app.js";
import executionQueue from "../../src/queues/executionQueue.js";
import { publishOutboxBatch } from "../../src/workers/publishOutboxBatch.js";
import { processExecution } from "../../src/workers/processExecution.js";
import { handleExecutionFailure } from "../../src/workers/handleExecutionFailure.js";
import { registerStepHandler } from "../../src/workers/stepHandlers.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

let transientAttempts = 0;

registerStepHandler("e2e-transient-failure", async () => {
  transientAttempts++;

  if (transientAttempts === 1) {
    throw new Error("Temporary step failure");
  }

  return {
    message: "Step succeeded after retry",
  };
});

registerStepHandler("e2e-permanent-failure", async () => {
  throw new Error("Permanent step failure");
});

describe("End-to-end workflow retry behavior", () => {
  let worker;
  let workerConnection;
  let queueEvents;
  let queueEventsConnection;
  let accessToken;
  let testUserId;

  const createdWorkflows = [];
  const createdExecutions = [];
  const createdJobIds = [];

  beforeAll(async () => {
    const testEmail = `workflow-retry-${randomUUID()}@flowforge.local`;

    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id`,
      [testEmail, "test-only-password-hash"],
    );

    testUserId = userResult.rows[0].id;

    accessToken = await createTestAccessToken({
      userId: String(testUserId),
    });

    workerConnection = new IORedis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT),
      maxRetriesPerRequest: null,
    });

    worker = new Worker("execution", processExecution, {
      connection: workerConnection,
    });

    worker.on("failed", handleExecutionFailure);

    queueEventsConnection = new IORedis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT),
      maxRetriesPerRequest: null,
    });

    queueEvents = new QueueEvents("execution", {
      connection: queueEventsConnection,
    });

    await worker.waitUntilReady();
    await queueEvents.waitUntilReady();
  });

  afterAll(async () => {
    if (worker) {
      await worker.close();
    }

    if (queueEvents) {
      await queueEvents.close();
    }

    if (workerConnection) {
      await workerConnection.quit();
    }

    if (queueEventsConnection) {
      await queueEventsConnection.quit();
    }

    for (const jobId of createdJobIds) {
      const job = await executionQueue.getJob(jobId);

      if (job) {
        await job.remove();
      }
    }

    for (const executionId of createdExecutions) {
      await pool.query("DELETE FROM outbox_events WHERE aggregate_id = $1", [
        executionId,
      ]);

      await pool.query("DELETE FROM executions WHERE id = $1", [executionId]);
    }

    for (const workflowId of createdWorkflows) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowId]);
    }

    if (testUserId !== undefined) {
      await pool.query("DELETE FROM users WHERE id = $1", [testUserId]);
    }

    await pool.end();
  });

  async function createWorkflowWithStep(name, stepType) {
    const workflowResult = await pool.query(
      `INSERT INTO workflows (name, user_id)
       VALUES ($1, $2)
       RETURNING id`,
      [name, testUserId],
    );

    const workflowId = workflowResult.rows[0].id;
    createdWorkflows.push(workflowId);

    await pool.query(
      `INSERT INTO workflow_steps (
         workflow_id,
         name,
         step_type,
         config,
         position
       )
       VALUES ($1, $2, $3, $4, $5)`,
      [workflowId, "Test Step", stepType, JSON.stringify({ test: true }), 1],
    );

    return workflowId;
  }

  async function createAndPublishExecution(workflowId) {
    const response = await request(app)
      .post(`/api/workflows/${workflowId}/executions`)
      .set("Authorization", `Bearer ${accessToken}`);

    expect(response.status).toBe(201);

    const executionId = response.body.execution.id;
    const jobId = `execution-${executionId}`;

    createdExecutions.push(executionId);
    createdJobIds.push(jobId);

    const publishSummary = await publishOutboxBatch(1000);

    expect(publishSummary.publishedCount).toBeGreaterThanOrEqual(1);

    const job = await executionQueue.getJob(jobId);

    expect(job).toBeDefined();

    return {
      executionId,
      job,
    };
  }

  async function waitForExecutionStatus(executionId, expectedStatus) {
    const timeoutAt = Date.now() + 10000;

    while (Date.now() < timeoutAt) {
      const result = await pool.query(
        `SELECT status
         FROM executions
         WHERE id = $1`,
        [executionId],
      );

      if (result.rows[0]?.status === expectedStatus) {
        return result.rows[0].status;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error(
      `Execution ${executionId} did not reach status ${expectedStatus}`,
    );
  }

  it("retries a failed step and completes the workflow", async () => {
    transientAttempts = 0;

    const workflowId = await createWorkflowWithStep(
      "Transient Retry Integration Workflow",
      "e2e-transient-failure",
    );

    const { executionId, job } = await createAndPublishExecution(workflowId);

    const jobResult = await job.waitUntilFinished(queueEvents, 20000);

    expect(jobResult).toEqual({
      executionId,
      status: "completed",
      completedSteps: 1,
      skippedSteps: 0,
    });

    expect(transientAttempts).toBe(2);

    const executionResult = await pool.query(
      `SELECT status
       FROM executions
       WHERE id = $1`,
      [executionId],
    );

    expect(executionResult.rows[0].status).toBe("completed");

    const stepResult = await pool.query(
      `SELECT status, attempts, result, last_error
       FROM execution_steps
       WHERE execution_id = $1`,
      [executionId],
    );

    expect(stepResult.rows[0]).toMatchObject({
      status: "completed",
      attempts: 2,
      result: {
        message: "Step succeeded after retry",
      },
      last_error: null,
    });
  });

  it("marks the execution failed after all BullMQ attempts are exhausted", async () => {
    const workflowId = await createWorkflowWithStep(
      "Permanent Failure Integration Workflow",
      "e2e-permanent-failure",
    );

    const { executionId, job } = await createAndPublishExecution(workflowId);

    const result = await job.waitUntilFinished(queueEvents, 20000);

    expect(result).toMatchObject({
      executionId,
      status: "failed",
      failedSteps: [
        {
          stepName: "Test Step",
          attempts: 3,
          error: "Permanent step failure",
        },
      ],
    });

    await waitForExecutionStatus(executionId, "failed");

    const executionResult = await pool.query(
      `SELECT status, finished_at, worker_token, locked_until
       FROM executions
       WHERE id = $1`,
      [executionId],
    );

    expect(executionResult.rows[0].status).toBe("failed");
    expect(executionResult.rows[0].finished_at).not.toBeNull();
    expect(executionResult.rows[0].worker_token).toBeNull();
    expect(executionResult.rows[0].locked_until).toBeNull();

    const stepResult = await pool.query(
      `SELECT status, attempts, last_error
       FROM execution_steps
       WHERE execution_id = $1`,
      [executionId],
    );

    expect(stepResult.rows[0]).toMatchObject({
      status: "failed",
      attempts: 3,
      last_error: "Permanent step failure",
    });
  });
});
