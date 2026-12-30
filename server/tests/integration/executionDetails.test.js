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

describe("Individual execution inspection", () => {
  const createdUsers = [];
  const createdWorkflows = [];
  const createdExecutions = [];

  let userA;
  let userB;
  let tokenA;
  let tokenB;

  let workflowId;
  let otherWorkflowId;
  let executionId;
  let firstStepId;
  let secondStepId;

  async function createUser() {
    const result = await pool.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id`,
      [
        `execution-details-${randomUUID()}@flowforge.local`,
        "test-only-password-hash",
      ],
    );

    const userId = result.rows[0].id;

    createdUsers.push(userId);

    return userId;
  }

  async function createWorkflow(userId, name) {
    const result = await pool.query(
      `INSERT INTO workflows (name, user_id)
       VALUES ($1, $2)
       RETURNING id`,
      [name, userId],
    );

    const id = result.rows[0].id;

    createdWorkflows.push(id);

    return id;
  }

  function getExecution(
    token = tokenA,
    requestedWorkflowId = workflowId,
    requestedExecutionId = executionId,
  ) {
    return request(app)
      .get(
        `/api/workflows/${requestedWorkflowId}/executions/${requestedExecutionId}`,
      )
      .set("Authorization", `Bearer ${token}`);
  }

  beforeAll(async () => {
    userA = await createUser();
    userB = await createUser();

    tokenA = await createTestAccessToken({
      userId: String(userA),
    });

    tokenB = await createTestAccessToken({
      userId: String(userB),
    });

    workflowId = await createWorkflow(
      userA,
      "Execution Details Integration Workflow",
    );

    otherWorkflowId = await createWorkflow(userA, "Another Workflow");

    const firstStep = await pool.query(
      `INSERT INTO workflow_steps (
         workflow_id,
         name,
         step_type,
         config,
         position
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        workflowId,
        "Compress Video",
        "compress",
        { quality: "high", format: "mp4" },
        1,
      ],
    );

    firstStepId = firstStep.rows[0].id;

    const secondStep = await pool.query(
      `INSERT INTO workflow_steps (
         workflow_id,
         name,
         step_type,
         config,
         position
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        workflowId,
        "Generate Thumbnail",
        "thumbnail",
        { width: 1280, height: 720 },
        2,
      ],
    );

    secondStepId = secondStep.rows[0].id;

    await pool.query(
      `INSERT INTO workflow_step_dependencies (
         workflow_id,
         step_id,
         depends_on_step_id
       )
       VALUES ($1, $2, $3)`,
      [workflowId, secondStepId, firstStepId],
    );

    const response = await request(app)
      .post(`/api/workflows/${workflowId}/executions`)
      .set("Authorization", `Bearer ${tokenA}`);

    expect(response.status).toBe(201);

    executionId = response.body.execution.id;

    createdExecutions.push(executionId);

    await pool.query(
      `UPDATE workflow_steps
       SET name = $1,
           config = $2
       WHERE id = $3`,
      [
        "Updated Compression Step",
        { quality: "low", format: "mp4" },
        firstStepId,
      ],
    );
  });

  afterAll(async () => {
    for (const id of createdExecutions) {
      await pool.query("DELETE FROM outbox_events WHERE aggregate_id = $1", [
        id,
      ]);

      await pool.query("DELETE FROM executions WHERE id = $1", [id]);
    }

    for (const id of createdWorkflows) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [id]);
    }

    for (const id of createdUsers) {
      await pool.query("DELETE FROM users WHERE id = $1", [id]);
    }

    await pool.end();
  });

  it("rejects unauthenticated execution inspection requests", async () => {
    const response = await request(app).get(
      `/api/workflows/${workflowId}/executions/${executionId}`,
    );

    expect(response.status).toBe(401);
  });

  it("returns execution metadata to the workflow owner", async () => {
    const response = await getExecution();

    expect(response.status).toBe(200);

    expect(response.body.execution).toMatchObject({
      id: executionId,
      workflow_id: workflowId,
      status: "pending",
    });

    expect(response.body.execution).not.toHaveProperty("worker_token");

    expect(response.body.execution).not.toHaveProperty("locked_until");
  });

  it("returns the original step snapshots after workflow changes", async () => {
    const response = await getExecution();

    expect(response.status).toBe(200);
    expect(response.body.steps).toHaveLength(2);

    expect(response.body.steps[0]).toMatchObject({
      workflow_step_id: firstStepId,
      name: "Compress Video",
      config: {
        quality: "high",
        format: "mp4",
      },
    });

    expect(response.body.steps[1]).toMatchObject({
      workflow_step_id: secondStepId,
      name: "Generate Thumbnail",
    });
  });

  it("returns the execution dependency snapshot", async () => {
    const response = await getExecution();

    expect(response.status).toBe(200);

    expect(response.body.dependencies).toEqual([
      {
        execution_id: executionId,
        step_id: response.body.steps[1].id,
        depends_on_step_id: response.body.steps[0].id,
      },
    ]);
  });

  it("prevents another user from inspecting the execution", async () => {
    const response = await getExecution(tokenB);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("rejects an execution associated with another workflow", async () => {
    const response = await getExecution(tokenA, otherWorkflowId);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("EXECUTION_NOT_FOUND");
  });

  it("returns 404 for an execution that does not exist", async () => {
    const response = await getExecution(
      tokenA,
      workflowId,
      "9223372036854775807",
    );

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("EXECUTION_NOT_FOUND");
  });

  it("rejects invalid execution identifiers", async () => {
    const response = await getExecution(
      tokenA,
      workflowId,
      "invalid-execution",
    );

    expect(response.status).toBe(400);

    expect(response.body.error.code).toBe("INVALID_ID");
  });
});
