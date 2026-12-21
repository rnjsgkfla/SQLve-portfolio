import { diffArrays } from 'diff'

/** 줄 단위 비교 결과 한 줄 */
export interface DiffLine {
  kind: 'context' | 'add' | 'del'
  text: string
  /** 원본 줄 번호 (1부터). 추가된 줄이면 null */
  oldNo: number | null
  /** 바뀐 쪽 줄 번호 (1부터). 지운 줄이면 null */
  newNo: number | null
}

/** 들여쓰기와 줄 안의 공백 수만 다르면 같은 줄로 본다 */
const sameIgnoringSpaces = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ') === b.trim().replace(/\s+/g, ' ')

/**
 * jsdiff로 줄을 비교하고 원본과 후보 줄 번호를 연결한다.
 * `sameLine`으로 두 줄을 같다고 볼 기준을 바꿀 수 있다. 기본은 공백 수 차이를 무시한다.
 */
export function diffLines(
  oldLines: string[],
  newLines: string[],
  sameLine: (a: string, b: string) => boolean = sameIgnoringSpaces,
): DiffLine[] {
  const changes = diffArrays(oldLines, newLines, { comparator: sameLine })
  let oldNo = 1
  let newNo = 1
  return changes.flatMap((change) =>
    change.value.map((text): DiffLine => ({
      kind: change.added ? 'add' : change.removed ? 'del' : 'context',
      text,
      oldNo: change.added ? null : oldNo++,
      newNo: change.removed ? null : newNo++,
    })),
  )
}
