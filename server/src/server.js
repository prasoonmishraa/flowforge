import "dotenv/config";
import app from "./app.js";
import pool from "./db.js";
import executionQueue from "./queues/executionQueue.js";
import logger from "./logger.js";
import { redis as healthRedis } from "./services/checkDependencyHealth.js";

const PORT = process.env.PORT || 5001;
const SHUTDOWN_TIMEOUT = 8000;

const apiLogger = logger.child({
  service: "flowforge-api",
});

const server = app.listen(PORT, () => {
  apiLogger.info({ port: PORT }, "FlowForge API started");
});

let shutdownRequested = false;

async function shutdown(signal) {
  if (shutdownRequested) {
    return;
  }

  shutdownRequested = true;

  apiLogger.info({ signal }, "Shutting down API");

  const timeout = setTimeout(() => {
    apiLogger.error("API shutdown deadline exceeded");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT);

  timeout.unref();

  try {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });

    healthRedis.disconnect();

    const results = await Promise.allSettled([
      executionQueue.close(),
      pool.end(),
    ]);

    if (results.some((result) => result.status === "rejected")) {
      throw new Error("Failed to close API resources");
    }

    apiLogger.info("API shut down successfully");
    process.exitCode = 0;
  } catch (error) {
    apiLogger.error({ err: error }, "API shutdown failed");
    process.exitCode = 1;
  }
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
