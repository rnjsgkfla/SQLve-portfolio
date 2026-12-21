"""Show why a query rewrite needs a result check. No database required."""
from dbdp_mcp.tools.rewrite_comparison import _compare_rows


def main():
    original = [(1,), (None,), (1,)]
    examples = [
        ("순서만 변경", [(None,), (1,), (1,)], False),
        ("중복 행 누락", [(None,), (1,)], False),
        ("정렬 조건이 있는데 순서가 변경됨", [(None,), (1,), (1,)], True),
    ]
    print(f"원본 행 {original}")
    for label, candidate, ordered in examples:
        result = _compare_rows(original, candidate, ordered=ordered)
        print(f"{label}  {candidate}  →  {result}")


if __name__ == "__main__":
    main()
