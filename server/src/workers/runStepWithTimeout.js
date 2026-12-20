export class StepTimeoutError extends Error {
  constructor(timeoutMs) {
    super(`Step handler timed out after ${timeoutMs}ms`);
    this.name = "StepTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export async function runStepWithTimeout(handler, timeoutMs, parentSignal) {
  if (parentSignal.aborted) {
    throw parentSignal.reason ?? new Error("Execution aborted");
  }

  const controller = new AbortController();

  let timeoutId;
  let timedOut = false;
  let timeoutError;
  let rejectParentAbort;

  const abortFromParent = () => {
    controller.abort(parentSignal.reason ?? new Error("Execution aborted"));
  };

  parentSignal.addEventListener("abort", abortFromParent, { once: true });

  const handlerPromise = new Promise((resolve, reject) => {
    try {
      resolve(handler(controller.signal));
    } catch (error) {
      reject(error);
    }
  });

  const timeoutPromise = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      timeoutError = new StepTimeoutError(timeoutMs);

      controller.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMs);
  });

  const parentAbortPromise = new Promise((resolve, reject) => {
    rejectParentAbort = () => {
      reject(parentSignal.reason ?? new Error("Execution aborted"));
    };

    parentSignal.addEventListener("abort", rejectParentAbort, {
      once: true,
    });
  });

  try {
    return await Promise.race([
      handlerPromise,
      timeoutPromise,
      parentAbortPromise,
    ]);
  } catch (error) {
    if (timedOut) {
      await handlerPromise.catch(() => {});
      throw timeoutError;
    }

    if (parentSignal.aborted) {
      abortFromParent();
      await handlerPromise.catch(() => {});
      throw parentSignal.reason ?? error;
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);

    parentSignal.removeEventListener("abort", abortFromParent);

    if (rejectParentAbort) {
      parentSignal.removeEventListener("abort", rejectParentAbort);
    }
  }
}
