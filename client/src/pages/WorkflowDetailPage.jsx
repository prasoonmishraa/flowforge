import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { apiRequest } from "../api/apiClient";
import { useAuth } from "../auth/authContext";

const stepConfigurations = {
  compress: { quality: "high", format: "mp4" },
  thumbnail: { width: 1280, height: 720 },
};

export default function WorkflowDetailPage() {
  const { id } = useParams();
  const { user, accessToken, logout } = useAuth();

  const basePath = `/workflows/${id}`;

  const [workflow, setWorkflow] = useState(null);
  const [steps, setSteps] = useState([]);
  const [executions, setExecutions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [activeTab, setActiveTab] = useState("steps");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);

  const [stepName, setStepName] = useState("");
  const [stepType, setStepType] = useState("compress");
  const [config, setConfig] = useState(
    JSON.stringify(stepConfigurations.compress, null, 2),
  );

  useEffect(() => {
    const controller = new AbortController();

    async function loadWorkflow() {
      try {
        const options = {
          token: accessToken,
          signal: controller.signal,
        };

        const [workflowData, stepData, executionData] = await Promise.all([
          apiRequest(basePath, options),
          apiRequest(`${basePath}/steps`, options),
          apiRequest(`${basePath}/executions`, options),
        ]);

        setWorkflow(workflowData.workflow);
        setName(workflowData.workflow.name);
        setDescription(workflowData.workflow.description || "");
        setIsActive(workflowData.workflow.is_active);

        setSteps(stepData.steps);
        setExecutions(executionData.executions);
      } catch (error) {
        if (controller.signal.aborted) return;

        if (error.status === 401) {
          logout();
          return;
        }

        setError(error.message);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadWorkflow();

    return () => controller.abort();
  }, [basePath, accessToken, logout]);

  const hasActiveExecution = executions.some(
    (execution) =>
      execution.status === "pending" || execution.status === "running",
  );

  useEffect(() => {
    if (!hasActiveExecution) return;

    const controller = new AbortController();
    let timeout;

    async function pollExecutions() {
      try {
        const data = await apiRequest(`${basePath}/executions`, {
          token: accessToken,
          signal: controller.signal,
        });

        setExecutions(data.executions);
      } catch (error) {
        if (controller.signal.aborted) return;

        if (error.status === 401) {
          logout();
          return;
        }

        setError(error.message);
      } finally {
        if (!controller.signal.aborted) {
          timeout = setTimeout(pollExecutions, 3000);
        }
      }
    }

    timeout = setTimeout(pollExecutions, 3000);

    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [hasActiveExecution, basePath, accessToken, logout]);

  async function performAction(action, callback) {
    setBusy(action);
    setError("");

    try {
      await callback();
    } catch (error) {
      if (error.status === 401) {
        logout();
        return;
      }

      setError(error.message);
    } finally {
      setBusy("");
    }
  }

  function handleSaveWorkflow(event) {
    event.preventDefault();

    performAction("save", async () => {
      const data = await apiRequest(basePath, {
        method: "PATCH",
        token: accessToken,
        body: {
          name: name.trim(),
          description: description.trim(),
          is_active: isActive,
        },
      });

      setWorkflow(data.workflow);
    });
  }

  function handleAddStep(event) {
    event.preventDefault();

    performAction("add-step", async () => {
      let parsedConfig;

      try {
        parsedConfig = JSON.parse(config);
      } catch {
        throw new Error("Step configuration must be valid JSON.");
      }

      if (
        !parsedConfig ||
        typeof parsedConfig !== "object" ||
        Array.isArray(parsedConfig)
      ) {
        throw new Error("Configuration must be a JSON object.");
      }

      const position = Math.max(0, ...steps.map((step) => step.position)) + 1;

      const data = await apiRequest(`${basePath}/steps`, {
        method: "POST",
        token: accessToken,
        body: {
          name: stepName.trim(),
          step_type: stepType,
          config: parsedConfig,
          position,
        },
      });

      setSteps((current) => [...current, data.step]);
      setStepName("");
    });
  }

  function handleDeleteStep(step) {
    if (!window.confirm(`Remove "${step.name}" from this workflow?`)) {
      return;
    }

    performAction("delete-step", async () => {
      await apiRequest(`${basePath}/steps/${step.id}`, {
        method: "DELETE",
        token: accessToken,
      });

      setSteps((current) => current.filter((item) => item.id !== step.id));
    });
  }

  function handleRunWorkflow() {
    performAction("run", async () => {
      const data = await apiRequest(`${basePath}/executions`, {
        method: "POST",
        token: accessToken,
      });

      setExecutions((current) => [data.execution, ...current]);
      setActiveTab("executions");
    });
  }

  function handleRefreshExecutions() {
    performAction("refresh", async () => {
      const data = await apiRequest(`${basePath}/executions`, {
        token: accessToken,
      });

      setExecutions(data.executions);
    });
  }

  return (
    <main className="workspace">
      <header className="workspace-header">
        <Link to="/workflows" className="wordmark">
          FlowForge<span>.</span>
        </Link>

        <div className="account">
          <span>{user.email}</span>

          <button className="secondary-button" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      <section className="workspace-content">
        <Link className="back-link" to="/workflows">
          All workflows
        </Link>

        {loading && <p role="status">Loading workflow...</p>}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {workflow && !loading && (
          <>
            <div className="section-heading">
              <div>
                <h1>{workflow.name}</h1>
                <p className="muted">
                  {workflow.description || "No description"}
                </p>
              </div>

              <button
                onClick={handleRunWorkflow}
                disabled={
                  Boolean(busy) || !workflow.is_active || steps.length === 0
                }
              >
                {busy === "run" ? "Starting..." : "Run workflow"}
              </button>
            </div>
            <nav className="detail-tabs" aria-label="Workflow sections">
              <button
                type="button"
                className={activeTab === "settings" ? "selected" : ""}
                aria-pressed={activeTab === "settings"}
                onClick={() => setActiveTab("settings")}
              >
                Settings
              </button>

              <button
                type="button"
                className={activeTab === "steps" ? "selected" : ""}
                aria-pressed={activeTab === "steps"}
                onClick={() => setActiveTab("steps")}
              >
                Steps ({steps.length})
              </button>

              <button
                type="button"
                className={activeTab === "executions" ? "selected" : ""}
                aria-pressed={activeTab === "executions"}
                onClick={() => setActiveTab("executions")}
              >
                Executions ({executions.length})
              </button>
            </nav>
            <section
              className="detail-section"
              hidden={activeTab !== "settings"}
            >
              <h2>Workflow settings</h2>

              <form onSubmit={handleSaveWorkflow}>
                <label htmlFor="detail-name">Name</label>

                <input
                  id="detail-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={150}
                  required
                />

                <label htmlFor="detail-description">Description</label>

                <textarea
                  id="detail-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={3}
                />

                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(event) => setIsActive(event.target.checked)}
                  />
                  Active workflow
                </label>

                <div className="form-actions">
                  <button disabled={Boolean(busy) || !name.trim()}>
                    {busy === "save" ? "Saving..." : "Save changes"}
                  </button>
                </div>
              </form>
            </section>

            <section className="detail-section" hidden={activeTab !== "steps"}>
              <h2>Workflow steps</h2>

              <p className="muted">{steps.length} configured steps</p>

              {steps.length === 0 ? (
                <p className="muted">No steps configured.</p>
              ) : (
                <div className="step-list">
                  {steps.map((step) => (
                    <article className="step-item" key={step.id}>
                      <div className="step-position">{step.position}</div>

                      <div className="step-information">
                        <strong>{step.name}</strong>
                        <span className="muted">{step.step_type}</span>
                      </div>

                      <button
                        className="secondary-button"
                        disabled={Boolean(busy)}
                        onClick={() => handleDeleteStep(step)}
                      >
                        Remove
                      </button>
                    </article>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddStep}>
                <h3>Add step</h3>

                <label htmlFor="step-name">Step name</label>

                <input
                  id="step-name"
                  value={stepName}
                  onChange={(event) => setStepName(event.target.value)}
                  required
                />

                <label htmlFor="step-type">Step type</label>

                <select
                  id="step-type"
                  value={stepType}
                  onChange={(event) => {
                    const type = event.target.value;
                    setStepType(type);
                    setConfig(
                      JSON.stringify(stepConfigurations[type], null, 2),
                    );
                  }}
                >
                  <option value="compress">Video compression</option>

                  <option value="thumbnail">Thumbnail generation</option>
                </select>

                <label htmlFor="step-config">Configuration</label>

                <textarea
                  id="step-config"
                  className="code-input"
                  value={config}
                  onChange={(event) => setConfig(event.target.value)}
                  rows={5}
                  spellCheck={false}
                  required
                />

                <div className="form-actions">
                  <button disabled={Boolean(busy) || !stepName.trim()}>
                    {busy === "add-step" ? "Adding..." : "Add step"}
                  </button>
                </div>
              </form>
            </section>

            <section
              className="detail-section"
              hidden={activeTab !== "executions"}
            >
              <div className="section-heading">
                <h2>Execution history</h2>

                <button
                  className="secondary-button"
                  disabled={Boolean(busy)}
                  onClick={handleRefreshExecutions}
                >
                  Refresh
                </button>
              </div>

              {hasActiveExecution && (
                <p className="muted" role="status">
                  Updating execution statuses...
                </p>
              )}

              {executions.length === 0 ? (
                <p className="muted">No executions yet.</p>
              ) : (
                <div className="workflow-table">
                  <table>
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
                          <td>#{execution.id}</td>

                          <td>
                            <span
                              className={`status-label ${execution.status}`}
                            >
                              {execution.status}
                            </span>
                          </td>

                          <td>
                            {new Date(execution.created_at).toLocaleString(
                              "en-IN",
                            )}
                          </td>

                          <td>
                            {execution.finished_at
                              ? new Date(execution.finished_at).toLocaleString(
                                  "en-IN",
                                )
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </section>
    </main>
  );
}
