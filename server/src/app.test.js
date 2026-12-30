import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockClient = {
  query: vi.fn(),
  release: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  pool.connect = vi.fn().mockResolvedValue(mockClient);
});

vi.mock("./db.js", () => ({
  default: {
    query: vi.fn(),
  },
}));

vi.mock("./middleware/authenticate.js", () => ({
  authenticate: (req, res, next) => {
    req.user = {
      id: "1",
      email: "test@example.com",
    };

    next();
  },
}));

import pool from "./db.js";
import app from "./app.js";

describe("GET /api/health", () => {
  it("returns the API health status", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      service: "flowforge-api",
    });
  });
});
describe("POST /api/workflows", () => {
  it("creates a workflow when the input is valid", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [
        {
          id: "99",
          name: "Test Workflow",
          description: "A workflow created during testing.",
          is_active: true,
          created_at: "2026-10-19T10:00:00.000Z",
        },
      ],
    });

    const response = await request(app).post("/api/workflows").send({
      name: "Test Workflow",
      description: "A workflow created during testing.",
    });

    expect(response.status).toBe(201);
    expect(response.body.workflow).toMatchObject({
      id: "99",
      name: "Test Workflow",
      description: "A workflow created during testing.",
      is_active: true,
    });

    expect(pool.query).toHaveBeenCalledOnce();
  });
  it("rejects an empty workflow name", async () => {
    const response = await request(app)
      .post("/api/workflows")
      .send({ name: "" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects a request with no workflow name", async () => {
    const response = await request(app).post("/api/workflows").send({
      description: "A workflow without a name.",
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/workflows/:id", () => {
  it("updates a workflow when the input is valid", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [
        {
          id: "1",
          name: "Video Processing v2",
          description: "Processes uploaded videos and generates captions.",
          is_active: true,
          created_at: "2026-10-16T13:21:04.490Z",
        },
      ],
    });

    const response = await request(app)
      .patch("/api/workflows/1")
      .send({ name: "Video Processing v2" });

    expect(response.status).toBe(200);
    expect(response.body.workflow.name).toBe("Video Processing v2");
    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .patch("/api/workflows/999")
      .send({ name: "Updated Workflow" });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });

  it("rejects an empty update", async () => {
    const response = await request(app).patch("/api/workflows/1").send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(pool.query).not.toHaveBeenCalled();
  });
});
describe("GET /api/workflows/:id", () => {
  it("returns a workflow when it exists", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [
        {
          id: "1",
          name: "Video Processing",
          description: "Processes uploaded videos and generates captions.",
          is_active: true,
          created_at: "2026-10-16T13:21:04.490Z",
        },
      ],
    });

    const response = await request(app).get("/api/workflows/1");

    expect(response.status).toBe(200);
    expect(response.body.workflow.id).toBe("1");
    expect(response.body.workflow.name).toBe("Video Processing");
    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get("/api/workflows/999");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
  });
});

