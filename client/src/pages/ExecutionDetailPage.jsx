import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";

import { useAuth } from "../auth/authContext.js";
import { apiRequest } from "../api/apiClient.js";

import "../styles/executionDetail.css";

function formatDate(value) {
  return value ? new Date(value).toLocaleString() : "Not available";
}

function formatDuration(startedAt, finishedAt) {
  if (!startedAt) return "Not started";
  if (!finishedAt) return "In progress";

  const milliseconds = new Date(finishedAt) - new Date(startedAt);

  if (milliseconds < 1000) {
    return `${milliseconds} ms`;
  }

  return `${(milliseconds / 1000).toFixed(2)} s`;
}

function Status({ status }) {
  return (
    <span className={`ff-execution-status status-${status}`}>{status}</span>
  );
}

function JsonOutput({ value }) {
  return (
    <pre className="ff-json-output">
      {value == null ? "Not available" : JSON.stringify(value, null, 2)}
    </pre>
  );
}

export default function ExecutionDetailPage() {
  const { id, executionId } = useParams();
  const { accessToken } = useAuth();

  const [details, setDetails] = useState(null);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    let timer;
    let cancelled = false;

    async function loadExecution() {
      try {
        const data = await apiRequest(
          `/workflows/${id}/executions/${executionId}`,
          {
            token: accessToken,
            signal: controller.signal,
          },
        );

        if (cancelled) return;

        setDetails(data);
        setError("");

        if (["pending", "running"].includes(data.execution.status)) {
          timer = setTimeout(loadExecution, 3000);
        }
      } catch (requestError) {
        if (cancelled || controller.signal.aborted) return;

        setError(requestError.message || "Unable to load execution.");
      }
    }

    loadExecution();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, executionId, accessToken, refreshKey]);

  const currentDetails =
    String(details?.execution?.id) === String(executionId) &&
    String(details?.execution?.workflow_id) === String(id)
      ? details
      : null;

  if (!currentDetails) {
    return (
      <main className="ff-execution-detail">
        <Link to={`/workflows/${id}?tab=executions`}>← Execution history</Link>

        <p role={error ? "alert" : "status"}>
          {error || "Loading execution details..."}
        </p>

        {error && (
          <button
            className="ff-secondary-button"
            onClick={() => setRefreshKey((value) => value + 1)}
          >
            Try again
          </button>
        )}
      </main>
    );
  }

  const { execution, steps, dependencies } = currentDetails;

  const completedSteps = steps.filter(
    (step) => step.status === "completed",
  ).length;

  const failedSteps = steps.filter((step) => step.status === "failed").length;

  const totalRetries = steps.reduce(
    (total, step) => total + Math.max(0, Number(step.attempts) - 1),
    0,
  );

  const stepNames = new Map(steps.map((step) => [String(step.id), step.name]));

  return (
    <main className="ff-execution-detail">
      <Link
        className="ff-execution-back"
        to={`/workflows/${id}?tab=executions`}
      >
        ← Execution history
      </Link>

      <header className="ff-execution-heading">
        <div>
          <h1>Execution #{execution.id}</h1>

          <Status status={execution.status} />
        </div>

        <button
          className="ff-secondary-button"
          onClick={() => setRefreshKey((value) => value + 1)}
        >
          Refresh
        </button>
      </header>

      {error && (
        <p className="ff-execution-error" role="alert">
          {error}
        </p>
      )}

      <section className="ff-execution-summary">
        <div>
          <span>Completed steps</span>
          <strong>
            {completedSteps} / {steps.length}
          </strong>
        </div>

        <div>
          <span>Duration</span>
          <strong>
            {formatDuration(execution.started_at, execution.finished_at)}
          </strong>
        </div>

        <div>
          <span>Retries</span>
          <strong>{totalRetries}</strong>
        </div>

        <div>
          <span>Failed steps</span>
          <strong>{failedSteps}</strong>
        </div>
      </section>

      <section className="ff-execution-timestamps">
        <div>
          <span>Created</span>
          <p>{formatDate(execution.created_at)}</p>
        </div>

        <div>
          <span>Started</span>
          <p>{formatDate(execution.started_at)}</p>
        </div>

        <div>
          <span>Finished</span>
          <p>{formatDate(execution.finished_at)}</p>
        </div>
      </section>

      <section className="ff-execution-section">
        <h2>Execution steps</h2>

        {steps.length === 0 && (
          <p>No steps were recorded for this execution.</p>
        )}

        <div className="ff-inspection-steps">
          {steps.map((step) => (
            <details className="ff-inspection-step" key={step.id}>
              <summary>
                <span className="ff-inspection-position">
                  {String(step.position).padStart(2, "0")}
                </span>

                <div className="ff-inspection-name">
                  <strong>{step.name}</strong>
                  <small>{step.step_type}</small>
                </div>

                <span className="ff-inspection-attempts">
                  {step.attempts}{" "}
                  {Number(step.attempts) === 1 ? "attempt" : "attempts"}
                </span>

                <Status status={step.status} />
              </summary>

              <div className="ff-inspection-content">
                <p>
                  <strong>Started: </strong>
                  {formatDate(step.started_at)}
                </p>

                <p>
                  <strong>Finished: </strong>
                  {formatDate(step.finished_at)}
                </p>

                <p>
                  <strong>Duration: </strong>
                  {formatDuration(step.started_at, step.finished_at)}
                </p>

                <h3>Result</h3>
                <JsonOutput value={step.result} />

                {step.last_error && (
                  <>
                    <h3>Last error</h3>

                    <p className="ff-execution-error">{step.last_error}</p>
                  </>
                )}

                <h3>Configuration snapshot</h3>
                <JsonOutput value={step.config} />

                <h3>Retry policy snapshot</h3>
                <JsonOutput value={step.retry_policy} />
              </div>
            </details>
          ))}
        </div>
      </section>

      <section className="ff-execution-section">
        <h2>Dependency snapshot</h2>

        <p className="ff-inspection-description">
          Dependencies recorded for this particular execution.
        </p>

        {dependencies.length === 0 ? (
          <p>No dependencies were defined for this run.</p>
        ) : (
          <div className="ff-snapshot-dependencies">
            {dependencies.map((dependency) => (
              <div
                className="ff-snapshot-dependency"
                key={`${dependency.depends_on_step_id}-${dependency.step_id}`}
              >
                <span>
                  {stepNames.get(String(dependency.depends_on_step_id))}
                </span>

                <span aria-label="must complete before">→</span>

                <span>{stepNames.get(String(dependency.step_id))}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
