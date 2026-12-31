import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const serverDirectory = fileURLToPath(new URL("../../", import.meta.url));

const services = [
  {
    name: "api",
    entry: "src/server.js",
  },
  {
    name: "worker",
    entry: "src/workers/executionWorker.js",
  },
  {
    name: "publisher",
    entry: "src/workers/outboxPublisher.js",
  },
];

const children = new Map();

let shuttingDown = false;
let shutdownTimer;

function shutdown(reason, exitCode = 0) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  process.exitCode = exitCode;

  console.log(`[supervisor] Shutting down: ${reason}`);

  for (const child of children.values()) {
    child.kill("SIGTERM");
  }

  if (children.size === 0) {
    return;
  }

  shutdownTimer = setTimeout(() => {
    console.error("[supervisor] Shutdown deadline exceeded");

    process.exitCode = 1;

    for (const child of children.values()) {
      child.kill("SIGKILL");
    }
  }, 20_000);
}

for (const service of services) {
  const child = spawn(process.execPath, [service.entry], {
    cwd: serverDirectory,
    env: process.env,
    stdio: "inherit",
  });

  children.set(service.name, child);

  console.log(`[supervisor] Started ${service.name}`);

  child.on("error", (error) => {
    console.error(`[supervisor] ${service.name} failed:`, error.message);

    shutdown(`${service.name} failed`, 1);
  });

  child.on("close", (code, signal) => {
    children.delete(service.name);
    if (shuttingDown && (code !== 0 || signal)) {
      process.exitCode = 1;
    }

    console.log(`[supervisor] ${service.name} exited`, { code, signal });

    if (!shuttingDown) {
      shutdown(`${service.name} exited unexpectedly`, 1);
    }

    if (children.size === 0) {
      clearTimeout(shutdownTimer);
    }
  });
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  shutdown("SIGINT");
});
