import Prism from 'prismjs'
import 'prismjs/components/prism-sql'
import type { ChangeData, HunkData, TokenNode } from 'react-diff-view'

import { diffLines } from '@/lib/lineDiff'

/** diff 렌더러에 원본 줄 번호를 유지한 채 전체 SQL을 전달한다. */
export function sqlHunk(original: string, improved: string): HunkData {
  const oldLines = original.replace(/\n$/, '').split('\n')
  const newLines = improved.replace(/\n$/, '').split('\n')
  const changes = diffLines(oldLines, newLines).map((line): ChangeData => {
    if (line.kind === 'add')
      return { type: 'insert', isInsert: true, content: line.text, lineNumber: line.newNo! }
    if (line.kind === 'del')
      return { type: 'delete', isDelete: true, content: line.text, lineNumber: line.oldNo! }
    return {
      type: 'normal',
      isNormal: true,
      content: line.text,
      oldLineNumber: line.oldNo!,
      newLineNumber: line.newNo!,
    }
  })
  return {
    content: `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    oldStart: 1,
    newStart: 1,
    oldLines: oldLines.length,
    newLines: newLines.length,
    changes,
  }
}

/** SQL 전체를 Prism으로 읽어 여러 줄 문자열과 주석의 문맥을 보존한다. HTML 삽입은 하지 않는다. */
export function sqlTokens(sql: string): TokenNode[][] {
  const lines: TokenNode[][] = [[]]
  function append(value: string | Prism.Token | (string | Prism.Token)[], className = '') {
    if (Array.isArray(value)) {
      value.forEach((token) => append(token, className))
    } else if (typeof value !== 'string') {
      append(value.content, `${className} token ${value.type}`)
    } else {
      value.split('\n').forEach((part, index) => {
        if (index > 0) lines.push([])
        lines[lines.length - 1].push(
          className ? { type: 'element', className, value: part } : { type: 'text', value: part },
        )
      })
    }
  }
  append(Prism.tokenize(sql, Prism.languages.sql))
  return lines
}

/** 원본 SQL 기준 줄 번호. 추가된 줄(개선 SQL에만 있는 줄)은 null */
export function originalLine(change: ChangeData): number | null {
  return change.type === 'insert'
    ? null
    : change.type === 'normal'
      ? change.oldLineNumber
      : change.lineNumber
}

/** 개선 SQL 기준 줄 번호. 삭제된 줄(원본에만 있는 줄)은 null */
export function improvedLine(change: ChangeData): number | null {
  return change.type === 'delete'
    ? null
    : change.type === 'normal'
      ? change.newLineNumber
      : change.lineNumber
}
