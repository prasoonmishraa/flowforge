import { beforeEach, describe, expect, it } from "vitest";
import { registerStepHandler, getStepHandler } from "./stepHandlers.js";

describe("step handler registry", () => {
  beforeEach(() => {
    // Tests will use unique step types to avoid shared registry state.
  });

  it("registers and retrieves a handler", () => {
    const handler = async () => "compressed";

    registerStepHandler("test-compress", handler);

    expect(getStepHandler("test-compress")).toBe(handler);
  });

  it("rejects an empty step type", () => {
    expect(() => registerStepHandler("", async () => {})).toThrow(
      "Step type must be a non-empty string",
    );
  });

  it("rejects a non-function handler", () => {
    expect(() => registerStepHandler("test-invalid", "not-a-function")).toThrow(
      "Step handler must be a function",
    );
  });

  it("rejects duplicate handler registrations", () => {
    registerStepHandler("test-duplicate", async () => "first");

    expect(() =>
      registerStepHandler("test-duplicate", async () => "second"),
    ).toThrow("Handler already registered for step type: test-duplicate");
  });

  it("throws when a handler does not exist", () => {
    expect(() => getStepHandler("test-unknown")).toThrow(
      "No handler registered for step type: test-unknown",
    );
  });
});
