const stepHandlers = new Map();

export function registerStepHandler(stepType, handler) {
  if (typeof stepType !== "string" || !stepType.trim()) {
    throw new Error("Step type must be a non-empty string");
  }

  if (typeof handler !== "function") {
    throw new Error("Step handler must be a function");
  }

  if (stepHandlers.has(stepType)) {
    throw new Error(`Handler already registered for step type: ${stepType}`);
  }

  stepHandlers.set(stepType, handler);
}

export function getStepHandler(stepType) {
  const handler = stepHandlers.get(stepType);

  if (!handler) {
    throw new Error(`No handler registered for step type: ${stepType}`);
  }

  return handler;
}
