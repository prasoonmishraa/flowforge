import { useState } from "react";
import { Link } from "react-router";

import { useAuth } from "../auth/authContext.js";
import { apiRequest } from "../api/apiClient.js";

import "../styles/brand.css";
import "../styles/landing.css";

export default function LandingPage() {
  const { accessToken } = useAuth();

  const [demoRunning, setDemoRunning] = useState(false);
  const [demoError, setDemoError] = useState("");
  const [demoWorkflowId, setDemoWorkflowId] = useState(null);
  const [demoExecution, setDemoExecution] = useState(null);

  const workspacePath = accessToken ? "/workflows" : "/register";

  async function runDemo() {
    if (!accessToken || demoRunning) {
      return;
    }

    setDemoRunning(true);
    setDemoError("");
    setDemoWorkflowId(null);
    setDemoExecution(null);

    try {
      const workflowResponse = await apiRequest("/workflows", {
        method: "POST",
        token: accessToken,
        body: {
          name: "FlowForge Demonstration",
          description: "Sample workflow created from the homepage.",
        },
      });

      const workflowId = workflowResponse.workflow.id;

      setDemoWorkflowId(workflowId);

      await apiRequest(`/workflows/${workflowId}/steps`, {
        method: "POST",
        token: accessToken,
        body: {
          name: "Compress Video",
          step_type: "compress",
          position: 1,
          config: {
            quality: "high",
            format: "mp4",
          },
        },
      });

      const executionResponse = await apiRequest(
        `/workflows/${workflowId}/executions`,
        {
          method: "POST",
          token: accessToken,
        },
      );

      setDemoExecution(executionResponse.execution);
    } catch (error) {
      setDemoError(error.message || "Unable to start the demonstration.");
    } finally {
      setDemoRunning(false);
    }
  }

  return (
    <div className="landing-page">
      <header className="landing-header">
        <Link to="/" className="landing-wordmark">
          FlowForge<span>.</span>
        </Link>

        <nav className="landing-nav" aria-label="Main navigation">
          <a href="#product">Product</a>
          <a href="#how-it-works">How it works</a>
          <a href="#demo">Demonstration</a>
        </nav>

        <div className="landing-header-actions">
          {accessToken ? (
            <Link to="/workflows" className="landing-primary">
              Open workspace
            </Link>
          ) : (
            <>
              <Link to="/login" className="landing-signin">
                Sign in
              </Link>

              <Link to="/register" className="landing-primary">
                Get started
              </Link>
            </>
          )}
        </div>
      </header>

      <main>
        <section className="landing-hero" id="product">
          <div className="landing-hero-content">
            <p className="landing-category">
              Workflow automation &amp; orchestration
            </p>

            <h1>
              Bring order to <em>complex</em> workflows.
            </h1>

            <p className="landing-hero-description">
              Design automated processes, coordinate dependent tasks and follow
              every execution from start to finish.
            </p>

            <div className="landing-hero-actions">
              <Link to={workspacePath} className="landing-primary">
                Start building
              </Link>

              <a href="#how-it-works" className="landing-text-link">
                See how it works
              </a>
            </div>
          </div>

          <div className="landing-hero-art">
            <img
              src="/orchestration-hero.png"
              alt="Burgundy cables connecting sculptural stone structures and mechanical gears, representing coordinated workflows."
              width="1536"
              height="1024"
              fetchPriority="high"
            />
          </div>
        </section>

        <section
          className="landing-principles"
          aria-label="Platform capabilities"
        >
          <span>Dependency-aware execution</span>
          <span>Automatic retries</span>
          <span>Persistent execution history</span>
        </section>

        <section className="landing-process" id="how-it-works">
          <div className="landing-section-intro">
            <h2>From an idea to an executed workflow.</h2>

            <p>
              Define your process once and let FlowForge coordinate its
              execution in the background.
            </p>
          </div>

          <div className="landing-process-list">
            <article>
              <h3>Design your workflow</h3>
              <p>
                Create a workflow and configure the individual tasks that belong
                to it.
              </p>
            </article>

            <article>
              <h3>Execute reliably</h3>
              <p>
                Background workers process tasks, respect dependencies and retry
                eligible failures.
              </p>
            </article>

            <article>
              <h3>Follow every run</h3>
              <p>
                Inspect execution status, timestamps and persisted results from
                your workspace.
              </p>
            </article>
          </div>
        </section>

        <section className="landing-demo" id="demo">
          <div className="landing-demo-content">
            <h2>See the engine in action.</h2>

            <p>
              Create a sample workflow and submit it to the actual FlowForge
              execution engine.
            </p>

            <p>
              The demonstration uses a simulated video compression task.
              Workflow creation, queue publishing, background execution and
              database persistence are real.
            </p>

            {accessToken ? (
              <button
                type="button"
                className="landing-primary"
                onClick={runDemo}
                disabled={demoRunning}
              >
                {demoRunning
                  ? "Submitting workflow..."
                  : "Create and run sample workflow"}
              </button>
            ) : (
              <Link to="/register" className="landing-primary">
                Create an account to try it
              </Link>
            )}

            {demoError && (
              <p className="landing-demo-error" role="alert">
                {demoError}
              </p>
            )}

            {demoExecution && (
              <p role="status">
                Execution #{demoExecution.id} submitted successfully. Open the
                workflow to monitor its status.
              </p>
            )}

            {demoWorkflowId && (
              <Link
                to={`/workflows/${demoWorkflowId}`}
                className="landing-text-link"
              >
                Open sample workflow
              </Link>
            )}
          </div>

          <div className="landing-demo-art">
            <img src="/orchestration-hero.png" alt="" loading="lazy" />
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <Link to="/" className="landing-wordmark">
          FlowForge<span>.</span>
        </Link>

        <nav aria-label="Footer navigation">
          <a href="#how-it-works">How it works</a>

          <Link to={workspacePath}>
            {accessToken ? "Workspace" : "Get started"}
          </Link>
        </nav>
      </footer>
    </div>
  );
}
