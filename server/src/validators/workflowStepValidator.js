import { z } from "zod";

export const stepRetryPolicySchema = z
  .object({
    maxAttempts: z.number().int().min(1).max(10),
    initialDelayMs: z.number().int().min(0).max(60000),
    backoffMultiplier: z.number().min(1).max(10),
    maxDelayMs: z.number().int().min(0).max(300000),
    timeoutMs: z.number().int().min(1).max(300000).default(30000),
  })
  .refine((policy) => policy.maxDelayMs >= policy.initialDelayMs, {
    message: "maxDelayMs must be greater than or equal to initialDelayMs",
    path: ["maxDelayMs"],
  });

const defaultRetryPolicy = {
  maxAttempts: 3,
  initialDelayMs: 1000,
  backoffMultiplier: 2,
  maxDelayMs: 10000,
  timeoutMs: 30000,
};

export const createWorkflowStepSchema = z.object({
  name: z.string().trim().min(1).max(150),
  step_type: z.string().trim().min(1).max(100),
  config: z.record(z.string(), z.unknown()).default({}),
  retry_policy: stepRetryPolicySchema.default(defaultRetryPolicy),
  position: z.number().int().positive(),
});

export const updateWorkflowStepSchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),
    step_type: z.string().trim().min(1).max(100).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    retry_policy: stepRetryPolicySchema.optional(),
    position: z.number().int().positive().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });
