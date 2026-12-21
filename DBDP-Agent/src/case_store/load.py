"""Import the local reviewed catalog and optionally generate embeddings."""
import argparse
import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace

import httpx
import psycopg
from psycopg.types.json import Jsonb

from case_store.api import PREPROCESSING_VERSION, vector_literal
from rewrite.config import Settings
from rewrite.tools.clients import DependencyError, OpenAIClient, Transport
from rewrite.tools.privacy import search_payload


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def load(path, embed):
    records = json.loads(path.read_text())
    with psycopg.connect(os.environ["CASE_STORE_DSN"]) as conn:
        conn.execute(Path(__file__).with_name("schema.sql").read_text())
        for record in records:
            case = record["rewrite_case"]
            case_id = record["case_id"]
            if (case["case_id"] != case_id or case["approval_status"] != "pending"
                    or record["approval_status"] != "pending"
                    or record["validation_status"] != "validated"
                    or record["split_partition"] != "unassigned"
                    or record["retrieval_eligible"] is not False):
                raise ValueError(f"{case_id}: expected an unassigned validated/pending import")
            source_hash = digest(json.dumps(case, ensure_ascii=False, sort_keys=True))
            saved = conn.execute(
                """
                INSERT INTO case_store.tuning_cases (
                    case_id, source_hash, record, wire_case, target_id, validation_status,
                    approval_status, split_partition, performance_improved, approved_at, valid_until
                ) VALUES (%s,%s,%s,%s,%s,'validated','pending','unassigned',%s,%s,%s)
                ON CONFLICT (case_id) DO NOTHING
                RETURNING source_hash
                """,
                (case_id, source_hash, Jsonb(record), Jsonb(case), case.get("target_id"),
                 record["validation"]["performance_status"] == "faster",
                 case.get("approved_at"), case.get("valid_until")),
            ).fetchone()
            if not saved:
                saved = conn.execute(
                    "SELECT source_hash FROM case_store.tuning_cases WHERE case_id = %s", (case_id,)
                ).fetchone()
            if not saved or saved[0] != source_hash:
                raise ValueError(f"{case_id}: stored case differs; assign a new case ID")
    print(f"Case records checked: {len(records)}", flush=True)
    if embed:
        embed_records(records)


def embed_records(records):
    """Generate missing embeddings after the caller has checked existing rows."""
    settings = SimpleNamespace(
        openai_key=os.environ["OPENAI_API_KEY"],
        embedding_model=os.getenv("REWRITE_EMBEDDING_MODEL", Settings.embedding_model),
        embedding_dimensions=int(os.getenv("REWRITE_EMBEDDING_DIMENSIONS", str(Settings.embedding_dimensions))),
    )
    with httpx.Client(timeout=30, follow_redirects=False) as http:
        client = OpenAIClient(settings, Transport(http))
        with psycopg.connect(os.environ["CASE_STORE_DSN"], autocommit=True) as conn:
            created = 0
            for record in records:
                case, = conn.execute(
                    "SELECT wire_case FROM case_store.tuning_cases WHERE case_id = %s", (record["case_id"],)
                ).fetchone()
                text = json.dumps({"sql": case["original_sql"], "bottlenecks": case.get("bottlenecks") or []})
                payload_hash = digest(json.dumps(search_payload(text), ensure_ascii=False))
                key = (case["case_id"], settings.embedding_model,
                       settings.embedding_dimensions, PREPROCESSING_VERSION)
                previous = conn.execute(
                    """
                    SELECT payload_hash FROM case_store.tuning_case_embeddings
                    WHERE (case_id, model, dimensions, preprocessing_version) = (%s,%s,%s,%s)
                    """, key,
                ).fetchone()
                if previous and previous[0] == payload_hash:
                    continue
                vector = client.embed(text)
                conn.execute(
                    """
                    INSERT INTO case_store.tuning_case_embeddings (
                        case_id, model, dimensions, preprocessing_version, payload_hash, embedding
                    ) VALUES (%s,%s,%s,%s,%s,%s::public.vector)
                    ON CONFLICT (case_id, model, dimensions, preprocessing_version)
                    DO UPDATE SET payload_hash = excluded.payload_hash, embedding = excluded.embedding
                    """, (*key, payload_hash, vector_literal(vector)),
                )
                created += 1
                print(f"Embedded {case['case_id']}", flush=True)
            print(f"Embeddings created or updated: {created}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("--embed", action="store_true")
    args = parser.parse_args()
    try:
        load(args.catalog, args.embed)
    except DependencyError as exc:
        response = getattr(exc.__cause__, "response", None)
        status = f" (HTTP {response.status_code})" if response is not None else ""
        raise SystemExit(str(exc) + status) from None


if __name__ == "__main__":
    main()
