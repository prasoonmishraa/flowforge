import express from "express";
import cors from "cors";
import helmet from "helmet";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler.js";
import pool from "./db.js";
import {
  createWorkflowSchema,
  updateWorkflowSchema,
} from "./validators/workflowValidator.js";
import {
  createWorkflowStepSchema,
  updateWorkflowStepSchema,
} from "./validators/workflowStepValidator.js";
import { isValidWorkflowId } from "./utils/validateWorkflowId.js";
import { getOutboxStats } from "./services/getOutboxStats.js";
import { randomUUID } from "node:crypto";
import pinoHttp from "pino-http";
import logger from "./logger.js";
import { checkDependencyHealth } from "./services/checkDependencyHealth.js";
import { getExecutionStats } from "./services/getExecutionStats.js";
import authRoutes from "./routes/authRoutes.js";
import { authenticate } from "./middleware/authenticate.js";
import { createCorsOptions } from "./middleware/corsOptions.js";
import { createAuthRateLimiter } from "./middleware/authRateLimiter.js";
import { httpLogSerializers } from "./middleware/httpLogSerializers.js";
import workflowDependencyRoutes from "./routes/workflowDependencyRoutes.js";
import executionDetailsRoutes from "./routes/executionDetailsRoutes.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();

if (process.env.RENDER === "true") {
  app.set("trust proxy", 1);
}

app.use(helmet());

app.use(cors(createCorsOptions()));

app.use(
  pinoHttp({
    logger: logger.child({
      service: "flowforge-api",
    }),
    genReqId: () => randomUUID(),
    serializers: httpLogSerializers,
  }),
);

app.use((req, res, next) => {
  res.setHeader("X-Request-Id", req.id);
  next();
});

app.post(
  "/api/auth/login",
  createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
  }),
);

app.post(
  "/api/auth/register",
  createAuthRateLimiter({
    windowMs: 60 * 60 * 1000,
    limit: 5,
  }),
);

app.use(express.json({ limit: "100kb" }));
app.use("/api/auth", authRoutes);
app.use("/api/workflows", authenticate);
app.use("/api/workflows/:id/dependencies", workflowDependencyRoutes);
app.use("/api/workflows/:id/executions/:executionId", executionDetailsRoutes);

// Health-check endpoint
app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "flowforge-api",
  });
});

app.get("/api/health/ready", async (req, res, next) => {
  try {
    const health = await checkDependencyHealth();

    res.status(health.status === "ok" ? 200 : 503).json(health);
  } catch (error) {
    next(error);
  }
});

if (process.env.SERVE_CLIENT === "true") {
  app.use("/api/metrics", notFoundHandler);
}

app.get("/api/metrics/outbox", async (req, res, next) => {
  try {
    const stats = await getOutboxStats();

    return res.status(200).json({
      outbox: stats,
    });
  } catch (error) {
    return next(error);
  }
});

app.get("/api/metrics/executions", async (req, res, next) => {
  try {
    const stats = await getExecutionStats();

    return res.status(200).json({
      executions: stats,
    });
  } catch (error) {
    return next(error);
  }
});

