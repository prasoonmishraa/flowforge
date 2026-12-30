--
-- PostgreSQL database dump
--

\restrict KrLixkvhLYO8zwoN2BWHBsePTZVgcnGH3OPCq7u83nLPGarcXbVENqcpbeME76k

-- Dumped from database version 18.7 (Debian 18.7-1.pgdg13+5)
-- Dumped by pg_dump version 18.7 (Debian 18.7-1.pgdg13+5)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: prevent_invalid_execution_step_transition(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_invalid_execution_step_transition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Allow updates that do not change the status.
    IF OLD.status = NEW.status THEN
        RETURN NEW;
    END IF;

    -- Validate the requested status transition.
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


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT auth_sessions_expiration_check CHECK ((expires_at > created_at)),
    CONSTRAINT auth_sessions_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: auth_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.auth_sessions ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.auth_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: execution_step_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.execution_step_dependencies (
    execution_id bigint NOT NULL,
    step_id bigint NOT NULL,
    depends_on_step_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT execution_step_dependencies_no_self_reference CHECK ((step_id <> depends_on_step_id))
);


--
-- Name: execution_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.execution_steps (
    id bigint NOT NULL,
    execution_id bigint NOT NULL,
    workflow_step_id bigint,
    name character varying(150) NOT NULL,
    step_type character varying(100) NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    "position" integer NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    result jsonb,
    retry_policy jsonb DEFAULT '{"maxDelayMs": 10000, "maxAttempts": 3, "initialDelayMs": 1000, "backoffMultiplier": 2}'::jsonb NOT NULL,
    CONSTRAINT execution_steps_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT execution_steps_config_check CHECK ((jsonb_typeof(config) = 'object'::text)),
    CONSTRAINT execution_steps_name_check CHECK ((btrim((name)::text) <> ''::text)),
    CONSTRAINT execution_steps_position_check CHECK (("position" > 0)),
    CONSTRAINT execution_steps_retry_policy_check CHECK ((jsonb_typeof(retry_policy) = 'object'::text)),
    CONSTRAINT execution_steps_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('running'::character varying)::text, ('completed'::character varying)::text, ('failed'::character varying)::text, ('skipped'::character varying)::text]))),
    CONSTRAINT execution_steps_step_type_check CHECK ((btrim((step_type)::text) <> ''::text))
);


--
-- Name: execution_steps_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.execution_steps ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.execution_steps_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.executions (
    id bigint NOT NULL,
    workflow_id bigint NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    worker_token uuid,
    locked_until timestamp with time zone,
    last_heartbeat_at timestamp with time zone,
    CONSTRAINT executions_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('running'::character varying)::text, ('completed'::character varying)::text, ('failed'::character varying)::text])))
);


--
-- Name: executions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.executions ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.executions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: outbox_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.outbox_events (
    id bigint NOT NULL,
    event_type character varying(100) NOT NULL,
    aggregate_id bigint NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lock_token uuid,
    locked_until timestamp with time zone,
    last_error text,
    CONSTRAINT outbox_events_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT outbox_events_event_type_check CHECK ((btrim((event_type)::text) <> ''::text)),
    CONSTRAINT outbox_lock_fields_check CHECK ((((lock_token IS NULL) AND (locked_until IS NULL)) OR ((lock_token IS NOT NULL) AND (locked_until IS NOT NULL)))),
    CONSTRAINT outbox_published_unlocked_check CHECK (((published_at IS NULL) OR ((lock_token IS NULL) AND (locked_until IS NULL))))
);


--
-- Name: outbox_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.outbox_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.outbox_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id bigint NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.users ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: workflow_step_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflow_step_dependencies (
    workflow_id bigint NOT NULL,
    step_id bigint NOT NULL,
    depends_on_step_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workflow_step_dependencies_no_self_reference CHECK ((step_id <> depends_on_step_id))
);


--
-- Name: workflow_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflow_steps (
    id bigint NOT NULL,
    workflow_id bigint NOT NULL,
    name character varying(150) NOT NULL,
    step_type character varying(100) NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    retry_policy jsonb DEFAULT '{"maxDelayMs": 10000, "maxAttempts": 3, "initialDelayMs": 1000, "backoffMultiplier": 2}'::jsonb NOT NULL,
    CONSTRAINT workflow_steps_config_check CHECK ((jsonb_typeof(config) = 'object'::text)),
    CONSTRAINT workflow_steps_name_check CHECK ((btrim((name)::text) <> ''::text)),
    CONSTRAINT workflow_steps_position_check CHECK (("position" > 0)),
    CONSTRAINT workflow_steps_retry_policy_check CHECK ((jsonb_typeof(retry_policy) = 'object'::text)),
    CONSTRAINT workflow_steps_step_type_check CHECK ((btrim((step_type)::text) <> ''::text))
);


--
-- Name: workflow_steps_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.workflow_steps ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.workflow_steps_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: workflows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workflows (
    id bigint NOT NULL,
    name character varying(150) NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id bigint
);


--
-- Name: workflows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.workflows ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.workflows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: execution_step_dependencies execution_step_dependencies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_step_dependencies
    ADD CONSTRAINT execution_step_dependencies_pkey PRIMARY KEY (execution_id, step_id, depends_on_step_id);


--
-- Name: execution_steps execution_steps_execution_id_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_steps
    ADD CONSTRAINT execution_steps_execution_id_id_unique UNIQUE (execution_id, id);


