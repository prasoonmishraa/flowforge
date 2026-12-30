import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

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

describe("Workflow dependency management", () => {
  const createdUsers = [];
  const createdWorkflows = [];

  let workflowA;
  let workflowB;

  let tokenA;
  let tokenB;

  let stepA;
  let stepB;
  let stepC;
  let stepD;
  let foreignStep;

  async function createUser() {
    const result = await pool.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id`,
      [
        `dependencies-${randomUUID()}@flowforge.local`,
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

    const workflowId = result.rows[0].id;

    createdWorkflows.push(workflowId);

    return workflowId;
  }

  async function createStep(workflowId, name, position) {
    const result = await pool.query(
      `INSERT INTO workflow_steps (
         workflow_id,
         name,
         step_type,
         position
       )
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [workflowId, name, "compress", position],
    );

    return result.rows[0].id;
  }

  function addDependency(
    stepId,
    dependsOnStepId,
    token = tokenA,
    workflowId = workflowA,
  ) {
    return request(app)
      .post(`/api/workflows/${workflowId}/dependencies`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        step_id: stepId,
        depends_on_step_id: dependsOnStepId,
      });
  }

  function listDependencies(token = tokenA, workflowId = workflowA) {
    return request(app)
      .get(`/api/workflows/${workflowId}/dependencies`)
      .set("Authorization", `Bearer ${token}`);
  }

  function removeDependency(
    stepId,
    dependsOnStepId,
    token = tokenA,
    workflowId = workflowA,
  ) {
    return request(app)
      .delete(
        `/api/workflows/${workflowId}/dependencies/${stepId}/${dependsOnStepId}`,
      )
      .set("Authorization", `Bearer ${token}`);
  }

  beforeAll(async () => {
    const userA = await createUser();
    const userB = await createUser();

    tokenA = await createTestAccessToken({
      userId: String(userA),
    });

    tokenB = await createTestAccessToken({
      userId: String(userB),
    });

    workflowA = await createWorkflow(
      userA,
      "Dependency Integration Workflow A",
    );

    workflowB = await createWorkflow(
      userB,
      "Dependency Integration Workflow B",
    );

    stepA = await createStep(workflowA, "Step A", 1);
    stepB = await createStep(workflowA, "Step B", 2);
    stepC = await createStep(workflowA, "Step C", 3);
    stepD = await createStep(workflowA, "Step D", 4);

    foreignStep = await createStep(workflowB, "Foreign Step", 1);
  });

  beforeEach(async () => {
    await pool.query(
      `DELETE FROM workflow_step_dependencies
       WHERE workflow_id = ANY($1::bigint[])`,
      [createdWorkflows],
    );
  });

  afterAll(async () => {
    for (const workflowId of createdWorkflows) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowId]);
    }

    for (const userId of createdUsers) {
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    }

    await pool.end();
  });

  it("rejects unauthenticated dependency requests", async () => {
    const response = await request(app).get(
      `/api/workflows/${workflowA}/dependencies`,
    );

    expect(response.status).toBe(401);
  });

  it("creates a dependency and persists it in PostgreSQL", async () => {
    const response = await addDependency(stepB, stepA);

    expect(response.status).toBe(201);

    expect(response.body.dependency).toMatchObject({
      workflow_id: workflowA,
      step_id: stepB,
      depends_on_step_id: stepA,
    });

    const result = await pool.query(
      `SELECT workflow_id, step_id, depends_on_step_id
       FROM workflow_step_dependencies
       WHERE workflow_id = $1`,
      [workflowA],
    );

    expect(result.rows).toHaveLength(1);

    expect(result.rows[0]).toMatchObject({
      step_id: stepB,
      depends_on_step_id: stepA,
    });

    const listResponse = await listDependencies();

    expect(listResponse.status).toBe(200);
    expect(listResponse.body.dependencies).toHaveLength(1);
  });

  it("rejects duplicate dependencies", async () => {
    const firstResponse = await addDependency(stepB, stepA);

    expect(firstResponse.status).toBe(201);

    const response = await addDependency(stepB, stepA);

    expect(response.status).toBe(409);

    expect(response.body.error.code).toBe("DEPENDENCY_ALREADY_EXISTS");

    const listResponse = await listDependencies();

    expect(listResponse.body.dependencies).toHaveLength(1);
  });

  it("rejects dependencies where a step depends on itself", async () => {
    const response = await addDependency(stepA, stepA);

    expect(response.status).toBe(400);

    expect(response.body.error.code).toBe("SELF_DEPENDENCY");
  });

  it("rejects dependencies between different workflows", async () => {
    const response = await addDependency(stepA, foreignStep);

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("WORKFLOW_STEP_NOT_FOUND");
  });

  it("prevents another user from reading or modifying dependencies", async () => {
    const created = await addDependency(stepB, stepA);

    expect(created.status).toBe(201);

    const listResponse = await listDependencies(tokenB);

    expect(listResponse.status).toBe(404);

    const createResponse = await addDependency(stepC, stepA, tokenB);

    expect(createResponse.status).toBe(404);

    const deleteResponse = await removeDependency(stepB, stepA, tokenB);

    expect(deleteResponse.status).toBe(404);

    const ownerResponse = await listDependencies();

    expect(ownerResponse.body.dependencies).toHaveLength(1);
  });

  it("returns 404 for a workflow that does not exist", async () => {
    const response = await listDependencies(tokenA, "9223372036854775807");

    expect(response.status).toBe(404);

    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("rejects a direct circular dependency", async () => {
    const created = await addDependency(stepB, stepA);

    expect(created.status).toBe(201);

    const response = await addDependency(stepA, stepB);

    expect(response.status).toBe(409);

    expect(response.body.error.code).toBe("DEPENDENCY_CYCLE");

    const listResponse = await listDependencies();

    expect(listResponse.body.dependencies).toHaveLength(1);
  });

  it("rejects an indirect circular dependency", async () => {
    const first = await addDependency(stepB, stepA);
    const second = await addDependency(stepC, stepB);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const response = await addDependency(stepA, stepC);

    expect(response.status).toBe(409);

    expect(response.body.error.code).toBe("DEPENDENCY_CYCLE");

    const listResponse = await listDependencies();

    expect(listResponse.body.dependencies).toHaveLength(2);
  });

  it("allows a valid branching DAG", async () => {
    const dependencies = [
      [stepB, stepA],
      [stepC, stepA],
      [stepD, stepB],
      [stepD, stepC],
    ];

    for (const [dependent, prerequisite] of dependencies) {
      const response = await addDependency(dependent, prerequisite);

      expect(response.status).toBe(201);
    }

    const response = await listDependencies();

    expect(response.status).toBe(200);
    expect(response.body.dependencies).toHaveLength(4);
  });

  it("prevents concurrent requests from introducing a cycle", async () => {
    const responses = await Promise.all([
      addDependency(stepA, stepB),
      addDependency(stepB, stepA),
    ]);

    const statuses = responses
      .map((response) => response.status)
      .sort((a, b) => a - b);

    expect(statuses).toEqual([201, 409]);

    const rejected = responses.find((response) => response.status === 409);

    expect(rejected.body.error.code).toBe("DEPENDENCY_CYCLE");

    const listResponse = await listDependencies();

    expect(listResponse.body.dependencies).toHaveLength(1);
  });

  it("deletes an existing dependency and rejects repeated deletion", async () => {
    const created = await addDependency(stepB, stepA);

    expect(created.status).toBe(201);

    const deleted = await removeDependency(stepB, stepA);

    expect(deleted.status).toBe(200);

    const listResponse = await listDependencies();

    expect(listResponse.body.dependencies).toHaveLength(0);

    const repeated = await removeDependency(stepB, stepA);

    expect(repeated.status).toBe(404);

    expect(repeated.body.error.code).toBe("DEPENDENCY_NOT_FOUND");
  });

  it("rejects invalid step identifiers", async () => {
    const response = await addDependency("invalid", stepA);

    expect(response.status).toBe(400);

    expect(response.body.error.code).toBe("INVALID_DEPENDENCY");
  });
});
