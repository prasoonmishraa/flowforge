import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";

import pool from "../../src/db.js";
import app from "../../src/app.js";
import { createTestAccessToken } from "../helpers/authToken.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

describe("Execution creation with transactional outbox", () => {
  let workflowId;
  let workflowSteps;
  let accessToken;
  let testUserId;

  beforeAll(async () => {
    const testEmail = `execution-outbox-${randomUUID()}@flowforge.local`;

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

    const result = await pool.query(
      `INSERT INTO workflows (name, user_id)
       VALUES ($1, $2)
       RETURNING id`,
      ["Outbox Integration Test Workflow", testUserId],
    );

    workflowId = result.rows[0].id;

    const stepsResult = await pool.query(
      `INSERT INTO workflow_steps (
         workflow_id,
         name,
         step_type,
         config,
         position
       )
       VALUES
         ($1, $2, $3, $4, $5),
         ($1, $6, $7, $8, $9)
       RETURNING id, name, step_type, config, position`,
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

    workflowSteps = stepsResult.rows;
  });

  afterAll(async () => {
    if (workflowId !== undefined) {
      await pool.query(
        `DELETE FROM outbox_events
         WHERE aggregate_id IN (
           SELECT id FROM executions WHERE workflow_id = $1
         )`,
        [workflowId],
      );

      await pool.query("DELETE FROM executions WHERE workflow_id = $1", [
        workflowId,
      ]);

      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowId]);
    }

    if (testUserId !== undefined) {
      await pool.query("DELETE FROM users WHERE id = $1", [testUserId]);
    }

    await pool.end();
  });

  it("creates an execution, snapshots its steps, and creates its outbox event", async () => {
    const response = await request(app)
      .post(`/api/workflows/${workflowId}/executions`)
      .set("Authorization", `Bearer ${accessToken}`);

    expect(response.status).toBe(201);

    const requestId = response.headers["x-request-id"];
    expect(requestId).toBeDefined();
    expect(response.body.execution.status).toBe("pending");

    const executionId = response.body.execution.id;

    const result = await pool.query(
      `SELECT
         e.id AS execution_id,
         e.status,
         o.event_type,
         o.aggregate_id,
         o.payload
       FROM executions e
       JOIN outbox_events o
         ON o.aggregate_id = e.id
       WHERE e.id = $1`,
      [executionId],
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].status).toBe("pending");
    expect(result.rows[0].event_type).toBe("EXECUTION_REQUESTED");
    expect(result.rows[0].aggregate_id).toBe(executionId);
    expect(result.rows[0].payload).toEqual({
      executionId,
      requestId,
    });

    const snapshotResult = await pool.query(
      `SELECT
         workflow_step_id,
         name,
         step_type,
         config,
         position,
         status,
         attempts
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    expect(snapshotResult.rows).toHaveLength(2);

    expect(snapshotResult.rows).toEqual([
      {
        workflow_step_id: workflowSteps[0].id,
        name: "Compress Video",
        step_type: "compress",
        config: { quality: "high", format: "mp4" },
        position: 1,
        status: "pending",
        attempts: 0,
      },
      {
        workflow_step_id: workflowSteps[1].id,
        name: "Generate Thumbnail",
        step_type: "thumbnail",
        config: { width: 1280, height: 720 },
        position: 2,
        status: "pending",
        attempts: 0,
      },
    ]);

    await pool.query(
      `UPDATE workflow_steps
       SET name = $1,
           config = $2
       WHERE id = $3`,
      [
        "Updated Compression Step",
        JSON.stringify({ quality: "low" }),
        workflowSteps[0].id,
      ],
    );

    const unchangedSnapshot = await pool.query(
      `SELECT name, config
       FROM execution_steps
       WHERE execution_id = $1
         AND workflow_step_id = $2`,
      [executionId, workflowSteps[0].id],
    );

    expect(unchangedSnapshot.rows[0]).toEqual({
      name: "Compress Video",
      config: { quality: "high", format: "mp4" },
    });
  });
});
