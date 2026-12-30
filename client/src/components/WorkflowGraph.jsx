import { useEffect, useRef, useState } from "react";

import {
  ReactFlow,
  Handle,
  Position,
  Controls,
  MarkerType,
  useNodesState,
} from "@xyflow/react";

import { useAuth } from "../auth/authContext.js";
import { apiRequest } from "../api/apiClient.js";

import "@xyflow/react/dist/style.css";
import "../styles/workflowGraph.css";

const STEP_LABELS = {
  compress: "Video compression",
  thumbnail: "Thumbnail generation",
};

function WorkflowNode({ data, selected, isConnectable }) {
  return (
    <div className={`ff-graph-node ${selected ? "is-selected" : ""}`}>
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
      />

      <div className="ff-graph-node-position">
        {String(data.position).padStart(2, "0")}
      </div>

      <strong>{data.name}</strong>

      <span>{STEP_LABELS[data.stepType] || data.stepType}</span>

      <Handle
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
      />
    </div>
  );
}

const nodeTypes = {
  workflowStep: WorkflowNode,
};

function layoutKey(workflowId) {
  return `flowforge:graph-layout:${workflowId}`;
}

function readLayout(workflowId) {
  try {
    const saved = localStorage.getItem(layoutKey(workflowId));

    return saved ? JSON.parse(saved) || {} : {};
  } catch {
    return {};
  }
}

function saveNodePosition(workflowId, node) {
  try {
    const layout = readLayout(workflowId);

    layout[node.id] = node.position;

    localStorage.setItem(layoutKey(workflowId), JSON.stringify(layout));
  } catch {
    // The graph remains usable if browser storage is unavailable.
  }
}

function buildNodes(steps, dependencies, savedLayout = {}) {
  const ranks = new Map();
  const incoming = new Map();
  const outgoing = new Map();

  for (const step of steps) {
    const id = String(step.id);

    ranks.set(id, 0);
    incoming.set(id, 0);
    outgoing.set(id, []);
  }

  for (const dependency of dependencies) {
    const source = String(dependency.depends_on_step_id);
    const target = String(dependency.step_id);

    if (!outgoing.has(source) || !incoming.has(target)) {
      continue;
    }

    outgoing.get(source).push(target);

    incoming.set(target, incoming.get(target) + 1);
  }

  const queue = Array.from(incoming.entries())
    .filter(([, count]) => count === 0)
    .map(([id]) => id);

  for (let index = 0; index < queue.length; index++) {
    const source = queue[index];

    for (const target of outgoing.get(source)) {
      ranks.set(target, Math.max(ranks.get(target), ranks.get(source) + 1));

      incoming.set(target, incoming.get(target) - 1);

      if (incoming.get(target) === 0) {
        queue.push(target);
      }
    }
  }

  const rowCounts = new Map();

  return [...steps]
    .sort((a, b) => a.position - b.position)
    .map((step) => {
      const id = String(step.id);

      const rank = ranks.get(id) || 0;
      const row = rowCounts.get(rank) || 0;

      rowCounts.set(rank, row + 1);

      const saved = savedLayout[id];

      const position =
        saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
          ? saved
          : {
              x: rank * 310,
              y: row * 155,
            };

      return {
        id,
        type: "workflowStep",
        position,
        data: {
          name: step.name,
          stepType: step.step_type,
          position: step.position,
        },
      };
    });
}

function dependencyId(dependency) {
  return `${dependency.depends_on_step_id}` + `-${dependency.step_id}`;
}

