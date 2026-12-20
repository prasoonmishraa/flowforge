import pool from "../db.js";
import { getStepHandler } from "./stepHandlers.js";
import { calculateRetryDelay, waitForRetryDelay } from "./stepRetry.js";
import { runStepWithTimeout } from "./runStepWithTimeout.js";
import {
  assertAcyclicDependencies,
  getStepSchedulingDecision,
} from "./stepScheduler.js";
import "./registerDefaultStepHandlers.js";

const DEFAULT_STEP_TIMEOUT_MS = 30000;

function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function processExecutionSteps(executionId, workerToken, signal) {
  const [stepsResult, dependenciesResult] = await Promise.all([
    pool.query(
      `SELECT
         id,
         name,
         step_type,
         config,
         retry_policy,
         position,
         status,
         attempts
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    ),
    pool.query(
      `SELECT step_id, depends_on_step_id
       FROM execution_step_dependencies
       WHERE execution_id = $1`,
      [executionId],
    ),
  ]);

  const dependencies = dependenciesResult.rows;

  assertAcyclicDependencies(stepsResult.rows, dependencies);

  while (true) {
    if (signal.aborted) {
      throw signal.reason ?? new Error("Execution aborted");
    }

    const currentStepsResult = await pool.query(
      `SELECT
         id,
         name,
         step_type,
         config,
         retry_policy,
         position,
         status,
         attempts
       FROM execution_steps
       WHERE execution_id = $1
       ORDER BY position`,
      [executionId],
    );

    const steps = currentStepsResult.rows;
    const decision = getStepSchedulingDecision(steps, dependencies);

    for (const blockedStep of decision.blocked) {
      const skipResult = await pool.query(
        `UPDATE execution_steps es
         SET status = 'skipped',
             last_error = 'Skipped because a dependency did not complete',
             finished_at = NOW(),
             updated_at = NOW()
         WHERE es.id = $1
           AND es.execution_id = $2
           AND es.status = 'pending'
           AND EXISTS (
             SELECT 1
             FROM executions e
             WHERE e.id = es.execution_id
               AND e.status = 'running'
               AND e.worker_token = $3
               AND e.locked_until > NOW()
           )
         RETURNING es.id`,
        [blockedStep.id, executionId, workerToken],
      );

      if (skipResult.rowCount === 0) {
        throw new Error(
          `Cannot skip step ${blockedStep.id}: execution lease was lost or step status changed`,
        );
      }
    }

    if (decision.blocked.length > 0) {
      continue;
    }

    if (!decision.nextStep) {
      if (!decision.hasUnfinishedSteps) {
        break;
      }

      throw new Error(
        `Execution ${executionId} has unfinished steps but none are eligible to run`,
      );
    }

    const step = decision.nextStep;
    const handler = getStepHandler(step.step_type);
    const retryPolicy = step.retry_policy;
    const timeoutMs = retryPolicy.timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
    const idempotencyKey = `flowforge:execution:${executionId}:step:${step.id}`;

    let stepFailed = false;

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

      try {
        result = await runStepWithTimeout(
          (stepSignal) =>
            handler({
              config: step.config,
              signal: stepSignal,
              idempotencyKey,
              executionId,
              stepExecutionId: step.id,
              attempt,
            }),
          timeoutMs,
          signal,
        );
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
          stepFailed = true;
          break;
        }

        const delayMs = calculateRetryDelay(retryPolicy, attempt);
        await waitForRetryDelay(delayMs, signal);
        continue;
      }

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

      break;
    }

    if (stepFailed) {
      continue;
    }
  }

  const finalStepsResult = await pool.query(
    `SELECT id, name, status, attempts, last_error
     FROM execution_steps
     WHERE execution_id = $1
     ORDER BY position`,
    [executionId],
  );

  const finalSteps = finalStepsResult.rows;
  const completedSteps = finalSteps.filter(
    (step) => step.status === "completed",
  ).length;
  const skippedSteps = finalSteps.filter(
    (step) => step.status === "skipped",
  ).length;
  const failedSteps = finalSteps
    .filter((step) => step.status === "failed")
    .map((step) => ({
      stepId: step.id,
      stepName: step.name,
      attempts: step.attempts,
      error: step.last_error,
    }));

  return {
    executionId,
    totalSteps: finalSteps.length,
    completedSteps,
    skippedSteps,
    failedSteps,
    status: failedSteps.length > 0 ? "failed" : "completed",
  };
}
