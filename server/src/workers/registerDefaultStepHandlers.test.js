import { describe, expect, it } from "vitest";

import "./registerDefaultStepHandlers.js";
import { getStepHandler } from "./stepHandlers.js";

describe("default step handlers", () => {
  it("registers the compress handler", async () => {
    const handler = getStepHandler("compress");

    const result = await handler({
      config: { quality: "high" },
      signal: new AbortController().signal,
    });

    expect(result).toEqual({
      message: "Video compression simulated successfully",
      config: { quality: "high" },
    });
  });

  it("registers the thumbnail handler", async () => {
    const handler = getStepHandler("thumbnail");

    const result = await handler({
      config: { width: 1280, height: 720 },
      signal: new AbortController().signal,
    });

    expect(result).toEqual({
      message: "Thumbnail generation simulated successfully",
      config: { width: 1280, height: 720 },
    });
  });

  it("rejects an already-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort(new Error("Execution aborted"));

    const handler = getStepHandler("compress");

    await expect(
      handler({
        config: {},
        signal: controller.signal,
      }),
    ).rejects.toThrow("Execution aborted");
  });
});
