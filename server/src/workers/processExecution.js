import pool from "../db.js";
import { claimExecution } from "./claimExecution.js";
import { renewExecutionLease } from "./renewExecutionLease.js";
import { runWithHeartbeat } from "./runWithHeartbeat.js";
import logger from "../logger.js";
import {
  processExecutionSteps,
  StepRetryExhaustedError,
} from "./processExecutionSteps.js";

export async function processExecution(job) {
  const { executionId, requestId } = job.data;

  const executionLogger = logger.child({
    service: "flowforge-worker",
    executionId,
    requestId,
  });

  const claim = await claimExecution(executionId);

  if (!claim) {
    return {
      executionId,
      skipped: true,
      reason: "execution_not_claimable",
    };
  }

  const { worker_token: workerToken } = claim;

  try {
    await job.updateData({
      ...job.data,
      workerToken,
    });
  } catch (error) {
    try {
      const releaseResult = await pool.query(
        `UPDATE executions
         SET status = 'pending',
             worker_token = NULL,
             locked_until = NULL,
             last_heartbeat_at = NULL
         WHERE id = $1
           AND status = 'running'
           AND worker_token = $2
         RETURNING id`,
        [executionId, workerToken],
      );

      if (releaseResult.rowCount === 0) {
        executionLogger.warn(
          "Could not release execution: worker ownership was lost",
        );
      }
    } catch (releaseError) {
      if (error instanceof Error) {
        error.releaseError = releaseError;
      }

      executionLogger.error(
        { err: releaseError },
        "Failed to release execution",
      );
    }

    throw error;
  }

  executionLogger.info("Execution processing started");

  const renewalResult = await renewExecutionLease(executionId, workerToken);

  if (!renewalResult) {
    throw new Error(`Execution ${executionId} lost its lease`);
  }

  let stepSummary;

  try {
    stepSummary = await runWithHeartbeat(executionId, workerToken, (signal) =>
      processExecutionSteps(executionId, workerToken, signal),
    );
  } catch (error) {
    if (error instanceof StepRetryExhaustedError) {
      const failureResult = await pool.query(
        `UPDATE executions
         SET status = 'failed',
             finished_at = NOW(),
             worker_token = NULL,
             locked_until = NULL,
             last_heartbeat_at = NULL
         WHERE id = $1
           AND status = 'running'
           AND worker_token = $2
           AND locked_until > NOW()
         RETURNING id`,
        [executionId, workerToken],
      );

      if (failureResult.rowCount === 0) {
        throw new Error(
          `Execution ${executionId} could not be marked failed: lease was lost`,
        );
      }

      executionLogger.error(
        {
          failedStepId: error.stepId,
          failedStepName: error.stepName,
          attempts: error.attempts,
          err: error,
        },
        "Execution failed because a step exhausted its retry policy",
      );

      return {
        executionId,
        status: "failed",
        failedStepId: error.stepId,
        failedStepName: error.stepName,
        attempts: error.attempts,
      };
    }

    const maxAttempts = job.opts.attempts ?? 1;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    if (!isFinalAttempt) {
      try {
        const leaseResult = await pool.query(
          `UPDATE executions
           SET locked_until = NOW(),
               last_heartbeat_at = NOW()
           WHERE id = $1
             AND status = 'running'
             AND worker_token = $2
             AND locked_until > NOW()
           RETURNING id`,
          [executionId, workerToken],
        );

        if (leaseResult.rowCount === 0) {
          executionLogger.warn(
            "Could not expire execution lease for retry: worker ownership was lost",
          );
        } else {
          executionLogger.warn(
            { attemptsMade: job.attemptsMade },
            "Step processing failed; execution lease expired for retry",
          );
        }
      } catch (leaseError) {
        executionLogger.error(
          { err: leaseError },
          "Failed to expire execution lease for retry",
        );
      }
    }

    throw error;
  }

  executionLogger.info(
    {
      totalSteps: stepSummary.totalSteps,
      completedSteps: stepSummary.completedSteps,
    },
    "Workflow steps processed",
  );

  const completionResult = await pool.query(
    `UPDATE executions
     SET status = 'completed',
         finished_at = NOW(),
         worker_token = NULL,
         locked_until = NULL,
         last_heartbeat_at = NULL
     WHERE id = $1
       AND status = 'running'
       AND worker_token = $2
       AND locked_until > NOW()
     RETURNING id`,
    [executionId, workerToken],
  );

  if (completionResult.rowCount === 0) {
    throw new Error(`Execution ${executionId} could not be marked completed`);
  }

  executionLogger.info("Execution processing completed");

  return {
    executionId,
    status: "completed",
  };
}
