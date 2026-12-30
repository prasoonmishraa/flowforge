import { useEffect, useState } from "react";
import { apiRequest } from "../api/apiClient";
import { useAuth } from "../auth/authContext";
import { Link } from "react-router";

export default function WorkflowsPage() {
  const { user, accessToken, logout } = useAuth();

  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function loadWorkflows() {
      try {
        const data = await apiRequest("/workflows", {
          token: accessToken,
          signal: controller.signal,
        });

        setWorkflows(data.workflows);
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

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

    loadWorkflows();

    return () => controller.abort();
  }, [accessToken, logout]);

  async function handleCreateWorkflow(event) {
    event.preventDefault();

    setCreating(true);
    setFormError("");

    try {
      const data = await apiRequest("/workflows", {
        method: "POST",
        token: accessToken,
        body: {
          name: name.trim(),
          description: description.trim(),
        },
      });

      setWorkflows((current) => [data.workflow, ...current]);
      setName("");
      setDescription("");
      setSearch("");
      setShowForm(false);
    } catch (error) {
      if (error.status === 401) {
        logout();
        return;
      }

      setFormError(error.message);
    } finally {
      setCreating(false);
    }
  }

  const filteredWorkflows = workflows.filter((workflow) =>
    `${workflow.name} ${workflow.description || ""}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );

  return (
    <main className="workspace">
      <header className="workspace-header">
        <span className="wordmark">
          FlowForge<span>.</span>
        </span>

        <div className="account">
          <span>{user.email}</span>

          <button className="secondary-button" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      <section className="workspace-content">
        <div className="section-heading">
          <div>
            <h1>Workflows</h1>
            <p className="muted">Manage your automation workflows.</p>
          </div>

          <button
            disabled={loading || Boolean(error)}
            onClick={() => setShowForm((current) => !current)}
          >
            {showForm ? "Close form" : "+ New workflow"}
          </button>
        </div>

        {showForm && (
          <section className="workflow-editor">
            <h2>Create workflow</h2>

            <form onSubmit={handleCreateWorkflow}>
              <label htmlFor="workflow-name">Workflow name</label>

              <input
                id="workflow-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Video processing pipeline"
                maxLength={150}
                required
              />

              <label htmlFor="workflow-description">Description</label>

              <textarea
                id="workflow-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Describe what this workflow does."
                rows={4}
              />

              {formError && (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              )}

              <div className="form-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={creating}
                  onClick={() => {
                    setShowForm(false);
                    setFormError("");
                  }}
                >
                  Cancel
                </button>

                <button type="submit" disabled={creating || !name.trim()}>
                  {creating ? "Creating..." : "Create workflow"}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading && <p role="status">Loading workflows...</p>}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {!loading && !error && (
          <>
            <div className="table-toolbar">
              <p className="muted">
                {workflows.length}{" "}
                {workflows.length === 1 ? "workflow" : "workflows"}
              </p>

              <input
                type="search"
                aria-label="Search workflows"
                placeholder="Search workflows..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <div className="workflow-table">
              {filteredWorkflows.length === 0 ? (
                <div className="empty-state">
                  <h3>
                    {workflows.length === 0
                      ? "Create your first workflow"
                      : "No matching workflows"}
                  </h3>

                  {workflows.length === 0 && (
                    <button onClick={() => setShowForm(true)}>
                      New workflow
                    </button>
                  )}
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Description</th>
                      <th>Status</th>
                      <th>Created</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredWorkflows.map((workflow) => (
                      <tr key={workflow.id}>
                        <td className="workflow-name">
                          <Link to={`/workflows/${workflow.id}`}>
                            {workflow.name}
                          </Link>
                        </td>

                        <td>{workflow.description || "—"}</td>

                        <td>
                          <span
                            className={
                              workflow.is_active
                                ? "status-label active"
                                : "status-label inactive"
                            }
                          >
                            {workflow.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>

                        <td>
                          {new Date(workflow.created_at).toLocaleDateString(
                            "en-IN",
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
