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

describe("Workflow authorization and ownership isolation", () => {
  let userAId;
  let userBId;
  let workflowAId;
  let workflowBId;
  let legacyWorkflowId;
  let stepAId;
  let executionAId;
  let tokenA;
  let tokenB;

  beforeAll(async () => {
    const userAResult = await pool.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id`,
      [
        `authorization-a-${randomUUID()}@flowforge.local`,
        "test-only-password-hash",
      ],
    );

    userAId = userAResult.rows[0].id;

    const userBResult = await pool.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id`,
      [
        `authorization-b-${randomUUID()}@flowforge.local`,
        "test-only-password-hash",
      ],
    );

    userBId = userBResult.rows[0].id;

    tokenA = await createTestAccessToken({
      userId: String(userAId),
    });

    tokenB = await createTestAccessToken({
      userId: String(userBId),
    });

    const workflowAResult = await pool.query(
      `INSERT INTO workflows (name, user_id)
       VALUES ($1, $2)
       RETURNING id`,
      ["User A Private Workflow", userAId],
    );

    workflowAId = workflowAResult.rows[0].id;

    const workflowBResult = await pool.query(
      `INSERT INTO workflows (name, user_id)
       VALUES ($1, $2)
       RETURNING id`,
      ["User B Private Workflow", userBId],
    );

    workflowBId = workflowBResult.rows[0].id;

    const legacyResult = await pool.query(
      `INSERT INTO workflows (name)
       VALUES ($1)
       RETURNING id`,
      ["Legacy Unowned Workflow"],
    );

    legacyWorkflowId = legacyResult.rows[0].id;

    const stepResult = await pool.query(
      `INSERT INTO workflow_steps
       (workflow_id, name, step_type, position)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [workflowAId, "Private Step", "test_step", 1],
    );

    stepAId = stepResult.rows[0].id;

    const executionResult = await pool.query(
      `INSERT INTO executions (workflow_id, status)
       VALUES ($1, $2)
       RETURNING id`,
      [workflowAId, "pending"],
    );

    executionAId = executionResult.rows[0].id;
  });

  afterAll(async () => {
    if (executionAId !== undefined) {
      await pool.query("DELETE FROM executions WHERE id = $1", [executionAId]);
    }

    if (workflowAId !== undefined) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowAId]);
    }

    if (workflowBId !== undefined) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowBId]);
    }

    if (legacyWorkflowId !== undefined) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [
        legacyWorkflowId,
      ]);
    }

    if (userAId !== undefined) {
      await pool.query("DELETE FROM users WHERE id = $1", [userAId]);
    }

    if (userBId !== undefined) {
      await pool.query("DELETE FROM users WHERE id = $1", [userBId]);
    }

    await pool.end();
  });

  it("rejects requests without an access token", async () => {
    const response = await request(app).get("/api/workflows");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns only workflows owned by the authenticated user", async () => {
    const response = await request(app)
      .get("/api/workflows")
      .set("Authorization", `Bearer ${tokenB}`);

    expect(response.status).toBe(200);

    const workflowIds = response.body.workflows.map((workflow) =>
      String(workflow.id),
    );

    expect(workflowIds).toContain(String(workflowBId));
    expect(workflowIds).not.toContain(String(workflowAId));
    expect(workflowIds).not.toContain(String(legacyWorkflowId));
  });

  it("allows a user to read their own workflow", async () => {
    const response = await request(app)
      .get(`/api/workflows/${workflowAId}`)
      .set("Authorization", `Bearer ${tokenA}`);

    expect(response.status).toBe(200);
    expect(String(response.body.workflow.id)).toBe(String(workflowAId));
  });

  it("prevents another user from reading a workflow", async () => {
    const response = await request(app)
      .get(`/api/workflows/${workflowAId}`)
      .set("Authorization", `Bearer ${tokenB}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("prevents another user from updating a workflow", async () => {
    const response = await request(app)
      .patch(`/api/workflows/${workflowAId}`)
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ name: "Unauthorized Update" });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");

    const result = await pool.query(
      "SELECT name FROM workflows WHERE id = $1",
      [workflowAId],
    );

    expect(result.rows[0].name).toBe("User A Private Workflow");
  });

  it("prevents another user from listing a workflow's steps", async () => {
    const response = await request(app)
      .get(`/api/workflows/${workflowAId}/steps`)
      .set("Authorization", `Bearer ${tokenB}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("prevents another user from reading a workflow step", async () => {
    const response = await request(app)
      .get(`/api/workflows/${workflowAId}/steps/${stepAId}`)
      .set("Authorization", `Bearer ${tokenB}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("prevents another user from deleting a workflow step", async () => {
    const response = await request(app)
      .delete(`/api/workflows/${workflowAId}/steps/${stepAId}`)
      .set("Authorization", `Bearer ${tokenB}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");

    const result = await pool.query(
      `SELECT id
       FROM workflow_steps
       WHERE id = $1 AND workflow_id = $2`,
      [stepAId, workflowAId],
    );

    expect(result.rows).toHaveLength(1);
  });

  it("prevents another user from reading execution history", async () => {
    const response = await request(app)
      .get(`/api/workflows/${workflowAId}/executions`)
      .set("Authorization", `Bearer ${tokenB}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("does not expose legacy workflows without an owner", async () => {
    const response = await request(app)
      .get(`/api/workflows/${legacyWorkflowId}`)
      .set("Authorization", `Bearer ${tokenA}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");

    const result = await pool.query(
      "SELECT id, user_id FROM workflows WHERE id = $1",
      [legacyWorkflowId],
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].user_id).toBeNull();
  });
});
