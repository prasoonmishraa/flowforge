ALTER TABLE workflow_steps
ADD COLUMN retry_policy JSONB NOT NULL
DEFAULT '{
    "maxAttempts": 3,
    "initialDelayMs": 1000,
    "backoffMultiplier": 2,
    "maxDelayMs": 10000
}'::jsonb
CHECK (jsonb_typeof(retry_policy) = 'object');

ALTER TABLE execution_steps
ADD COLUMN retry_policy JSONB NOT NULL
DEFAULT '{
    "maxAttempts": 3,
    "initialDelayMs": 1000,
    "backoffMultiplier": 2,
    "maxDelayMs": 10000
}'::jsonb
CHECK (jsonb_typeof(retry_policy) = 'object');