app.get("/api/workflows", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, name, description, is_active, created_at
       FROM workflows
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id],
    );

    res.status(200).json({
      workflows: result.rows,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/workflows/:id", async (req, res, next) => {
  if (!isValidWorkflowId(req.params.id)) {
    return res.status(400).json({
      error: {
        code: "INVALID_WORKFLOW_ID",
        message: "Workflow ID must be a positive integer",
      },
    });
  }
  try {
    const result = await pool.query(
      `SELECT id, name, description, is_active, created_at
       FROM workflows
       WHERE id = $1
       AND user_id = $2`,
      [req.params.id, req.user.id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    return res.status(200).json({
      workflow: result.rows[0],
    });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/workflows", async (req, res, next) => {
  const validation = createWorkflowSchema.safeParse(req.body);

  if (!validation.success) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid workflow data",
        details: validation.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  const { name, description } = validation.data;

  try {
    const result = await pool.query(
      `INSERT INTO workflows (name, description, user_id)
   VALUES ($1, $2, $3)
   RETURNING id, name, description, is_active, created_at`,
      [name, description ?? null, req.user.id],
    );

    return res.status(201).json({
      workflow: result.rows[0],
    });
  } catch (error) {
    return next(error);
  }
});

app.patch("/api/workflows/:id", async (req, res, next) => {
  const validation = updateWorkflowSchema.safeParse(req.body);
  if (!isValidWorkflowId(req.params.id)) {
    return res.status(400).json({
      error: {
        code: "INVALID_WORKFLOW_ID",
        message: "Workflow ID must be a positive integer",
      },
    });
  }

  if (!validation.success) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid workflow data",
        details: validation.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  const fields = validation.data;
  const values = [];
  const updates = [];

  for (const [field, value] of Object.entries(fields)) {
    values.push(value);
    updates.push(`${field} = $${values.length}`);
  }

  values.push(req.params.id, req.user.id);

  try {
    const result = await pool.query(
      `UPDATE workflows
   SET ${updates.join(", ")}
   WHERE id = $${values.length - 1}
     AND user_id = $${values.length}
   RETURNING id, name, description, is_active, created_at`,
      values,
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    return res.status(200).json({
      workflow: result.rows[0],
    });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/workflows/:id/steps", async (req, res, next) => {
  // 1. Validate the workflow ID from the URL.
  if (!isValidWorkflowId(req.params.id)) {
    return res.status(400).json({
      error: {
        code: "INVALID_WORKFLOW_ID",
        message: "Workflow ID must be a positive integer",
      },
    });
  }

  // 2. Validate the request body.
  const validation = createWorkflowStepSchema.safeParse(req.body);

  if (!validation.success) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid workflow step data",
        details: validation.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  // 3. Extract validated values.
  const { name, step_type, config, retry_policy, position } = validation.data;

  try {
    // 4. Check whether the parent workflow exists.
    const workflowResult = await pool.query(
      `SELECT id
       FROM workflows
       WHERE id = $1
       AND user_id = $2`,
      [req.params.id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    // 5. Insert the new workflow step.
    const result = await pool.query(
      `INSERT INTO workflow_steps (
     workflow_id,
     name,
     step_type,
     config,
     retry_policy,
     position
   )
   VALUES ($1, $2, $3, $4, $5, $6)
   RETURNING id, workflow_id, name, step_type, config,
             retry_policy, position, created_at, updated_at`,
      [req.params.id, name, step_type, config, retry_policy, position],
    );

    // 6. Return the created step.
    return res.status(201).json({
      step: result.rows[0],
    });
  } catch (error) {
    // 7. Handle duplicate step positions.
    if (
      error.code === "23505" &&
      error.constraint === "workflow_steps_workflow_position_unique"
    ) {
      return res.status(409).json({
        error: {
          code: "STEP_POSITION_CONFLICT",
          message: "A step already exists at this position in the workflow",
        },
      });
    }

    // 8. Handle a workflow deleted during the request.
    if (error.code === "23503") {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    // 9. Forward unexpected errors to centralized error handling.
    return next(error);
  }
});

app.get("/api/workflows/:id/steps", async (req, res, next) => {
  const { id } = req.params;

  if (!isValidWorkflowId(id)) {
    return res.status(400).json({
      error: {
        code: "INVALID_WORKFLOW_ID",
        message: "Workflow ID must be a positive integer",
      },
    });
  }

  try {
    const workflowResult = await pool.query(
      `SELECT id
 FROM workflows
 WHERE id = $1
   AND user_id = $2`,
      [id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    const result = await pool.query(
      `SELECT id, workflow_id, name, step_type, config,
       retry_policy, position, created_at, updated_at
       FROM workflow_steps
       WHERE workflow_id = $1
       ORDER BY position ASC`,
      [id],
    );

    return res.status(200).json({
      steps: result.rows,
    });
  } catch (error) {
    return next(error);
  }
});

app.get("/api/workflows/:id/steps/:stepId", async (req, res, next) => {
  const { id, stepId } = req.params;

  if (!isValidWorkflowId(id) || !isValidWorkflowId(stepId)) {
    return res.status(400).json({
      error: {
        code: "INVALID_ID",
        message: "Workflow ID and step ID must be positive integers",
      },
    });
  }

  try {
    const workflowResult = await pool.query(
      `SELECT id
 FROM workflows
 WHERE id = $1
   AND user_id = $2`,
      [id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    const result = await pool.query(
      `SELECT id, workflow_id, name, step_type, config,
       retry_policy, position, created_at, updated_at
       FROM workflow_steps
       WHERE id = $1
       AND workflow_id = $2`,
      [stepId, id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_STEP_NOT_FOUND",
          message: "Workflow step not found",
        },
      });
    }

    return res.status(200).json({
      step: result.rows[0],
    });
  } catch (error) {
    return next(error);
  }
});

app.patch("/api/workflows/:id/steps/:stepId", async (req, res, next) => {
  const { id, stepId } = req.params;

  if (!isValidWorkflowId(id) || !isValidWorkflowId(stepId)) {
    return res.status(400).json({
      error: {
        code: "INVALID_ID",
        message: "Workflow ID and step ID must be positive integers",
      },
    });
  }

  const validation = updateWorkflowStepSchema.safeParse(req.body);

  if (!validation.success) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid workflow step data",
        details: validation.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  const fields = validation.data;
  const values = [];
  const updates = [];

  for (const [field, value] of Object.entries(fields)) {
    values.push(value);
    updates.push(`${field} = $${values.length}`);
  }

  updates.push("updated_at = NOW()");

  values.push(stepId, id);

  try {
    const workflowResult = await pool.query(
      `SELECT id
 FROM workflows
 WHERE id = $1
   AND user_id = $2`,
      [id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    const result = await pool.query(
      `UPDATE workflow_steps
       SET ${updates.join(", ")}
       WHERE id = $${values.length - 1}
         AND workflow_id = $${values.length}
       RETURNING id, workflow_id, name, step_type, config,
          retry_policy, position, created_at, updated_at`,
      values,
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_STEP_NOT_FOUND",
          message: "Workflow step not found",
        },
      });
    }

    return res.status(200).json({
      step: result.rows[0],
    });
  } catch (error) {
    if (
      error.code === "23505" &&
      error.constraint === "workflow_steps_workflow_position_unique"
    ) {
      return res.status(409).json({
        error: {
          code: "STEP_POSITION_CONFLICT",
          message: "A step already exists at this position in the workflow",
        },
      });
    }

    return next(error);
  }
});

app.delete("/api/workflows/:id/steps/:stepId", async (req, res, next) => {
  const { id, stepId } = req.params;

  if (!isValidWorkflowId(id) || !isValidWorkflowId(stepId)) {
    return res.status(400).json({
      error: {
        code: "INVALID_ID",
        message: "Workflow ID and step ID must be positive integers",
      },
    });
  }

  try {
    const workflowResult = await pool.query(
      `SELECT id
   FROM workflows
   WHERE id = $1
     AND user_id = $2`,
      [id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    const result = await pool.query(
      `DELETE FROM workflow_steps
       WHERE id = $1 AND workflow_id = $2
       RETURNING id, workflow_id, name, step_type, config,
          retry_policy, position, created_at, updated_at`,
      [stepId, id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_STEP_NOT_FOUND",
          message: "Workflow step not found",
        },
      });
    }

    return res.status(200).json({ step: result.rows[0] });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/workflows/:id/executions", async (req, res, next) => {
  if (!isValidWorkflowId(req.params.id)) {
    return res.status(400).json({
      error: {
        code: "INVALID_WORKFLOW_ID",
        message: "Workflow ID must be a positive integer",
      },
    });
  }

  let client;
  let transactionOpen = false;

  try {
    client = await pool.connect();
    await client.query("BEGIN");
    transactionOpen = true;

    const workflowResult = await client.query(
      `SELECT id, is_active
   FROM workflows
   WHERE id = $1
     AND user_id = $2
   FOR UPDATE`,
      [req.params.id, req.user.id],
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

    if (!workflowResult.rows[0].is_active) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        error: {
          code: "WORKFLOW_INACTIVE",
          message: "Cannot execute an inactive workflow",
        },
      });
    }

    const executionResult = await client.query(
      `INSERT INTO executions (workflow_id, status)
       VALUES ($1, $2)
       RETURNING id, workflow_id, status, started_at, finished_at, created_at`,
      [req.params.id, "pending"],
    );
    const execution = executionResult.rows[0];

    await client.query(
      `INSERT INTO execution_steps (
         execution_id,
         workflow_step_id,
         name,
         step_type,
         config,
         retry_policy,
         position
       )
       SELECT
         $1,
         ws.id,
         ws.name,
         ws.step_type,
         ws.config,
         ws.retry_policy,
         ws.position
       FROM workflow_steps ws
       WHERE ws.workflow_id = $2
       ORDER BY ws.position`,
      [execution.id, execution.workflow_id],
    );

    await client.query(
      `INSERT INTO execution_step_dependencies (
         execution_id,
         step_id,
         depends_on_step_id
       )
       SELECT
         $1,
         dependent.id,
         prerequisite.id
       FROM workflow_step_dependencies wsd
       JOIN execution_steps dependent
         ON dependent.execution_id = $1
         AND dependent.workflow_step_id = wsd.step_id
       JOIN execution_steps prerequisite
         ON prerequisite.execution_id = $1
         AND prerequisite.workflow_step_id = wsd.depends_on_step_id
       WHERE wsd.workflow_id = $2`,
      [execution.id, execution.workflow_id],
    );

    await client.query(
      `INSERT INTO outbox_events (
        event_type,
        aggregate_id,
        payload
      )
      VALUES ($1, $2, $3)`,
      [
        "EXECUTION_REQUESTED",
        execution.id,
        JSON.stringify({
          executionId: execution.id,
          requestId: req.id,
        }),
      ],
    );

    await client.query("COMMIT");
    transactionOpen = false;

    return res.status(201).json({
      execution,
    });
  } catch (error) {
    if (client && transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
    }

    return next(error);
  } finally {
    client?.release();
  }
});

app.get("/api/workflows/:id/executions", async (req, res, next) => {
  const { id } = req.params;

  if (!isValidWorkflowId(id)) {
    return res.status(400).json({
      error: {
        code: "INVALID_WORKFLOW_ID",
        message: "Workflow ID must be a positive integer",
      },
    });
  }

  let client;

  try {
    client = await pool.connect();

    const workflowResult = await client.query(
      `SELECT id
   FROM workflows
   WHERE id = $1
     AND user_id = $2`,
      [id, req.user.id],
    );

    if (workflowResult.rows.length === 0) {
      return res.status(404).json({
        error: {
          code: "WORKFLOW_NOT_FOUND",
          message: "Workflow not found",
        },
      });
    }

    const executionsResult = await client.query(
      `SELECT id, workflow_id, status, started_at, finished_at, created_at
       FROM executions
       WHERE workflow_id = $1
       ORDER BY created_at DESC`,
      [id],
    );

    return res.status(200).json({
      executions: executionsResult.rows,
    });
  } catch (error) {
    return next(error);
  } finally {
    client?.release();
  }
});

if (process.env.SERVE_CLIENT === "true") {
  const clientDist = fileURLToPath(
    new URL("../../client/dist/", import.meta.url),
  );

  app.use("/api", notFoundHandler);

  app.use(express.static(clientDist, { index: false }));

  app.get(/.*/, (req, res, next) => {
    if (!req.accepts("html") || path.extname(req.path)) {
      return next();
    }

    res.sendFile(path.join(clientDist, "index.html"));
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
