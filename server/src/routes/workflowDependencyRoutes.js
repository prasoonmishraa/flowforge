import { Router } from "express";

import pool from "../db.js";

const router = Router({ mergeParams: true });

const MAX_BIGINT = 9223372036854775807n;

function normalizeId(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    return null;
  }

  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }

  const id = String(value);

  if (!/^[1-9][0-9]*$/.test(id) || id.length > 19) {
    return null;
  }

  if (BigInt(id) > MAX_BIGINT) {
    return null;
  }

  return id;
}

function errorResponse(status, code, message) {
  return {
    status,
    body: {
      error: {
        code,
        message,
      },
    },
  };
}

function sendResult(res, result) {
  return res.status(result.status).json(result.body);
}

async function withOwnedWorkflow(workflowId, userId, operation) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const workflowResult = await client.query(
      `SELECT id
       FROM workflows
       WHERE id = $1
         AND user_id = $2
       FOR UPDATE`,
      [workflowId, userId],
    );

    if (workflowResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return errorResponse(404, "WORKFLOW_NOT_FOUND", "Workflow not found");
    }

    const result = await operation(client);

    if (result.status >= 400) {
      await client.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
    }

    return result;
  } catch (error) {
    await client.query("ROLLBACK");

    throw error;
  } finally {
    client.release();
  }
}

router.get("/", async (req, res, next) => {
  const workflowId = normalizeId(req.params.id);

  if (!workflowId) {
    return sendResult(
      res,
      errorResponse(
        400,
        "INVALID_WORKFLOW_ID",
        "Workflow ID must be a positive integer",
      ),
    );
  }

  try {
    const workflowResult = await pool.query(
      `SELECT id
       FROM workflows
       WHERE id = $1
         AND user_id = $2`,
      [workflowId, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return sendResult(
        res,
        errorResponse(404, "WORKFLOW_NOT_FOUND", "Workflow not found"),
      );
    }

    const result = await pool.query(
      `SELECT workflow_id, step_id, depends_on_step_id
       FROM workflow_step_dependencies
       WHERE workflow_id = $1
       ORDER BY step_id, depends_on_step_id`,
      [workflowId],
    );

    return res.status(200).json({
      dependencies: result.rows,
    });
  } catch (error) {
    return next(error);
  }
});

router.post("/", async (req, res, next) => {
  const workflowId = normalizeId(req.params.id);

  const stepId = normalizeId(req.body?.step_id);

  const dependsOnStepId = normalizeId(req.body?.depends_on_step_id);

  if (!workflowId || !stepId || !dependsOnStepId) {
    return sendResult(
      res,
      errorResponse(
        400,
        "INVALID_DEPENDENCY",
        "Workflow and step IDs must be positive integers",
      ),
    );
  }

  try {
    const result = await withOwnedWorkflow(
      workflowId,
      req.user.id,
      async (client) => {
        if (stepId === dependsOnStepId) {
          return errorResponse(
            400,
            "SELF_DEPENDENCY",
            "A step cannot depend on itself",
          );
        }

        const stepsResult = await client.query(
          `SELECT id
           FROM workflow_steps
           WHERE workflow_id = $1
             AND id IN ($2, $3)
           ORDER BY id
           FOR KEY SHARE`,
          [workflowId, stepId, dependsOnStepId],
        );

        if (stepsResult.rows.length !== 2) {
          return errorResponse(
            404,
            "WORKFLOW_STEP_NOT_FOUND",
            "Both steps must belong to this workflow",
          );
        }

        const cycleResult = await client.query(
          `WITH RECURSIVE prerequisites(id) AS (
             SELECT $3::bigint

             UNION

             SELECT dependency.depends_on_step_id
             FROM workflow_step_dependencies dependency
             INNER JOIN prerequisites
               ON dependency.step_id = prerequisites.id
             WHERE dependency.workflow_id = $1
           )
           SELECT EXISTS (
             SELECT 1
             FROM prerequisites
             WHERE id = $2::bigint
           ) AS has_cycle`,
          [workflowId, stepId, dependsOnStepId],
        );

        if (cycleResult.rows[0].has_cycle) {
          return errorResponse(
            409,
            "DEPENDENCY_CYCLE",
            "This dependency would create a circular workflow",
          );
        }

        const insertResult = await client.query(
          `INSERT INTO workflow_step_dependencies (
             workflow_id,
             step_id,
             depends_on_step_id
           )
           VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING
           RETURNING workflow_id, step_id, depends_on_step_id`,
          [workflowId, stepId, dependsOnStepId],
        );

        if (insertResult.rows.length === 0) {
          return errorResponse(
            409,
            "DEPENDENCY_ALREADY_EXISTS",
            "This dependency already exists",
          );
        }

        return {
          status: 201,
          body: {
            dependency: insertResult.rows[0],
          },
        };
      },
    );

    return sendResult(res, result);
  } catch (error) {
    return next(error);
  }
});

router.delete("/:stepId/:dependsOnStepId", async (req, res, next) => {
  const workflowId = normalizeId(req.params.id);

  const stepId = normalizeId(req.params.stepId);

  const dependsOnStepId = normalizeId(req.params.dependsOnStepId);

  if (!workflowId || !stepId || !dependsOnStepId) {
    return sendResult(
      res,
      errorResponse(
        400,
        "INVALID_DEPENDENCY",
        "Workflow and step IDs must be positive integers",
      ),
    );
  }

  try {
    const result = await withOwnedWorkflow(
      workflowId,
      req.user.id,
      async (client) => {
        const deleteResult = await client.query(
          `DELETE FROM workflow_step_dependencies
             WHERE workflow_id = $1
               AND step_id = $2
               AND depends_on_step_id = $3
             RETURNING workflow_id, step_id, depends_on_step_id`,
          [workflowId, stepId, dependsOnStepId],
        );

        if (deleteResult.rows.length === 0) {
          return errorResponse(
            404,
            "DEPENDENCY_NOT_FOUND",
            "Workflow dependency not found",
          );
        }

        return {
          status: 200,
          body: {
            dependency: deleteResult.rows[0],
          },
        };
      },
    );

    return sendResult(res, result);
  } catch (error) {
    return next(error);
  }
});

export default router;
