import "dotenv/config";
import { Queue } from "bullmq";
import { createRedisOptions } from "../config/connections.js";

const executionQueue = new Queue("execution", {
  connection: {
    ...createRedisOptions(),
  },
});

export default executionQueue;
