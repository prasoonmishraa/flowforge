import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";

import { useAuth } from "../auth/authContext.js";
import { apiRequest } from "../api/apiClient.js";

import "../styles/workflowDetail.css";
import WorkflowGraph from "../components/WorkflowGraph.jsx";

const STEP_TYPES = {
  compress: {
    label: "Video compression",
    config: { quality: "high", format: "mp4" },
  },
  thumbnail: {
    label: "Thumbnail generation",
    config: { width: 1280, height: 720 },
  },
};

function formatDate(value) {
  return value ? new Date(value).toLocaleString("en-IN") : "Not yet";
}

function Status({ status }) {
  return (
    <span className={`ff-execution-status status-${status}`}>{status}</span>
  );
}

function StepEditor({ step, nextPosition, onSave, onCancel, busy }) {
  const [name, setName] = useState(step?.name || "");

  const [stepType, setStepType] = useState(step?.step_type || "compress");

  const [position, setPosition] = useState(step?.position || nextPosition);

  const [config, setConfig] = useState(
    JSON.stringify(step?.config ?? STEP_TYPES.compress.config, null, 2),
  );

  const [retryPolicy, setRetryPolicy] = useState(
    step?.retry_policy ? JSON.stringify(step.retry_policy, null, 2) : "",
  );

  const [error, setError] = useState("");

  function changeStepType(value) {
    setStepType(value);

    if (STEP_TYPES[value]) {
      setConfig(JSON.stringify(STEP_TYPES[value].config, null, 2));
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    setError("");

    try {
      const parsedConfig = JSON.parse(config);

      if (
        !parsedConfig ||
        typeof parsedConfig !== "object" ||
        Array.isArray(parsedConfig)
      ) {
        throw new Error("Configuration must be a JSON object.");
      }

      const payload = {
        name: name.trim(),
        step_type: stepType,
        position: Number(position),
        config: parsedConfig,
      };

      if (!payload.name) {
        throw new Error("Step name is required.");
      }

      if (retryPolicy.trim()) {
        const parsedPolicy = JSON.parse(retryPolicy);

        if (
          !parsedPolicy ||
          typeof parsedPolicy !== "object" ||
          Array.isArray(parsedPolicy)
        ) {
          throw new Error("Retry policy must be a JSON object.");
        }

        payload.retry_policy = parsedPolicy;
      }

      await onSave(payload);
    } catch (error) {
      setError(error.message);
    }
  }

  return (
    <section className="ff-step-editor">
      <h3>{step ? "Edit workflow step" : "Add workflow step"}</h3>

      <form onSubmit={handleSubmit}>
        <div className="ff-detail-field">
          <label htmlFor="step-name">Step name</label>

          <input
            id="step-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Compress Video"
            required
          />
        </div>

        <div className="ff-detail-form-grid">
          <div className="ff-detail-field">
            <label htmlFor="step-type">Step type</label>

            <select
              id="step-type"
              value={stepType}
              onChange={(event) => changeStepType(event.target.value)}
            >
              {Object.entries(STEP_TYPES).map(([key, value]) => (
                <option key={key} value={key}>
                  {value.label}
                </option>
              ))}

              {!STEP_TYPES[stepType] && (
                <option value={stepType}>{stepType}</option>
              )}
            </select>
          </div>

          <div className="ff-detail-field">
            <label htmlFor="step-position">Position</label>

            <input
              id="step-position"
              type="number"
              min="1"
              step="1"
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              required
            />
          </div>
        </div>

        <div className="ff-detail-field">
          <label htmlFor="step-config">Configuration</label>

          <textarea
            id="step-config"
            className="ff-json-editor"
            value={config}
            onChange={(event) => setConfig(event.target.value)}
            rows={6}
            spellCheck={false}
          />
        </div>

        <details className="ff-advanced-settings">
          <summary>Advanced retry settings</summary>

          <div className="ff-detail-field">
            <label htmlFor="retry-policy">Retry policy (JSON)</label>

            <textarea
              id="retry-policy"
              className="ff-json-editor"
              value={retryPolicy}
              onChange={(event) => setRetryPolicy(event.target.value)}
              placeholder="Leave empty to use the existing or default policy"
              rows={7}
              spellCheck={false}
            />
          </div>
        </details>

        {error && (
          <p className="ff-error-message" role="alert">
            {error}
          </p>
        )}

        <div className="ff-form-actions">
          <button
            type="button"
            className="ff-secondary-button"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>

          <button
            type="submit"
            className="ff-primary-button"
            disabled={busy || !name.trim()}
          >
            {busy ? "Saving..." : step ? "Save changes" : "Add step"}
          </button>
        </div>
      </form>
    </section>
  );
}

export default function WorkflowDetailPage() {
  const { id } = useParams();
  const { accessToken, logout } = useAuth();

  const [workflow, setWorkflow] = useState(null);
  const [steps, setSteps] = useState([]);
  const [executions, setExecutions] = useState([]);

  const [searchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState(() => {
    const tab = searchParams.get("tab");

    return ["steps", "graph", "executions", "settings"].includes(tab)
      ? tab
      : "steps";
  });
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);

  const [showStepEditor, setShowStepEditor] = useState(false);
  const [editingStep, setEditingStep] = useState(null);

  const workflowPath = `/workflows/${id}`;

  useEffect(() => {
    const controller = new AbortController();

    async function loadWorkflow() {
      try {
        const options = {
          token: accessToken,
          signal: controller.signal,
        };

        const [workflowResult, stepResult, executionResult] = await Promise.all(
          [
            apiRequest(workflowPath, options),
            apiRequest(`${workflowPath}/steps`, options),
            apiRequest(`${workflowPath}/executions`, options),
          ],
        );

        if (!controller.signal.aborted) {
          setWorkflow(workflowResult.workflow);
          setSteps(stepResult.steps);
          setExecutions(executionResult.executions);
          setLoadError("");
        }
      } catch (error) {
        if (controller.signal.aborted || error.name === "AbortError") {
          return;
        }

        if (error.status === 401) {
          logout();
          return;
        }

        setLoadError(error.message);
      }
    }

    loadWorkflow();

    return () => controller.abort();
  }, [workflowPath, accessToken, logout, reloadKey]);

  const hasActiveExecution = executions.some(
    (execution) =>
      execution.status === "pending" || execution.status === "running",
  );

  useEffect(() => {
    if (!hasActiveExecution) {
      return;
    }

    const controller = new AbortController();
    let timeout;

    async function pollExecutions() {
      try {
        const result = await apiRequest(`${workflowPath}/executions`, {
          token: accessToken,
          signal: controller.signal,
        });

        if (controller.signal.aborted) {
          return;
        }

        setExecutions(result.executions);

        const stillRunning = result.executions.some(
          (execution) =>
            execution.status === "pending" || execution.status === "running",
        );

        if (stillRunning) {
          timeout = setTimeout(pollExecutions, 3000);
        }
      } catch (error) {
        if (controller.signal.aborted || error.name === "AbortError") {
          return;
        }

        if (error.status === 401) {
          logout();
          return;
        }

        timeout = setTimeout(pollExecutions, 3000);
      }
    }

    timeout = setTimeout(pollExecutions, 3000);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [hasActiveExecution, workflowPath, accessToken, logout]);

  async function performAction(action) {
    setBusy(true);
    setError("");

    try {
      await action();
    } catch (error) {
      if (error.status === 401) {
        logout();
      } else {
        setError(error.message);
      }
    } finally {
      setBusy(false);
    }
  }

  function openStepEditor(step = null) {
    setEditingStep(step);
    setShowStepEditor(true);
    setError("");
  }

  async function saveStep(payload) {
    await performAction(async () => {
      const result = await apiRequest(
        editingStep
          ? `${workflowPath}/steps/${editingStep.id}`
          : `${workflowPath}/steps`,
        {
          method: editingStep ? "PATCH" : "POST",
          token: accessToken,
          body: payload,
        },
      );

      setSteps((current) =>
        [
          ...current.filter((step) => step.id !== result.step.id),
          result.step,
        ].sort((a, b) => a.position - b.position),
      );

      setShowStepEditor(false);
      setEditingStep(null);
    });
  }

  async function removeStep(step) {
    if (!window.confirm(`Remove "${step.name}"?`)) {
      return;
    }

    await performAction(async () => {
      await apiRequest(`${workflowPath}/steps/${step.id}`, {
        method: "DELETE",
        token: accessToken,
      });

      setSteps((current) => current.filter((item) => item.id !== step.id));

      if (editingStep?.id === step.id) {
        setShowStepEditor(false);
        setEditingStep(null);
      }
    });
  }

  async function runWorkflow() {
    await performAction(async () => {
      const result = await apiRequest(`${workflowPath}/executions`, {
        method: "POST",
        token: accessToken,
      });

      setExecutions((current) => [
        result.execution,
        ...current.filter((execution) => execution.id !== result.execution.id),
      ]);

      setActiveTab("executions");
    });
  }

  async function refreshExecutions() {
    await performAction(async () => {
      const result = await apiRequest(`${workflowPath}/executions`, {
        token: accessToken,
      });

      setExecutions(result.executions);
    });
  }

  async function saveSettings(event) {
    event.preventDefault();

    const formData = new FormData(event.currentTarget);

    await performAction(async () => {
      const result = await apiRequest(workflowPath, {
        method: "PATCH",
        token: accessToken,
        body: {
          name: String(formData.get("name")).trim(),
          description: String(formData.get("description")).trim(),
          is_active: formData.get("is_active") === "on",
        },
      });

      setWorkflow(result.workflow);
    });
  }

  if (loadError) {
    return (
      <main className="ff-workflow-detail">
        <Link to="/workflows" className="ff-detail-back">
          Back to workflows
        </Link>

        <p role="alert" className="ff-error-message">
          {loadError}
        </p>

        <button
          type="button"
          className="ff-secondary-button"
          onClick={() => {
            setLoadError("");
            setReloadKey((value) => value + 1);
          }}
        >
          Try again
        </button>
      </main>
    );
  }

  if (!workflow || String(workflow.id) !== id) {
    return (
      <main className="ff-workflow-detail" role="status">
        Loading workflow...
      </main>
    );
  }

  const nextPosition = Math.max(0, ...steps.map((step) => step.position)) + 1;

  return (
    <main className="ff-workflow-detail">
      <Link to="/workflows" className="ff-detail-back">
        ← All workflows
      </Link>

      <header className="ff-detail-header">
        <div>
          <h1>{workflow.name}</h1>

          {workflow.description && <p>{workflow.description}</p>}

          <div className="ff-detail-meta">
            <Status status={workflow.is_active ? "active" : "inactive"} />

            <span>
              {steps.length} {steps.length === 1 ? "step" : "steps"}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="ff-primary-button"
          onClick={runWorkflow}
          disabled={busy || !workflow.is_active || steps.length === 0}
        >
          Run workflow
        </button>
      </header>

      <div className="ff-detail-tabs" aria-label="Workflow sections">
        {["steps", "graph", "executions", "settings"].map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={activeTab === tab}
            className={activeTab === tab ? "is-active" : ""}
            onClick={() => {
              setActiveTab(tab);
              setError("");
            }}
          >
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {error && (
        <p className="ff-detail-error" role="alert">
          {error}
        </p>
      )}

      {activeTab === "steps" && (
        <section>
          <div className="ff-detail-section-heading">
            <h2>Workflow steps</h2>

            <button
              type="button"
              className="ff-secondary-button"
              onClick={() => openStepEditor()}
              disabled={busy}
            >
              + Add step
            </button>
          </div>

          {steps.length === 0 ? (
            <div className="ff-empty-state">
              <h3>No steps configured yet.</h3>
              <p>Add a step to define what this workflow does.</p>
            </div>
          ) : (
            <div className="ff-step-list">
              {steps.map((step) => (
                <article className="ff-step-row" key={step.id}>
                  <span className="ff-step-position">
                    {String(step.position).padStart(2, "0")}
                  </span>

                  <div className="ff-step-information">
                    <h3>{step.name}</h3>

                    <p>{STEP_TYPES[step.step_type]?.label || step.step_type}</p>
                  </div>

                  <div className="ff-step-actions">
                    <button
                      type="button"
                      onClick={() => openStepEditor(step)}
                      disabled={busy}
                    >
                      Edit
                    </button>

                    <button
                      type="button"
                      className="ff-remove-button"
                      onClick={() => removeStep(step)}
                      disabled={busy}
                    >
                      Remove
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {showStepEditor && (
            <StepEditor
              key={editingStep?.id || "new-step"}
              step={editingStep}
              nextPosition={nextPosition}
              busy={busy}
              onSave={saveStep}
              onCancel={() => setShowStepEditor(false)}
            />
          )}
        </section>
      )}

      {activeTab === "graph" && <WorkflowGraph workflowId={id} steps={steps} />}

      {activeTab === "executions" && (
        <section>
          <div className="ff-detail-section-heading">
            <h2>Execution history</h2>

            <button
              type="button"
              className="ff-secondary-button"
              onClick={refreshExecutions}
              disabled={busy}
            >
              Refresh
            </button>
          </div>

          {hasActiveExecution && (
            <p className="ff-live-status">
              Execution in progress. Updating automatically.
            </p>
          )}

          {executions.length === 0 ? (
            <div className="ff-empty-state">
              <h3>No executions yet.</h3>
              <p>Run this workflow to begin its execution history.</p>
            </div>
          ) : (
            <div className="ff-workflow-table-wrap">
              <table className="ff-workflow-table">
                <thead>
                  <tr>
                    <th>Run ID</th>
                    <th>Status</th>
                    <th>Created</th>
                    <th>Finished</th>
                  </tr>
                </thead>

                <tbody>
                  {executions.map((execution) => (
                    <tr key={execution.id}>
                      <td>
                        <Link
                          className="ff-execution-back"
                          to={`/workflows/${id}/executions/${execution.id}`}
                        >
                          #{execution.id}
                        </Link>
                      </td>

                      <td>
                        <Status status={execution.status} />
                      </td>

                      <td>{formatDate(execution.created_at)}</td>

                      <td>{formatDate(execution.finished_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === "settings" && (
        <section className="ff-step-editor">
          <h2>Workflow settings</h2>

          <form key={JSON.stringify(workflow)} onSubmit={saveSettings}>
            <div className="ff-detail-field">
              <label htmlFor="name">Workflow name</label>

              <input
                id="name"
                name="name"
                defaultValue={workflow.name}
                required
              />
            </div>

            <div className="ff-detail-field">
              <label htmlFor="description">Description</label>

              <textarea
                id="description"
                name="description"
                defaultValue={workflow.description || ""}
                rows={4}
              />
            </div>

            <label className="ff-active-checkbox">
              <input
                type="checkbox"
                name="is_active"
                defaultChecked={workflow.is_active}
              />
              Workflow is active
            </label>

            <div className="ff-form-actions">
              <button
                type="submit"
                className="ff-primary-button"
                disabled={busy}
              >
                {busy ? "Saving..." : "Save settings"}
              </button>
            </div>
          </form>
        </section>
      )}
    </main>
  );
}
