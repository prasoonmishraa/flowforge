import { registerStepHandler } from "./stepHandlers.js";

registerStepHandler("compress", async ({ config, signal }) => {
  if (signal.aborted) {
    throw signal.reason || new Error("Step aborted");
  }

  return {
    message: "Video compression simulated successfully",
    config,
  };
});

registerStepHandler("thumbnail", async ({ config, signal }) => {
  if (signal.aborted) {
    throw signal.reason || new Error("Step aborted");
  }

  return {
    message: "Thumbnail generation simulated successfully",
    config,
  };
});
