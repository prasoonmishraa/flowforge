CREATE OR REPLACE FUNCTION prevent_invalid_execution_step_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- Allow updates that do not change the status.
    IF OLD.status = NEW.status THEN
        RETURN NEW;
    END IF;

    --Validate the requested status transition.
    IF NOT (
        (OLD.status = 'pending' AND NEW.status IN ('running', 'skipped'))
        OR
        (OLD.status = 'running' AND NEW.status IN ('completed', 'failed'))
        OR
        (OLD.status = 'failed' AND NEW.status = 'running')
    ) THEN
        RAISE EXCEPTION
            'Invalid execution step status transition: % -> %',
            OLD.status,
            NEW.status
        USING
            ERRCODE = '23514',
            CONSTRAINT = 'execution_steps_status_transition_check';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER execution_steps_status_transition_guard
BEFORE UPDATE OF status
ON execution_steps
FOR EACH ROW
EXECUTE FUNCTION prevent_invalid_execution_step_transition();