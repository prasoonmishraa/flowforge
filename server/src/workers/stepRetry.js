export function calculateRetryDelay(retryPolicy, failedAttempts) {
  const { initialDelayMs, backoffMultiplier, maxDelayMs } = retryPolicy;

  const delay = initialDelayMs * backoffMultiplier ** (failedAttempts - 1);

  return Math.min(delay, maxDelayMs);
}

export function waitForRetryDelay(delayMs, signal) {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error("Execution aborted"));
  }

  if (delayMs === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", handleAbort);
    };

    const handleAbort = () => {
      cleanup();
      reject(signal.reason ?? new Error("Execution aborted"));
    };

    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", handleAbort);
      resolve();
    }, delayMs);

    signal.addEventListener("abort", handleAbort, { once: true });
  });
}