describe("Workflow ID validation", () => {
  it("rejects a non-numeric ID without querying the database", async () => {
    const response = await request(app).get("/api/workflows/abc");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects zero as a workflow ID", async () => {
    const response = await request(app).get("/api/workflows/0");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects an invalid ID in a PATCH request", async () => {
    const response = await request(app)
      .patch("/api/workflows/abc")
      .send({ name: "Updated Workflow" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe("POST /api/workflows/:id/executions", () => {
  it("creates a pending execution for an active workflow", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: "1", is_active: true }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "10",
            workflow_id: "1",
            status: "pending",
            started_at: null,
            finished_at: null,
            created_at: "2026-10-21T13:00:00.000Z",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await request(app).post("/api/workflows/1/executions");

    const snapshotInsertCall = mockClient.query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO execution_steps"),
    );

    expect(snapshotInsertCall).toBeDefined();
    expect(snapshotInsertCall[0]).toContain("ws.retry_policy");

    expect(response.status).toBe(201);
    expect(response.body.execution.status).toBe("pending");
    expect(response.body.execution.workflow_id).toBe("1");

    expect(mockClient.query).toHaveBeenCalledWith("BEGIN");

    const outboxInsertCall = mockClient.query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO outbox_events"),
    );

    expect(outboxInsertCall).toBeDefined();
    expect(outboxInsertCall[1][0]).toBe("EXECUTION_REQUESTED");
    expect(outboxInsertCall[1][1]).toBe("10");

    const outboxPayload = JSON.parse(outboxInsertCall[1][2]);

    expect(outboxPayload).toMatchObject({
      executionId: "10",
    });

    expect(outboxPayload.requestId).toBeDefined();
    expect(typeof outboxPayload.requestId).toBe("string");

    expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
    expect(mockClient.release).toHaveBeenCalledOnce();

    const queries = mockClient.query.mock.calls.map(([sql]) => sql);

    expect(queries.indexOf("BEGIN")).toBeLessThan(
      queries.findIndex((sql) => sql.includes("INSERT INTO executions")),
    );

    expect(
      queries.findIndex((sql) => sql.includes("INSERT INTO executions")),
    ).toBeLessThan(
      queries.findIndex((sql) => sql.includes("INSERT INTO outbox_events")),
    );

    expect(
      queries.findIndex((sql) => sql.includes("INSERT INTO outbox_events")),
    ).toBeLessThan(queries.indexOf("COMMIT"));
  });

  it("returns 404 when the workflow does not exist", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // SELECT
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const response = await request(app).post("/api/workflows/999/executions");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalledOnce();
  });

  it("returns 409 when the workflow is inactive", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: "1", is_active: false }],
      })
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const response = await request(app).post("/api/workflows/1/executions");

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("WORKFLOW_INACTIVE");
    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalledOnce();
  });

  it("rejects an invalid workflow ID without connecting to the database", async () => {
    const response = await request(app).post("/api/workflows/abc/executions");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rolls back and releases the connection when insertion fails", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: "1", is_active: true }],
      })
      .mockRejectedValueOnce(new Error("Database insertion failed"))
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const response = await request(app).post("/api/workflows/1/executions");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClient.release).toHaveBeenCalledOnce();
  });

  it("preserves the original error when rollback also fails", async () => {
    const insertionError = new Error("Database insertion failed");

    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: "1", is_active: true }],
      })
      .mockRejectedValueOnce(insertionError) // INSERT
      .mockRejectedValueOnce(new Error("Rollback failed"));

    const response = await request(app).post("/api/workflows/1/executions");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(insertionError.rollbackError.message).toBe("Rollback failed");
    expect(mockClient.release).toHaveBeenCalledOnce();
  });

  it("handles a connection acquisition failure", async () => {
    pool.connect.mockRejectedValueOnce(new Error("Database connection failed"));

    const response = await request(app).post("/api/workflows/1/executions");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(mockClient.query).not.toHaveBeenCalled();
    expect(mockClient.release).not.toHaveBeenCalled();
  });

  it("rolls back execution creation when outbox insertion fails", async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: "1", is_active: true }],
      }) // SELECT workflow
      .mockResolvedValueOnce({
        rows: [
          {
            id: "10",
            workflow_id: "1",
            status: "pending",
            started_at: null,
            finished_at: null,
            created_at: "2026-10-21T13:00:00.000Z",
          },
        ],
      }) // INSERT execution
      .mockResolvedValueOnce({ rows: [] }) // INSERT execution steps
      .mockRejectedValueOnce(new Error("Outbox insertion failed"))
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    const response = await request(app).post("/api/workflows/1/executions");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");

    expect(mockClient.query).toHaveBeenCalledWith("ROLLBACK");

    expect(mockClient.query.mock.calls.some(([sql]) => sql === "COMMIT")).toBe(
      false,
    );

    expect(mockClient.release).toHaveBeenCalledOnce();
  });

  describe("GET /api/workflows/:id/executions", () => {
    it("returns execution history for an existing workflow", async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [{ id: "1" }],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              id: "12",
              workflow_id: "1",
              status: "pending",
              started_at: null,
              finished_at: null,
              created_at: "2026-10-22T10:00:00.000Z",
            },
            {
              id: "11",
              workflow_id: "1",
              status: "completed",
              started_at: "2026-10-22T09:00:00.000Z",
              finished_at: "2026-10-22T09:05:00.000Z",
              created_at: "2026-10-22T09:00:00.000Z",
            },
          ],
        });

      const response = await request(app).get("/api/workflows/1/executions");

      expect(response.status).toBe(200);
      expect(response.body.executions).toHaveLength(2);
      expect(response.body.executions[0].id).toBe("12");
      expect(mockClient.query).toHaveBeenCalledTimes(2);
      expect(mockClient.release).toHaveBeenCalledOnce();
    });

    it("returns an empty array when a workflow has no executions", async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [{ id: "1" }],
        })
        .mockResolvedValueOnce({
          rows: [],
        });

      const response = await request(app).get("/api/workflows/1/executions");

      expect(response.status).toBe(200);
      expect(response.body.executions).toEqual([]);
      expect(mockClient.release).toHaveBeenCalledOnce();
    });

    it("returns 404 when the workflow does not exist", async () => {
      mockClient.query.mockResolvedValueOnce({
        rows: [],
      });

      const response = await request(app).get("/api/workflows/999/executions");

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
      expect(mockClient.release).toHaveBeenCalledOnce();
    });

    it("rejects an invalid workflow ID without connecting to the database", async () => {
      const response = await request(app).get("/api/workflows/abc/executions");

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
      expect(pool.connect).not.toHaveBeenCalled();
    });

    it("returns 500 and releases the client when a query fails", async () => {
      mockClient.query.mockRejectedValueOnce(
        new Error("Database query failed"),
      );

      const response = await request(app).get("/api/workflows/1/executions");

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
      expect(mockClient.release).toHaveBeenCalledOnce();
    });
  });
});

