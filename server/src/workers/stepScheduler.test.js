import { describe, it, expect } from "vitest";

import {
  assertAcyclicDependencies,
  getStepSchedulingDecision,
  InvalidWorkflowGraphError,
} from "./stepScheduler.js";

describe("stepScheduler", () => {
  it("selects a step when all dependencies are completed", () => {
    const steps = [
      { id: "1", position: 1, status: "completed" },
      { id: "2", position: 2, status: "pending" },
    ];

    const dependencies = [{ step_id: "2", depends_on_step_id: "1" }];

    const decision = getStepSchedulingDecision(steps, dependencies);

    expect(decision.nextStep.id).toBe("2");
    expect(decision.blocked).toEqual([]);
  });

  it("does not select a step while a dependency is pending", () => {
    const steps = [
      { id: "1", position: 1, status: "pending" },
      { id: "2", position: 2, status: "pending" },
    ];

    const dependencies = [{ step_id: "2", depends_on_step_id: "1" }];

    const decision = getStepSchedulingDecision(steps, dependencies);

    expect(decision.nextStep.id).toBe("1");
  });

  it("blocks a step when a dependency has exhausted its retries", () => {
    const steps = [
      {
        id: "1",
        position: 1,
        status: "failed",
        attempts: 3,
        retry_policy: { maxAttempts: 3 },
      },
      { id: "2", position: 2, status: "pending" },
    ];

    const dependencies = [{ step_id: "2", depends_on_step_id: "1" }];

    const decision = getStepSchedulingDecision(steps, dependencies);

    expect(decision.blocked).toHaveLength(1);
    expect(decision.blocked[0].id).toBe("2");
    expect(decision.nextStep).toBeNull();
  });

  it("waits for every dependency of a step", () => {
    const steps = [
      { id: "1", position: 1, status: "completed" },
      { id: "2", position: 2, status: "pending" },
      { id: "3", position: 3, status: "pending" },
    ];

    const dependencies = [
      { step_id: "3", depends_on_step_id: "1" },
      { step_id: "3", depends_on_step_id: "2" },
    ];

    const decision = getStepSchedulingDecision(steps, dependencies);

    expect(decision.nextStep.id).toBe("2");
  });

  it("detects a dependency cycle", () => {
    const steps = [{ id: "1" }, { id: "2" }, { id: "3" }];

    const dependencies = [
      { step_id: "2", depends_on_step_id: "1" },
      { step_id: "3", depends_on_step_id: "2" },
      { step_id: "1", depends_on_step_id: "3" },
    ];

    expect(() => assertAcyclicDependencies(steps, dependencies)).toThrow(
      InvalidWorkflowGraphError,
    );
  });

  it("accepts a valid branching DAG", () => {
    const steps = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }];

    const dependencies = [
      { step_id: "2", depends_on_step_id: "1" },
      { step_id: "3", depends_on_step_id: "1" },
      { step_id: "4", depends_on_step_id: "2" },
      { step_id: "4", depends_on_step_id: "3" },
    ];

    expect(() => assertAcyclicDependencies(steps, dependencies)).not.toThrow();
  });

  it("rejects dependencies referencing unknown steps", () => {
    const steps = [{ id: "1" }];

    const dependencies = [{ step_id: "1", depends_on_step_id: "99" }];

    expect(() => assertAcyclicDependencies(steps, dependencies)).toThrow(
      InvalidWorkflowGraphError,
    );
  });

  it("selects a failed step when retry attempts remain", () => {
    const steps = [
      {
        id: "1",
        position: 1,
        status: "failed",
        attempts: 1,
        retry_policy: { maxAttempts: 3 },
      },
    ];

    const decision = getStepSchedulingDecision(steps, []);

    expect(decision.nextStep.id).toBe("1");
    expect(decision.hasUnfinishedSteps).toBe(true);
  });
});
