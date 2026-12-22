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

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

describe("End-to-end DAG workflow execution", () => {
  let workflowId;
  let executionId;
  let jobId;
  let worker;
  let workerConnection;
  let queueEvents;
  let queueEventsConnection;
  let accessToken;
  let testUserId;

  beforeAll(async () => {
    const testEmail = `workflow-dag-e2e-${randomUUID()}@flowforge.local`;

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

    const workflowResult = await pool.query(
      `INSERT INTO workflows (name, user_id)
       VALUES ($1, $2)
       RETURNING id`,
      ["End-to-End DAG Integration Workflow", testUserId],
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
         ($1, $6, $7, $8, $9),
         ($1, $10, $11, $12, $13),
         ($1, $14, $15, $16, $17)`,
      [
        workflowId,
        "Compress Video",
        "compress",
        JSON.stringify({ quality: "high", format: "mp4" }),
        1,
        "Final Thumbnail",
        "thumbnail",
        JSON.stringify({ width: 1920, height: 1080 }),
        2,
        "Generate Thumbnail A",
        "thumbnail",
        JSON.stringify({ width: 1280, height: 720 }),
        3,
        "Generate Thumbnail B",
        "thumbnail",
        JSON.stringify({ width: 640, height: 360 }),
        4,
      ],
    );

    const workflowStepsResult = await pool.query(
      `SELECT id, name
       FROM workflow_steps
       WHERE workflow_id = $1`,
      [workflowId],
    );

    const stepIds = Object.fromEntries(
      workflowStepsResult.rows.map((step) => [step.name, step.id]),
    );

    await pool.query(
      `INSERT INTO workflow_step_dependencies (
         workflow_id,
         step_id,
         depends_on_step_id
       )
       VALUES
         ($1, $2, $3),
         ($1, $4, $5),
         ($1, $6, $7),
         ($1, $8, $9)`,
      [
        workflowId,
        stepIds["Final Thumbnail"],
        stepIds["Generate Thumbnail A"],
        stepIds["Final Thumbnail"],
        stepIds["Generate Thumbnail B"],
        stepIds["Generate Thumbnail A"],
        stepIds["Compress Video"],
        stepIds["Generate Thumbnail B"],
        stepIds["Compress Video"],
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

    if (testUserId !== undefined) {
      await pool.query("DELETE FROM users WHERE id = $1", [testUserId]);
    }

    await pool.end();
  });

  it("snapshots, publishes, and completes a branching DAG execution", async () => {
    const response = await request(app)
      .post(`/api/workflows/${workflowId}/executions`)
      .set("Authorization", `Bearer ${accessToken}`);

    expect(response.status).toBe(201);

    executionId = response.body.execution.id;
    jobId = `execution-${executionId}`;

    expect(response.body.execution.status).toBe("pending");

    const requestId = response.headers["x-request-id"];
    expect(requestId).toBeDefined();

    const snapshotResult = await pool.query(
      `SELECT id, workflow_step_id, name, step_type, status
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    expect(snapshotResult.rows).toHaveLength(4);

    expect(snapshotResult.rows.map((step) => step.name)).toEqual([
      "Compress Video",
      "Final Thumbnail",
      "Generate Thumbnail A",
      "Generate Thumbnail B",
    ]);

    expect(snapshotResult.rows.every((step) => step.status === "pending")).toBe(
      true,
    );

    const dependencySnapshotResult = await pool.query(
      `SELECT
         dependent.name AS step_name,
         prerequisite.name AS depends_on_name
       FROM execution_step_dependencies esd
       JOIN execution_steps dependent
         ON dependent.id = esd.step_id
         AND dependent.execution_id = esd.execution_id
       JOIN execution_steps prerequisite
         ON prerequisite.id = esd.depends_on_step_id
         AND prerequisite.execution_id = esd.execution_id
       WHERE esd.execution_id = $1
       ORDER BY dependent.name, prerequisite.name`,
      [executionId],
    );

    expect(dependencySnapshotResult.rows).toEqual([
      {
        step_name: "Final Thumbnail",
        depends_on_name: "Generate Thumbnail A",
      },
      {
        step_name: "Final Thumbnail",
        depends_on_name: "Generate Thumbnail B",
      },
      {
        step_name: "Generate Thumbnail A",
        depends_on_name: "Compress Video",
      },
      {
        step_name: "Generate Thumbnail B",
        depends_on_name: "Compress Video",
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
      completedSteps: 4,
      skippedSteps: 0,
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
         started_at,
         finished_at
       FROM execution_steps
       WHERE execution_id = $1`,
      [executionId],
    );

    expect(stepsResult.rows).toHaveLength(4);

    const stepsByName = Object.fromEntries(
      stepsResult.rows.map((step) => [step.name, step]),
    );

    expect(stepsByName["Compress Video"]).toMatchObject({
      status: "completed",
      attempts: 1,
      result: {
        message: "Video compression simulated successfully",
        config: { quality: "high", format: "mp4" },
      },
    });

    expect(stepsByName["Generate Thumbnail A"]).toMatchObject({
      status: "completed",
      attempts: 1,
      result: {
        message: "Thumbnail generation simulated successfully",
        config: { width: 1280, height: 720 },
      },
    });

    expect(stepsByName["Generate Thumbnail B"]).toMatchObject({
      status: "completed",
      attempts: 1,
      result: {
        message: "Thumbnail generation simulated successfully",
        config: { width: 640, height: 360 },
      },
    });

    expect(stepsByName["Final Thumbnail"]).toMatchObject({
      status: "completed",
      attempts: 1,
      result: {
        message: "Thumbnail generation simulated successfully",
        config: { width: 1920, height: 1080 },
      },
    });

    const compressFinishedAt = new Date(
      stepsByName["Compress Video"].finished_at,
    ).getTime();

    for (const name of ["Generate Thumbnail A", "Generate Thumbnail B"]) {
      expect(
        new Date(stepsByName[name].started_at).getTime(),
      ).toBeGreaterThanOrEqual(compressFinishedAt);
    }

    const finalStartedAt = new Date(
      stepsByName["Final Thumbnail"].started_at,
    ).getTime();

    for (const name of ["Generate Thumbnail A", "Generate Thumbnail B"]) {
      expect(finalStartedAt).toBeGreaterThanOrEqual(
        new Date(stepsByName[name].finished_at).getTime(),
      );
    }

    for (const step of stepsResult.rows) {
      expect(step.finished_at).not.toBeNull();
    }
  });
});
