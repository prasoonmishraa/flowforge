import "dotenv/config";
import { Queue } from "bullmq";

const executionQueue = new Queue("execution", {
  connection: {
    host: process.env.REDIS_HOST,
    port: Number(process.env.REDIS_PORT),
  },
});

export default executionQueue;
