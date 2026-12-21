"""Bounded CPU queue and offline indexing eligibility."""
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore

workers = ThreadPoolExecutor(max_workers=1, thread_name_prefix="rewrite-shadow")
slots = BoundedSemaphore(4)
ELIGIBLE = """
 c.validation_status='validated' AND c.approval_status='approved' AND c.performance_improved
 AND c.split_partition='search' AND c.approved_at<=now()
 AND (c.valid_until IS NULL OR c.valid_until>=now())
 AND nullif(trim(c.wire_case->>'approved_by'),'') IS NOT NULL
 AND lower(c.wire_case->>'approved_by') !~ '(fixture|simulat|mock|assumed|^seed:)'
"""
