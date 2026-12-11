import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import pool from "../../src/db.js";

if (process.env.DB_NAME !== "flowforge_test") {
  throw new Error(
    `Integration tests must use flowforge_test, not ${process.env.DB_NAME}`,
  );
}

describe("Execution step status transition enforcement", () => {
  let workflowId;
  let executionIds = [];

  async function createStep() {
    const executionResult = await pool.query(
      `INSERT INTO executions (workflow_id)
       VALUES ($1)
       RETURNING id`,
      [workflowId],
    );

    const executionId = executionResult.rows[0].id;
    executionIds.push(executionId);

    const stepResult = await pool.query(
      `INSERT INTO execution_steps (
         execution_id,
         name,
         step_type,
         position
       )
       VALUES ($1, $2, $3, $4)
       RETURNING id, status`,
      [executionId, "Transition Test Step", "test", 1],
    );

    return stepResult.rows[0];
  }

  async function updateStatus(stepId, status) {
    return pool.query(
      `UPDATE execution_steps
       SET status = $1
       WHERE id = $2
       RETURNING status`,
      [status, stepId],
    );
  }

  async function expectRejectedTransition(stepId, nextStatus, currentStatus) {
    await expect(updateStatus(stepId, nextStatus)).rejects.toMatchObject({
      code: "23514",
    });

    const result = await pool.query(
      `SELECT status
       FROM execution_steps
       WHERE id = $1`,
      [stepId],
    );

    expect(result.rows[0].status).toBe(currentStatus);
  }

  beforeAll(async () => {
    const result = await pool.query(
      `INSERT INTO workflows (name)
       VALUES ($1)
       RETURNING id`,
      ["Execution Step Transition Test Workflow"],
    );

    workflowId = result.rows[0].id;
  });

  afterEach(async () => {
    if (executionIds.length > 0) {
      await pool.query(
        `DELETE FROM executions
         WHERE id = ANY($1::bigint[])`,
        [executionIds],
      );

      executionIds = [];
    }
  });

  afterAll(async () => {
    if (workflowId !== undefined) {
      await pool.query("DELETE FROM workflows WHERE id = $1", [workflowId]);
    }

    await pool.end();
  });

  it("allows pending to running", async () => {
    const step = await createStep();

    const result = await updateStatus(step.id, "running");

    expect(result.rows[0].status).toBe("running");
  });

  it("allows pending to skipped", async () => {
    const step = await createStep();

    const result = await updateStatus(step.id, "skipped");

    expect(result.rows[0].status).toBe("skipped");
  });

  it("allows running to completed", async () => {
    const step = await createStep();

    await updateStatus(step.id, "running");
    const result = await updateStatus(step.id, "completed");

    expect(result.rows[0].status).toBe("completed");
  });

  it("allows running to failed", async () => {
    const step = await createStep();

    await updateStatus(step.id, "running");
    const result = await updateStatus(step.id, "failed");

    expect(result.rows[0].status).toBe("failed");
  });

  it("allows failed to running for retries", async () => {
    const step = await createStep();

    await updateStatus(step.id, "running");
    await updateStatus(step.id, "failed");

    const result = await updateStatus(step.id, "running");

    expect(result.rows[0].status).toBe("running");
  });

  it("allows updates that do not change the status", async () => {
    const step = await createStep();

    const result = await updateStatus(step.id, "pending");

    expect(result.rows[0].status).toBe("pending");
  });

  it("rejects pending to completed", async () => {
    const step = await createStep();

    await expectRejectedTransition(step.id, "completed", "pending");
  });

  it("rejects completed to running", async () => {
    const step = await createStep();

    await updateStatus(step.id, "running");
    await updateStatus(step.id, "completed");

    await expectRejectedTransition(step.id, "running", "completed");
  });

  it("rejects skipped to completed", async () => {
    const step = await createStep();

    await updateStatus(step.id, "skipped");

    await expectRejectedTransition(step.id, "completed", "skipped");
  });
});
