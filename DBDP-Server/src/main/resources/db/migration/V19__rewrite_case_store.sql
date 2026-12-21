-- The case store uses pgvector for similarity search.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE SCHEMA IF NOT EXISTS case_store;

CREATE TABLE IF NOT EXISTS case_store.tuning_cases (
    case_id text PRIMARY KEY,
    source_hash text NOT NULL,
    record jsonb NOT NULL,
    wire_case jsonb NOT NULL,
    target_id text,
    validation_status text NOT NULL CHECK (validation_status IN ('draft', 'running', 'validated', 'rejected', 'inconclusive')),
    approval_status text NOT NULL CHECK (approval_status IN ('pending', 'approved', 'revoked')),
    split_partition text NOT NULL CHECK (split_partition IN ('unassigned', 'search', 'evaluation')),
    performance_improved boolean NOT NULL,
    approved_at timestamptz,
    valid_until timestamptz,
    CHECK ((wire_case->>'case_id') IS NOT DISTINCT FROM case_id),
    CHECK ((wire_case->>'approval_status') IS NOT DISTINCT FROM approval_status),
    CHECK ((wire_case->>'target_id') IS NOT DISTINCT FROM target_id),
    CHECK ((wire_case->>'approved_at')::timestamptz IS NOT DISTINCT FROM approved_at),
    CHECK ((wire_case->>'valid_until')::timestamptz IS NOT DISTINCT FROM valid_until),
    CHECK (valid_until IS NULL OR (approved_at IS NOT NULL AND valid_until >= approved_at)),
    CHECK (approval_status <> 'approved' OR (
        validation_status = 'validated' AND target_id IS NOT NULL
        AND approved_at IS NOT NULL AND coalesce(wire_case->>'approved_by', '') <> ''
    ))
);

CREATE TABLE IF NOT EXISTS case_store.tuning_case_embeddings (
    case_id text NOT NULL REFERENCES case_store.tuning_cases(case_id) ON DELETE CASCADE,
    model text NOT NULL,
    dimensions int NOT NULL CHECK (dimensions > 0),
    preprocessing_version text NOT NULL,
    payload_hash text NOT NULL,
    embedding public.vector NOT NULL,
    PRIMARY KEY (case_id, model, dimensions, preprocessing_version),
    CHECK (public.vector_dims(embedding) = dimensions AND public.vector_norm(embedding) > 0)
);
