"""Index approved rows with matching original evidence. The OpenAI partition is independent."""
import argparse
import hashlib
import json
import os
from pathlib import Path

import psycopg
from case_store import bge
from case_store.api import vector_literal
from case_store.shadow import ELIGIBLE
from rewrite.core.f11 import payload


def case_text(case, evidence):
    if (evidence.get("case_id") != case["case_id"] or evidence.get("original_sql") != case["original_sql"]
            or evidence.get("target_id") != case["target_id"]
            or evidence.get("schema_revision") != case["schema_revision"]
            or evidence.get("original_parameters") != case["original_parameters"]):
        raise ValueError("evidence identity differs")
    runs = [r for r in evidence["trials"] if r["side"] == "original"]
    if not runs or any(r.get("status") != "pass" for r in runs):
        raise ValueError("original measured evidence unavailable")
    runs.sort(key=lambda r:r["execution_ms"])
    return payload(case["original_sql"], [r["plan"][0] for r in runs], len(runs)//2)


def index(directory):
    # Use a manifest keyed by ID so case IDs never become filesystem paths.
    manifest = json.loads((directory/"manifest.json").read_text()) if directory else {}
    totals={"eligible":0,"unchanged":0,"indexed":0,"missing_evidence":0,"invalid_evidence":0}
    with psycopg.connect(os.environ["CASE_STORE_DSN"],autocommit=True) as db:
        ids=db.execute("SELECT c.case_id FROM case_store.tuning_cases c WHERE "+ELIGIBLE+" ORDER BY c.case_id").fetchall()
        totals["eligible"]=len(ids)
        for (cid,) in ids:
            if cid not in manifest:
                totals["missing_evidence"]+=1
                continue
            with db.transaction():
                row=db.execute("SELECT c.wire_case FROM case_store.tuning_cases c WHERE "+ELIGIBLE+
                               " AND c.case_id=%s FOR SHARE",(cid,)).fetchone()
                if row is None:
                    continue
                path=(directory/manifest[cid]).resolve()
                if not path.is_relative_to(directory.resolve()):
                    raise ValueError("evidence outside manifest directory")
                try:
                    text=case_text(row[0],json.loads(path.read_text()))
                except (OSError,KeyError,ValueError,TypeError,IndexError):
                    totals["invalid_evidence"]+=1
                    continue
                digest=hashlib.sha256(text.encode()).hexdigest()
                key=(cid,bge.MODEL,bge.DIM,bge.VERSION)
                prev=db.execute("SELECT payload_hash FROM case_store.tuning_case_embeddings WHERE "
                                "(case_id,model,dimensions,preprocessing_version)=(%s,%s,%s,%s)",key).fetchone()
                if prev==(digest,):
                    totals["unchanged"]+=1
                    continue
                vector=vector_literal(bge.encode(text))
                db.execute("""INSERT INTO case_store.tuning_case_embeddings
                    (case_id,model,dimensions,preprocessing_version,payload_hash,embedding)
                    VALUES (%s,%s,%s,%s,%s,%s::public.vector)
                    ON CONFLICT(case_id,model,dimensions,preprocessing_version) DO UPDATE
                    SET payload_hash=excluded.payload_hash,embedding=excluded.embedding""",(*key,digest,vector))
                totals["indexed"]+=1
    return totals


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence",type=Path)
    print(json.dumps(index(parser.parse_args().evidence)))
