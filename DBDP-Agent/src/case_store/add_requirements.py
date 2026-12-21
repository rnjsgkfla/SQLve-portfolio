"""Add schema requirements to stored cases without re-approval.

Adding requirements only narrows where a case applies, so it does not need a new DBA approval.
Existing requirements are kept; any other change to a case still goes through approve.py.

Input: JSON object {case_id: [Requirement, ...]} with the requirements to add.
"""
import argparse
import json
import os
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb
from pydantic import TypeAdapter, ValidationError

from rewrite.core.models import ApprovedCase, Requirement


def add_requirements(dsn, additions):
    updated = []
    with psycopg.connect(dsn) as conn:
        for case_id, requirements in additions.items():
            row = conn.execute(
                "SELECT wire_case FROM case_store.tuning_cases WHERE case_id = %s FOR UPDATE", (case_id,)
            ).fetchone()
            if not row:
                raise ValueError(f"{case_id}: no such case")
            case = ApprovedCase.model_validate(row[0])
            relations = {r.key() for r in case.relations}
            for requirement in requirements:
                if requirement.relation.key() not in relations:
                    raise ValueError(f"{case_id}: requirement on a relation the case does not reference")
            merged = list(case.requirements)
            merged += [r for r in requirements if r not in merged]
            if len(merged) == len(case.requirements):
                continue
            amended = case.model_copy(update={"requirements": merged})
            conn.execute("UPDATE case_store.tuning_cases SET wire_case = %s WHERE case_id = %s",
                         (Jsonb(amended.model_dump(mode="json")), case_id))
            updated.append(case_id)
    return updated


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("additions", type=Path)
    args = parser.parse_args()
    try:
        additions = TypeAdapter(dict[str, list[Requirement]]).validate_python(
            json.loads(args.additions.read_text()))
    except (OSError, ValueError, ValidationError):
        parser.exit(1, "Cannot read a {case_id: [Requirement]} JSON object.\n")
    try:
        updated = add_requirements(os.environ["CASE_STORE_DSN"], additions)
    except ValueError as exc:
        parser.exit(1, f"Rejected: {exc}\n")
    except psycopg.Error:
        parser.exit(1, "Could not update the case database.\n")
    print(f"Cases updated: {len(updated)} of {len(additions)}")


if __name__ == "__main__":
    main()
