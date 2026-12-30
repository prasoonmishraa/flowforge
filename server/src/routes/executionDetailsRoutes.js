import { Router } from "express";

import pool from "../db.js";

const router = Router({ mergeParams: true });

function isValidId(value) {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

router.get("/", async (req, res, next) => {
  const { id, executionId } = req.params;

  if (!isValidId(id) || !isValidId(executionId)) {
    return res.status(400).json({
      error: {
        code: "INVALID_ID",
        message: "Workflow and execution IDs must be positive integers",
      },
    });
  }

  let client;

  try {
    client = await pool.connect();

    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY");

    const workflowResult = await client.query(
      `SELECT id
       FROM workflows
       WHERE id = $1
         AND user_id = $2`,
      [id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    const executionResult = await client.query(
      `SELECT
         id,
         workflow_id,
         status,
         started_at,
         finished_at,
         created_at
       FROM executions
       WHERE id = $1
         AND workflow_id = $2`,
      [executionId, id],
    );

    if (executionResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        error: {
          code: "EXECUTION_NOT_FOUND",
          message: "Execution not found",
        },
      });
    }

    const stepsResult = await client.query(
      `SELECT
         id,
         execution_id,
         workflow_step_id,
         name,
         step_type,
         config,
         retry_policy,
         position,
         status,
         attempts,
         result,
         last_error,
         started_at,
         finished_at
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position ASC`,
      [executionId],
    );

    const dependenciesResult = await client.query(
      `SELECT
         execution_id,
         step_id,
         depends_on_step_id
       FROM execution_step_dependencies
       WHERE execution_id = $1
       ORDER BY step_id, depends_on_step_id`,
      [executionId],
    );

    await client.query("COMMIT");

    return res.status(200).json({
      execution: executionResult.rows[0],
      steps: stepsResult.rows,
      dependencies: dependenciesResult.rows,
    });
  } catch (error) {
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original database error.
      }
    }

    return next(error);
  } finally {
    client?.release();
  }
});

export default router;
