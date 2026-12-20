import { afterEach, describe, expect, it, vi } from "vitest";

import { runStepWithTimeout, StepTimeoutError } from "./runStepWithTimeout.js";

describe("runStepWithTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the handler result when it finishes before timeout", async () => {
    const parentController = new AbortController();

    const result = await runStepWithTimeout(
      async (signal) => {
        expect(signal.aborted).toBe(false);
        return { success: true };
      },
      1000,
      parentController.signal,
    );

    expect(result).toEqual({ success: true });
  });

  it("aborts the handler when the timeout expires", async () => {
    vi.useFakeTimers();

    const parentController = new AbortController();

    let handlerSignal;

    const processing = runStepWithTimeout(
      (signal) =>
        new Promise((resolve, reject) => {
          handlerSignal = signal;

          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
      1000,
      parentController.signal,
    );

    const assertion =
      expect(processing).rejects.toBeInstanceOf(StepTimeoutError);

    await vi.advanceTimersByTimeAsync(1000);

    await assertion;

    expect(handlerSignal.aborted).toBe(true);
  });

  it("propagates parent execution cancellation", async () => {
    const parentController = new AbortController();
    const cancellationError = new Error("Execution cancelled");

    let handlerSignal;

    const processing = runStepWithTimeout(
      (signal) =>
        new Promise((resolve, reject) => {
          handlerSignal = signal;

          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
      5000,
      parentController.signal,
    );

    parentController.abort(cancellationError);

    await expect(processing).rejects.toBe(cancellationError);

    expect(handlerSignal.aborted).toBe(true);
  });

  it("waits for the timed-out handler to settle before rejecting", async () => {
    vi.useFakeTimers();

    const parentController = new AbortController();

    let finishHandler;
    let handlerSignal;
    let settled = false;

    const processing = runStepWithTimeout(
      (signal) =>
        new Promise((resolve) => {
          handlerSignal = signal;

          finishHandler = () => {
            settled = true;
            resolve("handler stopped");
          };
        }),
      1000,
      parentController.signal,
    );

    const assertion =
      expect(processing).rejects.toBeInstanceOf(StepTimeoutError);

    await vi.advanceTimersByTimeAsync(1000);

    expect(handlerSignal.aborted).toBe(true);
    expect(settled).toBe(false);

    finishHandler();

    await assertion;

    expect(settled).toBe(true);
  });
});
