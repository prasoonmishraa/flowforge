CREATE TABLE execution_steps (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    execution_id BIGINT NOT NULL
        REFERENCES executions(id)
        ON DELETE CASCADE,

    workflow_step_id BIGINT
        REFERENCES workflow_steps(id)
        ON DELETE SET NULL,

    name VARCHAR(150) NOT NULL
        CHECK (BTRIM(name) <> ''),

    step_type VARCHAR(100) NOT NULL
        CHECK (BTRIM(step_type) <> ''),

    config JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(config) = 'object'),

    position INTEGER NOT NULL
        CHECK (position > 0),

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (
            status IN (
                'pending',
                'running',
                'completed',
                'failed',
                'skipped'
            )
        ),

    attempts INTEGER NOT NULL DEFAULT 0
        CHECK (attempts >= 0),

    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    last_error TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT execution_steps_execution_position_unique
        UNIQUE (execution_id, position),

    CONSTRAINT execution_steps_execution_id_id_unique
        UNIQUE (execution_id, id),

    CONSTRAINT execution_steps_execution_workflow_step_unique
        UNIQUE (execution_id, workflow_step_id)
);

CREATE TABLE execution_step_dependencies (
    execution_id BIGINT NOT NULL,
    step_id BIGINT NOT NULL,
    depends_on_step_id BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT execution_step_dependencies_pkey
        PRIMARY KEY (execution_id, step_id, depends_on_step_id),

    CONSTRAINT execution_step_dependencies_step_fk
        FOREIGN KEY (execution_id, step_id)
        REFERENCES execution_steps(execution_id, id)
        ON DELETE CASCADE,

    CONSTRAINT execution_step_dependencies_predecessor_fk
        FOREIGN KEY (execution_id, depends_on_step_id)
        REFERENCES execution_steps(execution_id, id)
        ON DELETE CASCADE,

    CONSTRAINT execution_step_dependencies_no_self_reference
        CHECK (step_id <> depends_on_step_id)
);

CREATE INDEX idx_execution_step_dependencies_predecessor
    ON execution_step_dependencies(execution_id, depends_on_step_id);
