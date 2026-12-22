BEGIN;

CREATE TABLE users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX users_email_lower_unique_idx
    ON users (LOWER(email));

ALTER TABLE workflows
    ADD COLUMN user_id BIGINT
    REFERENCES users(id)
    ON DELETE RESTRICT;

CREATE INDEX idx_workflows_user_id
    ON workflows(user_id);

COMMIT;
