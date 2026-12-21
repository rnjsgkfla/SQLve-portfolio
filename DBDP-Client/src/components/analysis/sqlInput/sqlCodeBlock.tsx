import { Fragment, useMemo } from 'react'

import { cn } from '@/lib/utils'
import { tokenizeSql, type SqlTokenKind } from '@/lib/sqlDisplay'

/** SQL 에디터 테마(`sqlve`)와 같은 색. 보고서 화면의 HighlightedSql과도 같다 */
const TOKEN_CLASS: Record<SqlTokenKind, string | undefined> = {
  keyword: 'font-bold text-brand',
  string: 'text-ink-secondary',
  comment: 'text-ink-tertiary italic',
  plain: undefined,
}

interface Piece {
  text: string
  kind: SqlTokenKind
}

/** 조각들을 줄 단위로 나눈다 (줄 번호를 붙이려고) */
function toLines(pieces: Piece[]) {
  const lines: Piece[][] = [[]]
  for (const piece of pieces) {
    piece.text.split('\n').forEach((text, i) => {
      if (i > 0) lines.push([])
      if (text) lines.at(-1)!.push({ text, kind: piece.kind })
    })
  }
  return lines
}

interface SqlCodeBlockProps {
  sql: string
  className?: string
}

/**
 * 읽기 전용 SQL 코드 블록. 에디터처럼 줄 번호 칸과 키워드 강조를 둔다.
 * 받은 문장의 줄바꿈은 그대로 두고, 칸보다 긴 줄은 칸 안에서 접어 좌우 스크롤 없이 상하로만 본다(#241).
 * 줄마다 번호와 문장을 한 행에 두어, 접힌 줄이 있어도 번호가 제 줄 첫머리에 맞는다.
 */
export function SqlCodeBlock({ sql, className }: SqlCodeBlockProps) {
  const lines = useMemo(() => toLines(tokenizeSql(sql)), [sql])

  return (
    <div
      className={cn(
        'min-h-0 overflow-x-hidden overflow-y-auto rounded-md border border-line bg-white font-mono text-[13px] leading-[21px] [font-variant-ligatures:none]',
        className,
      )}
    >
      {/* 마지막 행(1fr)이 남는 높이를 채워, 문장이 짧아도 번호 칸 바탕이 바닥까지 이어진다 */}
      <pre
        className="grid min-h-full grid-cols-[auto_minmax(0,1fr)] py-0 text-ink"
        style={{ gridTemplateRows: `repeat(${lines.length}, min-content) 1fr` }}
      >
        <code className="contents">
          {lines.map((line, i) => (
            <Fragment key={i}>
              <span
                aria-hidden
                data-line-number
                className={cn(
                  'border-r border-line bg-input-panel pr-3 pl-4 text-right text-[#b3bac4] select-none',
                  i === 0 && 'pt-2.5',
                )}
              >
                {i + 1}
              </span>
              <span
                className={cn(
                  'min-w-0 px-4 [overflow-wrap:anywhere] break-words whitespace-pre-wrap',
                  i === 0 && 'pt-2.5',
                )}
              >
                {line.map((piece, j) =>
                  TOKEN_CLASS[piece.kind] ? (
                    <span key={j} className={TOKEN_CLASS[piece.kind]}>
                      {piece.text}
                    </span>
                  ) : (
                    piece.text
                  ),
                )}
                {/* 복사하거나 글자로 읽을 때 줄이 붙지 않게 한다 */}
                {i < lines.length - 1 ? '\n' : ''}
              </span>
            </Fragment>
          ))}
          <span
            aria-hidden
            data-line-number
            className="border-r border-line bg-input-panel pb-2.5"
          />
          <span />
        </code>
      </pre>
    </div>
  )
}
