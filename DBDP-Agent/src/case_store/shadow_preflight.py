"""Run as the same non-root user on the replacement pod before it serves traffic."""
import os
import tempfile



from case_store import bge
from rewrite.core.f11 import payload


def main():
    with tempfile.TemporaryFile(dir=os.environ['REWRITE_BGE_REPORT_DIR']):
        pass
    feature = payload('SELECT 1', [{'Plan': {'Node Type':'Result','Actual Loops':1}}])
    assert len(bge.encode(feature)) == bge.DIM
    print('Rewrite BGE model and review volume are ready')


if __name__ == '__main__':
    main()
