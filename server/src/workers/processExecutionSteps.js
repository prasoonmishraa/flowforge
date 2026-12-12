import pool from "../db.js";
import { getStepHandler } from "./stepHandlers.js";
import { calculateRetryDelay, waitForRetryDelay } from "./stepRetry.js";
import "./registerDefaultStepHandlers.js";

function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export class StepRetryExhaustedError extends Error {
  constructor(stepId, stepName, attempts, cause) {
    super(
      `Step "${stepName}" (${stepId}) failed after ${attempts} attempts: ${getErrorMessage(cause)}`,
      { cause },
    );

    this.name = "StepRetryExhaustedError";
    this.stepId = stepId;
    this.stepName = stepName;
    this.attempts = attempts;
  }
}

export async function processExecutionSteps(executionId, workerToken, signal) {
  const stepsResult = await pool.query(
    `SELECT
       id,
       name,
       step_type,
       config,
       retry_policy,
       position,
       status
     FROM execution_steps
     WHERE execution_id = $1
     ORDER BY position`,
    [executionId],
  );

  const steps = stepsResult.rows;
  let completedCount = 0;

  for (const step of steps) {
    if (step.status === "completed" || step.status === "skipped") {
      completedCount++;
      continue;
    }

    if (signal.aborted) {
      throw signal.reason ?? new Error("Execution aborted");
    }

    const handler = getStepHandler(step.step_type);
    const retryPolicy = step.retry_policy;
    const idempotencyKey = `flowforge:execution:${executionId}:step:${step.id}`;

    while (true) {
      if (signal.aborted) {
        throw signal.reason ?? new Error("Execution aborted");
      }

      const startResult = await pool.query(
        `UPDATE execution_steps es
         SET status = 'running',
             attempts = attempts + 1,
             started_at = COALESCE(started_at, NOW()),
             finished_at = NULL,
             last_error = NULL,
             updated_at = NOW()
         WHERE es.id = $1
           AND es.execution_id = $2
           AND es.status IN ('pending', 'failed')
           AND es.attempts < $4
           AND EXISTS (
             SELECT 1
             FROM executions e
             WHERE e.id = es.execution_id
               AND e.status = 'running'
               AND e.worker_token = $3
               AND e.locked_until > NOW()
           )
         RETURNING es.id, es.attempts`,
        [step.id, executionId, workerToken, retryPolicy.maxAttempts],
      );

      if (startResult.rowCount === 0) {
        throw new Error(
          `Cannot start step ${step.id}: step is not eligible to run, retry limit reached, or execution lease was lost`,
        );
      }

      const attempt = startResult.rows[0].attempts;
      let result;

      // Only handler errors enter the step retry path.
      try {
        result = await handler({
          config: step.config,
          signal,
          idempotencyKey,
          executionId,
          stepExecutionId: step.id,
          attempt,
        });
      } catch (error) {
        if (signal.aborted) {
          throw signal.reason ?? error;
        }

        const failureResult = await pool.query(
          `UPDATE execution_steps es
           SET status = 'failed',
               last_error = $1,
               finished_at = NOW(),
               updated_at = NOW()
           WHERE es.id = $2
             AND es.execution_id = $3
             AND es.status = 'running'
             AND EXISTS (
               SELECT 1
               FROM executions e
               WHERE e.id = es.execution_id
                 AND e.status = 'running'
                 AND e.worker_token = $4
                 AND e.locked_until > NOW()
             )
           RETURNING es.id`,
          [getErrorMessage(error), step.id, executionId, workerToken],
        );

        if (failureResult.rowCount === 0) {
          throw error;
        }

        if (attempt >= retryPolicy.maxAttempts) {
          throw new StepRetryExhaustedError(step.id, step.name, attempt, error);
        }

        const delayMs = calculateRetryDelay(retryPolicy, attempt);

        await waitForRetryDelay(delayMs, signal);
        continue;
      }

      // A successful handler must not be rerun because result persistence failed.
      if (signal.aborted) {
        throw signal.reason ?? new Error("Execution aborted");
      }

      const completionResult = await pool.query(
        `UPDATE execution_steps es
         SET status = 'completed',
             result = $1,
             finished_at = NOW(),
             last_error = NULL,
             updated_at = NOW()
         WHERE es.id = $2
           AND es.execution_id = $3
           AND es.status = 'running'
           AND EXISTS (
             SELECT 1
             FROM executions e
             WHERE e.id = es.execution_id
               AND e.status = 'running'
               AND e.worker_token = $4
               AND e.locked_until > NOW()
           )
         RETURNING es.id`,
        [JSON.stringify(result ?? null), step.id, executionId, workerToken],
      );

      if (completionResult.rowCount === 0) {
        throw new Error(
          `Cannot complete step ${step.id}: execution lease was lost`,
        );
      }

      completedCount++;
      break;
    }
  }

  return {
    executionId,
    totalSteps: steps.length,
    completedSteps: completedCount,
  };
}
