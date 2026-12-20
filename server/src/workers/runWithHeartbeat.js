import { renewExecutionLease } from "./renewExecutionLease.js";

const HEARTBEAT_INTERVAL_MS = 20_000;

export async function runWithHeartbeat(executionId, workerToken, task) {
  const controller = new AbortController();

  let timer;
  let active = true;
  let rejectHeartbeat;

  const heartbeatFailure = new Promise((resolve, reject) => {
    rejectHeartbeat = reject;
  });

  const scheduleHeartbeat = () => {
    if (!active) return;

    timer = setTimeout(async () => {
      try {
        const result = await renewExecutionLease(executionId, workerToken);

        if (!active) return;

        if (!result) {
          throw new Error(`Execution ${executionId} lost its lease`);
        }

        scheduleHeartbeat();
      } catch (error) {
        if (!active) return;

        controller.abort(error);
        rejectHeartbeat(error);
      }
    }, HEARTBEAT_INTERVAL_MS);
  };

  scheduleHeartbeat();

  try {
    return await Promise.race([task(controller.signal), heartbeatFailure]);
  } finally {
    active = false;
    clearTimeout(timer);
    controller.abort();
  }
}
