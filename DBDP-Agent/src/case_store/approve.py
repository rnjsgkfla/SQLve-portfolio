"""Record a reviewed tuning case and assign its retrieval partition."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Literal

import psycopg
from psycopg.types.json import Jsonb

from rewrite.core.models import ApprovedCase
from rewrite.tools.sql import validate_parameters, validate_select


def approve(dsn: str, case: ApprovedCase, partition: Literal["search", "evaluation"]):
    if partition not in ("search", "evaluation"):
        raise ValueError("partition must be search or evaluation")
    if case.approval_status != "approved" or not all(
        value and value.strip() for value in (case.approved_by, case.target_id, case.schema_revision, case.db_version)
    ):
        raise ValueError("expected a DBA-approved case with a target, schema revision and DB version")
    now = datetime.now(timezone.utc)
    if case.approved_at is None or case.approved_at > now or (case.valid_until is not None and case.valid_until < now):
        raise ValueError("approval must be current")
    for sql in (case.original_sql, case.tuned_sql):
        validate_select(sql)
        validate_parameters(sql, case.original_parameters)

    # Compare the normalized JSON text to keep integer and decimal bindings distinct.
    with psycopg.connect(dsn) as conn:
        saved = conn.execute(
            """
            UPDATE case_store.tuning_cases
            SET wire_case = %s, target_id = %s, approval_status = 'approved',
                split_partition = %s, approved_at = %s, valid_until = %s
            WHERE case_id = %s AND validation_status = 'validated' AND performance_improved
              AND approval_status = 'pending' AND split_partition = 'unassigned'
              AND wire_case->>'original_sql' = %s AND wire_case->>'tuned_sql' = %s
              AND coalesce(wire_case->'original_parameters', '{}'::jsonb)::text = (%s::jsonb)::text
            RETURNING case_id
            """,
            (Jsonb(case.model_dump(mode="json")), case.target_id, partition, case.approved_at, case.valid_until,
             case.case_id, case.original_sql, case.tuned_sql, Jsonb(case.original_parameters)),
        ).fetchone()
        if not saved:
            raise ValueError("case is not an eligible pending case with the reviewed SQL and parameters")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reviewed_case", type=Path, help="JSON object in the ApprovedCase format")
    parser.add_argument("--partition", required=True, choices=("search", "evaluation"))
    args = parser.parse_args()
    try:
        case = ApprovedCase.model_validate(json.loads(args.reviewed_case.read_text()))
    except (OSError, ValueError):
        parser.exit(1, "Cannot read a valid ApprovedCase JSON object.\n")
    try:
        approve(os.environ["CASE_STORE_DSN"], case, args.partition)
    except ValueError as exc:
        parser.exit(1, f"Approval rejected: {exc}\n")
    except psycopg.Error:
        parser.exit(1, "Approval could not be saved to the case database.\n")
    print(f"Recorded approval for {case.case_id} in {args.partition} partition")


if __name__ == "__main__":
    main()
