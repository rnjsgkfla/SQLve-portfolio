import { useMemo } from 'react'

import { formatSqlForDisplay, tokenizeSql, type SqlTokenKind } from '@/lib/sqlDisplay'

/**
 * SQL 에디터 테마(`src/lib/monaco.ts`의 `sqlve`)를 따른 색.
 * 문자열만 한 단계 진하게 둔다. 에디터의 `#6b7685`는 흰 배경에선 4.6:1이지만,
 * 이 컴포넌트가 놓이는 회색 상자(`bg-surface-selected`) 위에서는 4.1:1로 본문 대비 기준에 못 미친다
 */
const TOKEN_CLASS: Record<SqlTokenKind, string | undefined> = {
  keyword: 'font-bold text-brand',
  string: 'text-ink-secondary',
  comment: 'text-ink-tertiary italic',
  plain: undefined,
}

/**
 * 읽기 전용 SQL을 정렬하고 키워드를 강조해 보여 준다.
 *
 * 보여 주기만 바꾼다. 복사, 내보내기, 다시 분석에 쓰는 값은 넘겨받은 원문(`sql`) 그대로다.
 */
export function HighlightedSql({ sql }: { sql: string }) {
  const tokens = useMemo(() => tokenizeSql(formatSqlForDisplay(sql)), [sql])

  return (
    <code>
      {tokens.map((token, index) =>
        TOKEN_CLASS[token.kind] ? (
          <span key={index} className={TOKEN_CLASS[token.kind]}>
            {token.text}
          </span>
        ) : (
          token.text
        ),
      )}
    </code>
  )
}
