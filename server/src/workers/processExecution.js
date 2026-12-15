import pool from "../db.js";
import { claimExecution } from "./claimExecution.js";
import { renewExecutionLease } from "./renewExecutionLease.js";
import { runWithHeartbeat } from "./runWithHeartbeat.js";
import logger from "../logger.js";
import { processExecutionSteps } from "./processExecutionSteps.js";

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
      skippedSteps: stepSummary.skippedSteps,
      failedSteps: stepSummary.failedSteps.length,
    },
    "Workflow steps processed",
  );

  const finalStatus = stepSummary.status;

  const completionResult = await pool.query(
    `UPDATE executions
     SET status = $3,
         finished_at = NOW(),
         worker_token = NULL,
         locked_until = NULL,
         last_heartbeat_at = NULL
     WHERE id = $1
       AND status = 'running'
       AND worker_token = $2
       AND locked_until > NOW()
     RETURNING id`,
    [executionId, workerToken, finalStatus],
  );

  if (completionResult.rowCount === 0) {
    throw new Error(
      `Execution ${executionId} could not be marked ${finalStatus}: lease was lost`,
    );
  }

  if (finalStatus === "failed") {
    executionLogger.error(
      { failedSteps: stepSummary.failedSteps },
      "Execution failed because one or more workflow steps exhausted their retry policies",
    );

    return {
      executionId,
      status: "failed",
      failedSteps: stepSummary.failedSteps,
      completedSteps: stepSummary.completedSteps,
      skippedSteps: stepSummary.skippedSteps,
    };
  }

  executionLogger.info("Execution processing completed");

  return {
    executionId,
    status: "completed",
    completedSteps: stepSummary.completedSteps,
    skippedSteps: stepSummary.skippedSteps,
  };
}
