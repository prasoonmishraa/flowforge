import { useEffect, useState } from "react";
import { Link } from "react-router";

import { useAuth } from "../auth/authContext.js";
import { apiRequest } from "../api/apiClient.js";

export default function WorkflowsPage() {
  const { accessToken, logout } = useAuth();

  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function loadWorkflows() {
      try {
        const result = await apiRequest("/workflows", {
          token: accessToken,
          signal: controller.signal,
        });

        if (!controller.signal.aborted) {
          setWorkflows(result.workflows);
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
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadWorkflows();

    return () => controller.abort();
  }, [accessToken, logout, reloadKey]);

  function reloadWorkflows() {
    setLoading(true);
    setLoadError("");
    setReloadKey((value) => value + 1);
  }

  async function handleCreate(event) {
    event.preventDefault();

    if (!name.trim() || creating) {
      return;
    }

    setCreating(true);
    setCreateError("");

    try {
      const result = await apiRequest("/workflows", {
        method: "POST",
        token: accessToken,
        body: {
          name: name.trim(),
          description: description.trim(),
        },
      });

      setWorkflows((current) => [
        result.workflow,
        ...current.filter((workflow) => workflow.id !== result.workflow.id),
      ]);

      setName("");
      setDescription("");
      setShowCreateForm(false);
    } catch (error) {
      if (error.status === 401) {
        logout();
        return;
      }

      setCreateError(error.message);
    } finally {
      setCreating(false);
    }
  }

  const activeCount = workflows.filter((workflow) => workflow.is_active).length;

  const filteredWorkflows = workflows.filter((workflow) => {
    const query = search.trim().toLowerCase();

    const matchesSearch =
      workflow.name.toLowerCase().includes(query) ||
      (workflow.description || "").toLowerCase().includes(query);

    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "active" && workflow.is_active) ||
      (statusFilter === "inactive" && !workflow.is_active);

    return matchesSearch && matchesStatus;
  });

  return (
    <main className="ff-workflows">
      <p className="ff-workspace-caption">Personal workspace</p>

      <header className="ff-page-heading">
        <div>
          <h1>Workflows</h1>
          <p>Design and manage your automated processes.</p>
        </div>

        <button
          type="button"
          className="ff-primary-button"
          onClick={() => setShowCreateForm(true)}
        >
          + New workflow
        </button>
      </header>

      {!loading && !loadError && (
        <section className="ff-workflow-summary" aria-label="Workflow summary">
          <div>
            <span>Total workflows</span>
            <strong>{workflows.length}</strong>
          </div>

          <div>
            <span>Active workflows</span>
            <strong>{activeCount}</strong>
          </div>

          <div>
            <span>Inactive workflows</span>
            <strong>{workflows.length - activeCount}</strong>
          </div>
        </section>
      )}

      {showCreateForm && (
        <section className="ff-create-panel">
          <h2>Create a workflow</h2>

          <form onSubmit={handleCreate}>
            <div className="ff-form-field">
              <label htmlFor="workflow-name">Workflow name</label>

              <input
                id="workflow-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Video Processing Pipeline"
                required
              />
            </div>

            <div className="ff-form-field">
              <label htmlFor="workflow-description">Description</label>

              <textarea
                id="workflow-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What does this workflow do?"
                rows={3}
              />
            </div>

            {createError && (
              <p className="ff-error-message" role="alert">
                {createError}
              </p>
            )}

            <div className="ff-form-actions">
              <button
                type="button"
                className="ff-secondary-button"
                disabled={creating}
                onClick={() => {
                  setShowCreateForm(false);
                  setCreateError("");
                }}
              >
                Cancel
              </button>

              <button
                type="submit"
                className="ff-primary-button"
                disabled={creating || !name.trim()}
              >
                {creating ? "Creating..." : "Create workflow"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="ff-workflow-library">
        <div className="ff-library-toolbar">
          <h2>All workflows</h2>

          <div className="ff-library-filters">
            <input
              type="search"
              aria-label="Search workflows"
              placeholder="Search workflows..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />

            <select
              aria-label="Filter by workflow status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="ff-empty-state" role="status">
            Loading workflows...
          </div>
        ) : loadError ? (
          <div className="ff-empty-state">
            <p className="ff-error-message" role="alert">
              {loadError}
            </p>

            <button
              type="button"
              className="ff-secondary-button"
              onClick={reloadWorkflows}
            >
              Try again
            </button>
          </div>
        ) : filteredWorkflows.length === 0 ? (
          <div className="ff-empty-state">
            <h3>
              {workflows.length === 0
                ? "Create your first workflow."
                : "No matching workflows."}
            </h3>

            {workflows.length === 0 ? (
              <>
                <p>Create a workflow to begin defining your tasks.</p>

                <button
                  type="button"
                  className="ff-primary-button"
                  onClick={() => setShowCreateForm(true)}
                >
                  New workflow
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ff-secondary-button"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="ff-workflow-table-wrap">
            <table className="ff-workflow-table">
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Status</th>
                  <th>Created</th>
                </tr>
              </thead>

              <tbody>
                {filteredWorkflows.map((workflow) => (
                  <tr key={workflow.id}>
                    <td>
                      <Link
                        className="ff-workflow-name"
                        to={`/workflows/${workflow.id}`}
                      >
                        {workflow.name}
                      </Link>

                      {workflow.description && <p>{workflow.description}</p>}
                    </td>

                    <td>
                      <span
                        className={`ff-status ${
                          workflow.is_active
                            ? "ff-status-active"
                            : "ff-status-inactive"
                        }`}
                      >
                        {workflow.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>

                    <td>
                      {new Date(workflow.created_at).toLocaleDateString(
                        "en-IN",
                        {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        },
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
