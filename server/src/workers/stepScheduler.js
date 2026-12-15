export class InvalidWorkflowGraphError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidWorkflowGraphError";
  }
}

function canRetry(step) {
  return (
    step.status === "failed" && step.attempts < step.retry_policy.maxAttempts
  );
}

function hasTerminalFailure(step) {
  return (
    step.status === "failed" && step.attempts >= step.retry_policy.maxAttempts
  );
}

export function assertAcyclicDependencies(steps, dependencies) {
  const stepIds = new Set(steps.map((step) => String(step.id)));
  const inDegree = new Map();
  const dependents = new Map();

  for (const stepId of stepIds) {
    inDegree.set(stepId, 0);
    dependents.set(stepId, []);
  }

  for (const dependency of dependencies) {
    const stepId = String(dependency.step_id);
    const dependsOnStepId = String(dependency.depends_on_step_id);

    if (!stepIds.has(stepId) || !stepIds.has(dependsOnStepId)) {
      throw new InvalidWorkflowGraphError(
        "Dependency references a step outside this execution",
      );
    }

    if (stepId === dependsOnStepId) {
      throw new InvalidWorkflowGraphError("A step cannot depend on itself");
    }

    inDegree.set(stepId, inDegree.get(stepId) + 1);
    dependents.get(dependsOnStepId).push(stepId);
  }

  const queue = [];

  for (const [stepId, degree] of inDegree) {
    if (degree === 0) {
      queue.push(stepId);
    }
  }

  let visitedCount = 0;

  while (queue.length > 0) {
    const stepId = queue.shift();
    visitedCount += 1;

    for (const dependentId of dependents.get(stepId)) {
      const nextDegree = inDegree.get(dependentId) - 1;
      inDegree.set(dependentId, nextDegree);

      if (nextDegree === 0) {
        queue.push(dependentId);
      }
    }
  }

  if (visitedCount !== stepIds.size) {
    throw new InvalidWorkflowGraphError("Workflow contains a dependency cycle");
  }
}

export function getStepSchedulingDecision(steps, dependencies) {
  const stepsById = new Map(steps.map((step) => [String(step.id), step]));

  const dependenciesByStep = new Map();

  for (const dependency of dependencies) {
    const stepId = String(dependency.step_id);
    const dependsOnStepId = String(dependency.depends_on_step_id);

    if (!dependenciesByStep.has(stepId)) {
      dependenciesByStep.set(stepId, []);
    }

    dependenciesByStep.get(stepId).push(dependsOnStepId);
  }

  const blocked = [];
  const eligible = [];

  for (const step of steps) {
    const isPending = step.status === "pending";
    const isRetryableFailure = canRetry(step);

    if (!isPending && !isRetryableFailure) {
      continue;
    }

    const prerequisiteIds = dependenciesByStep.get(String(step.id)) ?? [];

    const prerequisites = prerequisiteIds.map((id) => stepsById.get(id));

    if (
      prerequisites.some(
        (prerequisite) =>
          prerequisite.status === "skipped" || hasTerminalFailure(prerequisite),
      )
    ) {
      if (isPending) {
        blocked.push(step);
      }
      continue;
    }

    if (
      prerequisites.every((prerequisite) => prerequisite.status === "completed")
    ) {
      eligible.push(step);
    }
  }

  eligible.sort(
    (a, b) =>
      a.position - b.position || String(a.id).localeCompare(String(b.id)),
  );

  return {
    blocked,
    nextStep: eligible[0] ?? null,
    hasUnfinishedSteps: steps.some(
      (step) =>
        step.status === "pending" ||
        step.status === "running" ||
        canRetry(step),
    ),
  };
}