--
-- Name: execution_steps execution_steps_execution_position_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_steps
    ADD CONSTRAINT execution_steps_execution_position_unique UNIQUE (execution_id, "position");


--
-- Name: execution_steps execution_steps_execution_workflow_step_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_steps
    ADD CONSTRAINT execution_steps_execution_workflow_step_unique UNIQUE (execution_id, workflow_step_id);


--
-- Name: execution_steps execution_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_steps
    ADD CONSTRAINT execution_steps_pkey PRIMARY KEY (id);


--
-- Name: executions executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.executions
    ADD CONSTRAINT executions_pkey PRIMARY KEY (id);


--
-- Name: outbox_events outbox_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: workflow_step_dependencies workflow_step_dependencies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_step_dependencies
    ADD CONSTRAINT workflow_step_dependencies_pkey PRIMARY KEY (workflow_id, step_id, depends_on_step_id);


--
-- Name: workflow_steps workflow_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_steps
    ADD CONSTRAINT workflow_steps_pkey PRIMARY KEY (id);


--
-- Name: workflow_steps workflow_steps_workflow_id_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_steps
    ADD CONSTRAINT workflow_steps_workflow_id_id_unique UNIQUE (workflow_id, id);


--
-- Name: workflow_steps workflow_steps_workflow_position_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_steps
    ADD CONSTRAINT workflow_steps_workflow_position_unique UNIQUE (workflow_id, "position");


--
-- Name: workflows workflows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflows
    ADD CONSTRAINT workflows_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_expires_at_idx ON public.auth_sessions USING btree (expires_at);


--
-- Name: auth_sessions_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user_id_idx ON public.auth_sessions USING btree (user_id);


--
-- Name: idx_execution_step_dependencies_predecessor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_execution_step_dependencies_predecessor ON public.execution_step_dependencies USING btree (execution_id, depends_on_step_id);


--
-- Name: idx_executions_locked_until; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_executions_locked_until ON public.executions USING btree (locked_until) WHERE ((status)::text = 'running'::text);


--
-- Name: idx_outbox_events_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_events_pending ON public.outbox_events USING btree (next_attempt_at, created_at) WHERE (published_at IS NULL);


--
-- Name: idx_workflow_step_dependencies_predecessor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workflow_step_dependencies_predecessor ON public.workflow_step_dependencies USING btree (workflow_id, depends_on_step_id);


--
-- Name: idx_workflows_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workflows_user_id ON public.workflows USING btree (user_id);


--
-- Name: users_email_lower_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_lower_unique_idx ON public.users USING btree (lower((email)::text));


--
-- Name: execution_steps execution_steps_status_transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER execution_steps_status_transition_guard BEFORE UPDATE OF status ON public.execution_steps FOR EACH ROW EXECUTE FUNCTION public.prevent_invalid_execution_step_transition();


--
-- Name: auth_sessions auth_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: execution_step_dependencies execution_step_dependencies_predecessor_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_step_dependencies
    ADD CONSTRAINT execution_step_dependencies_predecessor_fk FOREIGN KEY (execution_id, depends_on_step_id) REFERENCES public.execution_steps(execution_id, id) ON DELETE CASCADE;


--
-- Name: execution_step_dependencies execution_step_dependencies_step_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_step_dependencies
    ADD CONSTRAINT execution_step_dependencies_step_fk FOREIGN KEY (execution_id, step_id) REFERENCES public.execution_steps(execution_id, id) ON DELETE CASCADE;


--
-- Name: execution_steps execution_steps_execution_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_steps
    ADD CONSTRAINT execution_steps_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES public.executions(id) ON DELETE CASCADE;


--
-- Name: execution_steps execution_steps_workflow_step_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.execution_steps
    ADD CONSTRAINT execution_steps_workflow_step_id_fkey FOREIGN KEY (workflow_step_id) REFERENCES public.workflow_steps(id) ON DELETE SET NULL;


--
-- Name: executions executions_workflow_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.executions
    ADD CONSTRAINT executions_workflow_id_fkey FOREIGN KEY (workflow_id) REFERENCES public.workflows(id);


--
-- Name: outbox_events outbox_events_aggregate_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_aggregate_id_fkey FOREIGN KEY (aggregate_id) REFERENCES public.executions(id) ON DELETE RESTRICT;


--
-- Name: workflow_step_dependencies workflow_step_dependencies_predecessor_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_step_dependencies
    ADD CONSTRAINT workflow_step_dependencies_predecessor_fk FOREIGN KEY (workflow_id, depends_on_step_id) REFERENCES public.workflow_steps(workflow_id, id) ON DELETE CASCADE;


--
-- Name: workflow_step_dependencies workflow_step_dependencies_step_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_step_dependencies
    ADD CONSTRAINT workflow_step_dependencies_step_fk FOREIGN KEY (workflow_id, step_id) REFERENCES public.workflow_steps(workflow_id, id) ON DELETE CASCADE;


--
-- Name: workflow_steps workflow_steps_workflow_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflow_steps
    ADD CONSTRAINT workflow_steps_workflow_id_fkey FOREIGN KEY (workflow_id) REFERENCES public.workflows(id) ON DELETE CASCADE;


--
-- Name: workflows workflows_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workflows
    ADD CONSTRAINT workflows_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--

\unrestrict KrLixkvhLYO8zwoN2BWHBsePTZVgcnGH3OPCq7u83nLPGarcXbVENqcpbeME76k
