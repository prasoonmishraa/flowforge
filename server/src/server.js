import "dotenv/config";
import app from "./app.js";
import pool from "./db.js";
import logger from "./logger.js";
import { redis as healthRedis } from "./services/checkDependencyHealth.js";

const PORT = process.env.PORT || 5001;
const SHUTDOWN_TIMEOUT = 8000;
const HTTP_DRAIN_TIMEOUT = 3000;

const apiLogger = logger.child({
  service: "flowforge-api",
});

const server = app.listen(PORT, "0.0.0.0", () => {
  apiLogger.info({ port: PORT }, "FlowForge API started");
});

let shutdownRequested = false;

async function closeHttpServer() {
  let forcedDrain = false;

  const drainTimeout = setTimeout(() => {
    forcedDrain = true;

    apiLogger.warn("HTTP drain deadline reached");

    server.closeAllConnections();
  }, HTTP_DRAIN_TIMEOUT);

  try {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });

      server.closeIdleConnections();
    });

    return forcedDrain;
  } finally {
    clearTimeout(drainTimeout);
  }
}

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
    const forcedDrain = await closeHttpServer();

    apiLogger.info("HTTP server closed");

    healthRedis.disconnect();

    apiLogger.info("Health Redis connection closed");

    await pool.end();

    apiLogger.info("PostgreSQL pool closed");

    if (forcedDrain) {
      apiLogger.warn("API shut down after forced HTTP drain");

      process.exitCode = 1;
    } else {
      apiLogger.info("API shut down successfully");

      process.exitCode = 0;
    }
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