describe("POST /api/workflows/:id/steps", () => {
  it("creates a workflow step when the input is valid", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: "1" }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "101",
            workflow_id: "1",
            name: "Generate Thumbnail",
            step_type: "generate_thumbnail",
            config: { format: "jpg", width: 1280 },
            position: 1,
            created_at: "2026-11-25T10:00:00.000Z",
            updated_at: "2026-11-25T10:00:00.000Z",
          },
        ],
      });

    const response = await request(app)
      .post("/api/workflows/1/steps")
      .send({
        name: "Generate Thumbnail",
        step_type: "generate_thumbnail",
        config: { format: "jpg", width: 1280 },
        position: 1,
      });

    expect(response.status).toBe(201);
    expect(response.body.step).toMatchObject({
      id: "101",
      workflow_id: "1",
      name: "Generate Thumbnail",
      step_type: "generate_thumbnail",
      config: { format: "jpg", width: 1280 },
      position: 1,
    });

    expect(pool.query).toHaveBeenCalledTimes(2);

    expect(pool.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("FROM workflows"),
      ["1", "1"],
    );

    expect(pool.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("INSERT INTO workflow_steps"),
      [
        "1",
        "Generate Thumbnail",
        "generate_thumbnail",
        {
          format: "jpg",
          width: 1280,
        },
        {
          maxAttempts: 3,
          initialDelayMs: 1000,
          backoffMultiplier: 2,
          maxDelayMs: 10000,
          timeoutMs: 30000,
        },
        1,
      ],
    );
  });

  it("rejects an invalid workflow ID without querying the database", async () => {
    const response = await request(app).post("/api/workflows/abc/steps").send({
      name: "Generate Thumbnail",
      step_type: "generate_thumbnail",
      position: 1,
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects invalid step data without querying the database", async () => {
    const response = await request(app).post("/api/workflows/1/steps").send({
      name: "",
      step_type: "generate_thumbnail",
      position: 1.5,
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).post("/api/workflows/999/steps").send({
      name: "Generate Thumbnail",
      step_type: "generate_thumbnail",
      position: 1,
    });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("returns 409 when the step position already exists", async () => {
    const duplicatePositionError = Object.assign(
      new Error("Duplicate workflow step position"),
      {
        code: "23505",
        constraint: "workflow_steps_workflow_position_unique",
      },
    );

    pool.query
      .mockResolvedValueOnce({ rows: [{ id: "1" }] })
      .mockRejectedValueOnce(duplicatePositionError);

    const response = await request(app).post("/api/workflows/1/steps").send({
      name: "Generate Thumbnail",
      step_type: "generate_thumbnail",
      position: 1,
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STEP_POSITION_CONFLICT");
    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  it("handles an unexpected database error", async () => {
    pool.query.mockRejectedValueOnce(new Error("Database connection failed"));

    const response = await request(app).post("/api/workflows/1/steps").send({
      name: "Generate Thumbnail",
      step_type: "generate_thumbnail",
      position: 1,
    });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(pool.query).toHaveBeenCalledOnce();
  });
});

describe("GET /api/workflows/:id/steps", () => {
  it("returns all steps belonging to a workflow", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: "1" }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "101",
            workflow_id: "1",
            name: "Upload Video",
            step_type: "upload_video",
            config: {},
            position: 1,
          },
          {
            id: "102",
            workflow_id: "1",
            name: "Generate Thumbnail",
            step_type: "generate_thumbnail",
            config: { format: "jpg" },
            position: 2,
          },
        ],
      });

    const response = await request(app).get("/api/workflows/1/steps");

    expect(response.status).toBe(200);
    expect(response.body.steps).toHaveLength(2);
    expect(response.body.steps[0].name).toBe("Upload Video");
    expect(response.body.steps[1].name).toBe("Generate Thumbnail");
    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  it("returns an empty array when a workflow has no steps", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: "1" }],
      })
      .mockResolvedValueOnce({
        rows: [],
      });

    const response = await request(app).get("/api/workflows/1/steps");

    expect(response.status).toBe(200);
    expect(response.body.steps).toEqual([]);
    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({
      rows: [],
    });

    const response = await request(app).get("/api/workflows/999/steps");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("rejects an invalid workflow ID without querying the database", async () => {
    const response = await request(app).get("/api/workflows/abc/steps");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_WORKFLOW_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe("GET /api/workflows/:id/steps/:stepId", () => {
  it("returns a step belonging to the workflow", async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: "1" }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "101",
            workflow_id: "1",
            name: "Generate Thumbnail",
            step_type: "generate_thumbnail",
            config: { format: "jpg" },
            position: 1,
          },
        ],
      });

    const response = await request(app).get("/api/workflows/1/steps/101");

    expect(response.status).toBe(200);
    expect(response.body.step.id).toBe("101");
    expect(response.body.step.workflow_id).toBe("1");
    expect(pool.query).toHaveBeenCalledTimes(2);

    expect(pool.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("AND workflow_id = $2"),
      ["101", "1"],
    );
  });

  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get("/api/workflows/999/steps/101");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
    expect(pool.query).toHaveBeenCalledOnce();
  });

  it("returns 404 when the step does not belong to the workflow", async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: "1" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await request(app).get("/api/workflows/1/steps/202");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_STEP_NOT_FOUND");
  });

  it("rejects invalid IDs without querying the database", async () => {
    const response = await request(app).get("/api/workflows/1/steps/abc");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });
});
describe("PATCH /api/workflows/:id/steps/:stepId", () => {
  it("updates a workflow step", async () => {
    const updatedStep = {
      id: "10",
      workflow_id: "1",
      name: "Compress Video",
      step_type: "video_compression",
      config: { quality: "high" },
      position: 2,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T11:00:00.000Z",
    };

    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: "1" }],
      })
      .mockResolvedValueOnce({
        rows: [updatedStep],
      });

    const response = await request(app)
      .patch("/api/workflows/1/steps/10")
      .send({ name: "Compress Video" });

    expect(response.status).toBe(200);
    expect(response.body.step).toEqual(updatedStep);

    expect(pool.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("UPDATE workflow_steps"),
      ["Compress Video", "10", "1"],
    );

    expect(pool.query).toHaveBeenCalledTimes(2);
  });
  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .patch("/api/workflows/999/steps/10")
      .send({ name: "Updated Step" });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it("returns 404 when the step does not belong to the workflow", async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: "1" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await request(app)
      .patch("/api/workflows/1/steps/10")
      .send({ name: "Updated Step" });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_STEP_NOT_FOUND");
    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  it("rejects an empty update body", async () => {
    const response = await request(app)
      .patch("/api/workflows/1/steps/10")
      .send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects invalid step data", async () => {
    const response = await request(app)
      .patch("/api/workflows/1/steps/10")
      .send({ position: 0 });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects invalid workflow or step IDs", async () => {
    const response = await request(app)
      .patch("/api/workflows/abc/steps/10")
      .send({ name: "Updated Step" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("returns 409 when the updated position is already occupied", async () => {
    const duplicatePositionError = new Error("Duplicate position");
    duplicatePositionError.code = "23505";
    duplicatePositionError.constraint =
      "workflow_steps_workflow_position_unique";

    pool.query
      .mockResolvedValueOnce({ rows: [{ id: "1" }] })
      .mockRejectedValueOnce(duplicatePositionError);

    const response = await request(app)
      .patch("/api/workflows/1/steps/10")
      .send({ position: 2 });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STEP_POSITION_CONFLICT");
    expect(pool.query).toHaveBeenCalledTimes(2);
  });

  it("forwards unexpected database errors to the error handler", async () => {
    pool.query.mockRejectedValueOnce(new Error("Database unavailable"));

    const response = await request(app)
      .patch("/api/workflows/1/steps/10")
      .send({ name: "Updated Step" });

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
  });
});
describe("DELETE /api/workflows/:id/steps/:stepId", () => {
  it("deletes a workflow step", async () => {
    const deletedStep = {
      id: "10",
      workflow_id: "1",
      name: "Compress Video",
      step_type: "video_compression",
      config: { quality: "high" },
      position: 2,
      created_at: "2026-11-26T10:00:00.000Z",
      updated_at: "2026-11-26T11:00:00.000Z",
    };

    pool.query
      .mockResolvedValueOnce({ rows: [{ id: "1" }] })
      .mockResolvedValueOnce({ rows: [deletedStep] });

    const response = await request(app).delete("/api/workflows/1/steps/10");

    expect(response.status).toBe(200);
    expect(response.body.step).toEqual(deletedStep);
    expect(pool.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("DELETE FROM workflow_steps"),
      ["10", "1"],
    );
  });

  it("returns 404 when the workflow does not exist", async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).delete("/api/workflows/999/steps/10");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_NOT_FOUND");
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it("returns 404 when the step does not belong to the workflow", async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: "1" }] })
      .mockResolvedValueOnce({ rows: [] });

    const response = await request(app).delete("/api/workflows/1/steps/10");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("WORKFLOW_STEP_NOT_FOUND");
  });

  it("rejects invalid workflow or step IDs", async () => {
    const response = await request(app).delete("/api/workflows/abc/steps/10");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_ID");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("forwards unexpected database errors to the error handler", async () => {
    pool.query.mockRejectedValueOnce(new Error("Database unavailable"));

    const response = await request(app).delete("/api/workflows/1/steps/10");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
  });
});
describe("Request body protection", () => {
  it("rejects JSON payloads exceeding the size limit", async () => {
    const response = await request(app)
      .post("/api/workflows")
      .send({
        name: "Large Workflow",
        description: "a".repeat(101 * 1024),
      });

    expect(response.status).toBe(413);
    expect(response.body.error).toEqual({
      code: "PAYLOAD_TOO_LARGE",
      message: "Request body exceeds the allowed size",
    });

    expect(pool.query).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON payloads", async () => {
    const response = await request(app)
      .post("/api/workflows")
      .set("Content-Type", "application/json")
      .send('{"name":');

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: "INVALID_JSON",
      message: "Request body contains invalid JSON",
    });

    expect(pool.query).not.toHaveBeenCalled();
  });

  it("includes a request ID when rejecting oversized payloads", async () => {
    const response = await request(app)
      .post("/api/workflows")
      .send({
        name: "a".repeat(101 * 1024),
      });

    expect(response.status).toBe(413);
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  it("includes a request ID when rejecting malformed JSON", async () => {
    const response = await request(app)
      .post("/api/workflows")
      .set("Content-Type", "application/json")
      .send('{"name":');

    expect(response.status).toBe(400);
    expect(response.headers["x-request-id"]).toBeTruthy();
  });
});
describe("Error response security", () => {
  it("does not expose internal database error codes", async () => {
    const error = new Error("Sensitive database information");
    error.code = "XX000";

    pool.query.mockRejectedValueOnce(error);

    const response = await request(app).get("/api/workflows");

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred",
    });
  });

  it("handles invalid HTTP error status codes", async () => {
    const error = new Error("Unexpected failure");
    error.statusCode = 200;

    pool.query.mockRejectedValueOnce(error);

    const response = await request(app).get("/api/workflows");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_SERVER_ERROR");
  });

  it("does not expose internal details in 503 responses", async () => {
    const error = new Error("Internal database connection failure");
    error.statusCode = 503;
    error.code = "INTERNAL_CONNECTION_ERROR";

    pool.query.mockRejectedValueOnce(error);

    const response = await request(app).get("/api/workflows");

    expect(response.status).toBe(503);
    expect(response.body.error).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred",
    });
  });
});
