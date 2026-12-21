import { diffLines } from '@/lib/lineDiff'

/** 비교 결과의 한 줄. 양쪽에 다 있으면 same, 현재 SQL에만 있으면 removed, 재작성 SQL에만 있으면 added */
export interface DiffLine {
  text: string
  kind: 'same' | 'removed' | 'added'
}

/**
 * 현재 SQL과 재작성 SQL을 줄 단위로 비교한다. SQL 분석 결과 화면과 같은 비교(`lib/lineDiff`)를 쓴다.
 * 들여쓰기(줄 양끝 공백)만 다른 줄은 같은 줄로 본다. 줄 안의 공백은 그대로 비교한다:
 * `'a b'`와 `'a  b'`처럼 문자열 안의 공백이 바뀌면 결과가 달라지므로 바뀐 줄로 보여야 한다.
 * 왼쪽(현재)에는 same·removed, 오른쪽(재작성)에는 same·added가 원래 순서대로 들어간다.
 */
export function diffSqlLines(
  before: string,
  after: string,
): { left: DiffLine[]; right: DiffLine[] } {
  const left: DiffLine[] = []
  const right: DiffLine[] = []
  const oldLines = before.split('\n')
  const newLines = after.split('\n')
  for (const line of diffLines(oldLines, newLines, (a, b) => a.trim() === b.trim())) {
    // 같은 줄도 쪽마다 제 글자를 적는다 (들여쓰기가 다를 수 있다)
    if (line.oldNo !== null) {
      left.push({ text: oldLines[line.oldNo - 1], kind: line.kind === 'del' ? 'removed' : 'same' })
    }
    if (line.newNo !== null) {
      right.push({ text: newLines[line.newNo - 1], kind: line.kind === 'add' ? 'added' : 'same' })
    }
  }
  return { left, right }
}

/** 나란히 놓은 한 줄. 한쪽에만 있는 줄이면 다른 쪽은 null(빈칸) */
export interface DiffRow {
  left: (DiffLine & { no: number }) | null
  right: (DiffLine & { no: number }) | null
}

/**
 * 두 SQL을 같은 줄끼리 마주 보게 늘어놓는다. 바뀐 구간은 삭제 줄과 추가 줄을 위에서부터 짝짓고,
 * 남는 쪽은 비워 둔다.
 */
export function alignDiff(before: string, after: string): DiffRow[] {
  const { left, right } = diffSqlLines(before, after)
  const rows: DiffRow[] = []
  let i = 0
  let j = 0
  while (i < left.length || j < right.length) {
    const l = left[i]
    const r = right[j]
    const leftChanged = l?.kind === 'removed'
    const rightChanged = r?.kind === 'added'
    const takeLeft = l && (leftChanged || !rightChanged)
    const takeRight = r && (rightChanged || !leftChanged)
    rows.push({
      left: takeLeft ? { ...l, no: i + 1 } : null,
      right: takeRight ? { ...r, no: j + 1 } : null,
    })
    if (takeLeft) i += 1
    if (takeRight) j += 1
  }
  return rows
}