export default function WorkflowGraph({ workflowId, steps }) {
  const { accessToken, logout } = useAuth();

  const [nodes, setNodes, onNodesChange] = useNodesState([]);

  const [dependencies, setDependencies] = useState([]);
  const [selectedEdge, setSelectedEdge] = useState(null);

  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [reloadKey, setReloadKey] = useState(0);
  const [layoutVersion, setLayoutVersion] = useState(0);

  const pending = useRef(false);

  const path = `/workflows/${workflowId}/dependencies`;

  useEffect(() => {
    const controller = new AbortController();

    async function loadDependencies() {
      try {
        const result = await apiRequest(path, {
          token: accessToken,
          signal: controller.signal,
        });

        if (controller.signal.aborted) {
          return;
        }

        setDependencies(result.dependencies);

        setNodes(
          buildNodes(steps, result.dependencies, readLayout(workflowId)),
        );

        setLoadError("");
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

    loadDependencies();

    return () => controller.abort();
  }, [accessToken, logout, path, reloadKey, setNodes, steps, workflowId]);

  const edges = dependencies.map((dependency) => {
    const id = dependencyId(dependency);
    const selected = selectedEdge === id;

    return {
      id,
      source: String(dependency.depends_on_step_id),
      target: String(dependency.step_id),
      type: "smoothstep",
      selected,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: "#693b4a",
      },
      style: {
        stroke: selected ? "#693b4a" : "#a77985",
        strokeWidth: selected ? 3 : 2,
      },
    };
  });

  const stepNames = new Map(steps.map((step) => [String(step.id), step.name]));

  async function addConnection(source, target) {
    if (!source || !target || pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    setError("");

    try {
      const result = await apiRequest(path, {
        method: "POST",
        token: accessToken,
        body: {
          step_id: target,
          depends_on_step_id: source,
        },
      });

      setDependencies((current) => [
        ...current.filter(
          (dependency) =>
            dependencyId(dependency) !== dependencyId(result.dependency),
        ),
        result.dependency,
      ]);

      setSourceId("");
      setTargetId("");
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error.status === 401) {
        logout();
      } else {
        setError(error.message);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function removeConnection(dependency) {
    if (pending.current) {
      return;
    }

    pending.current = true;
    setBusy(true);
    setError("");

    try {
      await apiRequest(
        `${path}/${dependency.step_id}/${dependency.depends_on_step_id}`,
        {
          method: "DELETE",
          token: accessToken,
        },
      );

      setDependencies((current) =>
        current.filter(
          (item) => dependencyId(item) !== dependencyId(dependency),
        ),
      );

      setSelectedEdge(null);
      setReloadKey((value) => value + 1);
    } catch (error) {
      if (error.status === 401) {
        logout();
      } else {
        setError(error.message);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function resetLayout() {
    try {
      localStorage.removeItem(layoutKey(workflowId));
    } catch {
      // Layout reset still works without browser storage.
    }

    setNodes(buildNodes(steps, dependencies));
    setLayoutVersion((value) => value + 1);
  }

  if (loading) {
    return (
      <div className="ff-empty-state" role="status">
        Loading workflow graph...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="ff-empty-state">
        <p role="alert" className="ff-error-message">
          {loadError}
        </p>

        <button
          type="button"
          className="ff-secondary-button"
          onClick={() => {
            setLoading(true);
            setReloadKey((value) => value + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  if (steps.length === 0) {
    return (
      <div className="ff-empty-state">
        <h3>No steps to connect yet.</h3>
        <p>Add workflow steps before defining dependencies.</p>
      </div>
    );
  }

  return (
    <section className="ff-graph">
      <div className="ff-detail-section-heading">
        <div>
          <h2>Workflow graph</h2>

          <p className="ff-graph-description">
            Connect a prerequisite step to the step that depends on it.
          </p>
        </div>

        <button
          type="button"
          className="ff-secondary-button"
          onClick={resetLayout}
          disabled={busy}
        >
          Reset layout
        </button>
      </div>

      {error && (
        <p className="ff-detail-error" role="alert">
          {error}
        </p>
      )}

      <div className="ff-graph-canvas">
        <ReactFlow
          key={layoutVersion}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onConnect={({ source, target }) => addConnection(source, target)}
          onNodeDragStop={(_, node) => saveNodePosition(workflowId, node)}
          onEdgeClick={(_, edge) => setSelectedEdge(edge.id)}
          onPaneClick={() => setSelectedEdge(null)}
          nodesConnectable={!busy}
          deleteKeyCode={null}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          minZoom={0.2}
          maxZoom={2}
        >
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      <p className="ff-graph-caption">
        Drag between connection points to create dependencies. Drag nodes to
        organize the graph.
      </p>

      <section className="ff-graph-connections">
        <h3>Manage dependencies</h3>

        {steps.length >= 2 && (
          <form
            className="ff-connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              addConnection(sourceId, targetId);
            }}
          >
            <div className="ff-detail-field">
              <label htmlFor="prerequisite-step">Prerequisite step</label>

              <select
                id="prerequisite-step"
                value={sourceId}
                onChange={(event) => setSourceId(event.target.value)}
                required
              >
                <option value="">Choose step</option>

                {steps.map((step) => (
                  <option key={step.id} value={step.id}>
                    {step.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="ff-detail-field">
              <label htmlFor="dependent-step">Dependent step</label>

              <select
                id="dependent-step"
                value={targetId}
                onChange={(event) => setTargetId(event.target.value)}
                required
              >
                <option value="">Choose step</option>

                {steps.map((step) => (
                  <option key={step.id} value={step.id}>
                    {step.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              className="ff-primary-button"
              disabled={busy || !sourceId || !targetId || sourceId === targetId}
            >
              Connect
            </button>
          </form>
        )}

        {dependencies.length === 0 ? (
          <p className="ff-graph-description">
            No dependencies configured. Steps without prerequisites are eligible
            to execute independently.
          </p>
        ) : (
          <div className="ff-dependency-list">
            {dependencies.map((dependency) => (
              <div
                key={dependencyId(dependency)}
                className={`ff-dependency-row ${
                  selectedEdge === dependencyId(dependency) ? "is-selected" : ""
                }`}
              >
                <span>
                  {stepNames.get(String(dependency.depends_on_step_id))}
                </span>

                <span
                  className="ff-dependency-arrow"
                  aria-label="must complete before"
                >
                  →
                </span>

                <span>{stepNames.get(String(dependency.step_id))}</span>

                <button
                  type="button"
                  className="ff-remove-connection"
                  disabled={busy}
                  onClick={() => removeConnection(dependency)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}
