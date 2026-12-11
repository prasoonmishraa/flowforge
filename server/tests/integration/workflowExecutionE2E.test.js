import { afterAll, beforeAll, describe, expect, it } from "vitest";

import request from "supertest";
import { QueueEvents, Worker } from "bullmq";
import IORedis from "ioredis";

import pool from "../../src/db.js";
import app from "../../src/app.js";
import executionQueue from "../../src/queues/executionQueue.js";
import { publishOutboxBatch } from "../../src/workers/publishOutboxBatch.js";
import { processExecution } from "../../src/workers/processExecution.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

describe("End-to-end workflow execution", () => {
  let workflowId;
  let executionId;
  let jobId;

  let worker;
  let workerConnection;
  let queueEvents;
  let queueEventsConnection;

  beforeAll(async () => {
    const workflowResult = await pool.query(
      `INSERT INTO workflows (name)
       VALUES ($1)
       RETURNING id`,
      ["End-to-End Integration Workflow"],
    );

    workflowId = workflowResult.rows[0].id;

    await pool.query(
      `INSERT INTO workflow_steps (
         workflow_id,
         name,
         step_type,
         config,
         position
       )
       VALUES
         ($1, $2, $3, $4, $5),
         ($1, $6, $7, $8, $9)`,
      [
        workflowId,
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

    workerConnection = new IORedis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT),
      maxRetriesPerRequest: null,
    });

    worker = new Worker("execution", processExecution, {
      connection: workerConnection,
    });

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

    if (jobId) {
      const job = await executionQueue.getJob(jobId);

      if (job) {
        await job.remove();
      }
    }

    if (executionId !== undefined) {
      await pool.query("DELETE FROM outbox_events WHERE aggregate_id = $1", [
        executionId,
      ]);

      await pool.query("DELETE FROM executions WHERE id = $1", [executionId]);
    }

    if (workflowId !== undefined) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowId]);
    }

    await pool.end();
  });

  it("creates, publishes, and completes a workflow execution", async () => {
    const response = await request(app).post(
      `/api/workflows/${workflowId}/executions`,
    );

    expect(response.status).toBe(201);

    executionId = response.body.execution.id;
    jobId = `execution-${executionId}`;

    expect(response.body.execution.status).toBe("pending");

    const requestId = response.headers["x-request-id"];
    expect(requestId).toBeDefined();

    const snapshotResult = await pool.query(
      `SELECT name, step_type, status
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    expect(snapshotResult.rows).toEqual([
      {
        name: "Compress Video",
        step_type: "compress",
        status: "pending",
      },
      {
        name: "Generate Thumbnail",
        step_type: "thumbnail",
        status: "pending",
      },
    ]);

    const publishSummary = await publishOutboxBatch(1000);

    expect(publishSummary.publishedCount).toBeGreaterThanOrEqual(1);

    const outboxResult = await pool.query(
      `SELECT published_at, payload
       FROM outbox_events
       WHERE aggregate_id = $1`,
      [executionId],
    );

    expect(outboxResult.rows).toHaveLength(1);
    expect(outboxResult.rows[0].published_at).not.toBeNull();
    expect(outboxResult.rows[0].payload).toEqual({
      executionId,
      requestId,
    });

    const job = await executionQueue.getJob(jobId);

    expect(job).toBeDefined();

    const jobResult = await job.waitUntilFinished(queueEvents, 20000);

    expect(jobResult).toEqual({
      executionId,
      status: "completed",
    });

    const executionResult = await pool.query(
      `SELECT status, finished_at
       FROM executions
       WHERE id = $1`,
      [executionId],
    );

    expect(executionResult.rows[0].status).toBe("completed");
    expect(executionResult.rows[0].finished_at).not.toBeNull();

    const stepsResult = await pool.query(
      `SELECT
         name,
         status,
         attempts,
         result,
         finished_at
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    expect(stepsResult.rows).toHaveLength(2);

    expect(stepsResult.rows[0]).toMatchObject({
      name: "Compress Video",
      status: "completed",
      attempts: 1,
      result: {
        message: "Video compression simulated successfully",
        config: { quality: "high", format: "mp4" },
      },
    });

    expect(stepsResult.rows[1]).toMatchObject({
      name: "Generate Thumbnail",
      status: "completed",
      attempts: 1,
      result: {
        message: "Thumbnail generation simulated successfully",
        config: { width: 1280, height: 720 },
      },
    });

    for (const step of stepsResult.rows) {
      expect(step.finished_at).not.toBeNull();
    }
  });
});
