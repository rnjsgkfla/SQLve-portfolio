import { CARD_PANEL } from '@/components/common/cardStyles'
import { type SqlTokenKind, tokenizeSql } from '@/lib/sqlDisplay'
import { cn } from '@/lib/utils'

import type { DiffRow } from './sqlDiff'
import type { compareSql } from './sqlNotes'

/** 문법 색. SQL 분석 결과의 SQL 비교(`.result-sql-diff`)와 같다 */
const TOKEN_CLASS: Record<SqlTokenKind, string | undefined> = {
  keyword: 'font-semibold text-result-body',
  string: 'text-result-label',
  comment: 'text-result-muted italic',
  plain: undefined,
}

/**
 * SQL 한 줄. 문법 색은 분석 화면과 같은 규칙(`tokenizeSql`)으로 입히고, `marks`에 든 이름(병목 노드가
 * 읽는 테이블)은 바탕을 칠한다. 이름은 단어 단위로만, 문자열과 주석 밖에서만 찾는다
 * (`web_sales`가 `web_sales_history` 안에서 칠해지지 않게).
 */
export function SqlText({ text, marks = [] }: { text: string; marks?: string[] }) {
  return tokenizeSql(text).map((token, index) =>
    token.kind === 'plain' ? (
      <Marked key={index} text={token.text} marks={marks} />
    ) : (
      <span key={index} className={TOKEN_CLASS[token.kind]}>
        {token.text}
      </span>
    ),
  )
}

/**
 * 병목 테이블 표시. 이름 뒤에 연한 주황(주의 색) 바탕을 깐다.
 * 빨강은 비교 표에서 삭제 줄의 색이라 쓰지 않는다. 분홍·초록 줄 위에서도 보이게 주의 바탕보다 조금 진하게 둔다.
 */
export const SQL_MARK = 'rounded-[3px] bg-result-warn/20'

function Marked({ text, marks }: { text: string; marks: string[] }) {
  if (marks.length === 0) return text
  const names = marks.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  // 앞뒤가 이름에 쓰는 글자(영숫자, 밑줄)가 아닐 때만. 대소문자는 가리지 않는다
  const pattern = new RegExp(`(?<![\\w$])(${names})(?![\\w$])`, 'gi')
  return text.split(pattern).map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className={cn(SQL_MARK, 'px-0.5 font-medium text-result-ink')}>
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

function HeadCell({ children, column }: { children: string; column: number }) {
  return (
    <div
      style={{ gridColumn: column, gridRow: 1 }}
      className={cn(
        // 표 안에서 스크롤해도 열 이름은 위에 남는다
        'sticky top-0 z-10 border-b border-line bg-white px-4 py-2 font-sans text-xs font-medium text-result-label',
        column > 1 && 'border-l',
      )}
    >
      {children}
    </div>
  )
}

function LineCell({
  line,
  side,
  row,
  column,
  marks,
}: {
  line: DiffRow['left']
  side: 'left' | 'right'
  row: number
  column: number
  /** 칠할 테이블 이름 */
  marks?: string[]
}) {
  const style = { gridColumn: column, gridRow: row + 2 }
  const edge = column > 1 && 'border-l border-line'
  if (!line) return <div aria-hidden style={style} className={cn('bg-result-subtle', edge)} />
  const changed = line.kind !== 'same'
  return (
    <div
      style={style}
      className={cn(
        'grid min-h-6 grid-cols-[2.25rem_1.5rem_minmax(0,1fr)] pr-3 leading-6',
        edge,
        changed && (side === 'left' ? 'bg-diff-del-bg' : 'bg-diff-add-bg'),
      )}
    >
      <span aria-hidden className="text-right text-xs leading-6 text-result-label select-none">
        {line.no}
      </span>
      <span
        aria-hidden
        className={cn(
          'text-center font-medium select-none',
          side === 'left' ? 'text-result-bad-text' : 'text-state-good-text',
        )}
      >
        {changed && (side === 'left' ? '−' : '+')}
      </span>
      <code className="font-mono break-words whitespace-pre-wrap text-result-body">
        {changed && <span className="sr-only">{side === 'left' ? '삭제: ' : '추가: '}</span>}
        <SqlText text={line.text} marks={marks} />
      </code>
    </div>
  )
}

/** 현재 SQL | 재작성 SQL. 변경 이유는 표 위에 따로 적는다 */
export function SqlCompare({
  data,
  marks,
}: {
  data: NonNullable<ReturnType<typeof compareSql>>
  /** 현재 SQL에서 칠할 테이블 이름 (병목 노드가 읽는 테이블) */
  marks?: string[]
}) {
  const { rows } = data
  // 높이를 고정한다. SQL이 길어도 구역 크기는 그대로이고, 넘치는 줄은 표 안에서 스크롤해 본다
  return (
    <div
      tabIndex={0}
      role="group"
      aria-label="SQL 비교"
      className={cn(
        CARD_PANEL,
        'h-[300px] overflow-auto focus-visible:outline-2 focus-visible:outline-brand',
      )}
    >
      <div className="grid min-w-[760px] grid-cols-2 font-mono text-xs">
        <HeadCell column={1}>현재 SQL</HeadCell>
        <HeadCell column={2}>{`재작성 SQL, ${data.label}`}</HeadCell>
        {rows.map((row, index) => (
          <LineCell
            key={`l${index}`}
            line={row.left}
            side="left"
            row={index}
            column={1}
            marks={marks}
          />
        ))}
        {rows.map((row, index) => (
          <LineCell key={`r${index}`} line={row.right} side="right" row={index} column={2} />
        ))}
      </div>
    </div>
  )
}

/** 현재 SQL. 병목은 실행계획 노드 기준이라 줄에 칠하지 않고 병목 표에 따로 적는다 */
export function SqlPlain({ rows, marks }: { rows: DiffRow[]; marks?: string[] }) {
  return (
    <div className={cn(CARD_PANEL, 'overflow-x-auto')}>
      <div className="grid min-w-[640px] grid-cols-1 py-1.5 font-mono text-xs">
        {rows.map((row, index) => (
          <LineCell
            key={index}
            line={row.left}
            side="left"
            row={index - 1}
            column={1}
            marks={marks}
          />
        ))}
      </div>
    </div>
  )
}
