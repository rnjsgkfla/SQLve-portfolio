import { language as pgsql } from 'monaco-editor/languages/definitions/pgsql/pgsql'
import { formatDialect, postgresql } from 'sql-formatter'

/**
 * 화면에 보여 줄 때만 쓰는 SQL 정렬과 키워드 강조.
 *
 * 복사, 보고서 내보내기, 다시 분석에는 원문을 그대로 넘긴다. Rewrite 결과 검증의 `candidate_hash`가
 * 원문 기준이라 정렬한 문장을 다른 곳에 넘기면 안 된다.
 */

/** 정렬할 문장의 시작. 앞의 여는 괄호(`(SELECT …) UNION …`)는 건너뛴다 */
const DML_START = /^\(*\s*(with|select|insert|update|delete|merge|values|table)\b/i

/** 이 길이 이하의 한 줄 문장은 정렬하지 않는다. 개선 SQL 상자 한 줄에 들어가는 정도다 */
const SHORT_SQL_LENGTH = 80

/**
 * 한 줄로 온 SQL을 줄바꿈과 들여쓰기로 정렬한다.
 *
 * - `postgresql` 방언: 기본 방언은 `::`, `INTERVAL '90' DAY`, `$1`을 잘못 끊을 수 있다
 * - 방언은 `postgresql`만 가져온다(`formatDialect`). `format`은 지원하는 방언을 모두 번들에 넣어
 *   메인 청크가 gzip 약 55 kB 커진다
 * - `keywordCase: 'preserve'`: 에이전트가 준 대문자 키워드, 사용자가 쓴 소문자를 그대로 둔다
 * - 포매터는 공백만 바꾼다. 문자열, 따옴표 식별자, 가린 상수(`'?'`, `?`)는 손대지 않는다
 * - 포매터가 읽지 못하는 문장이면 원문을 그대로 돌려준다
 * - 조회와 변경 문장(DML)이 아니거나 한 줄에 다 들어가는 짧은 문장은 원문 그대로 둔다.
 *   포매터는 `SET enable_nestloop = off;`나 `select 1`도 키워드와 값을 두 줄로 나눠 오히려 읽기 어렵다
 * - 이미 줄을 나눠 쓴 문장도 그대로 둔다. 쓴 사람의 줄 나눔을 살려야 원본과 줄 단위로 견줄 수 있고,
 *   포매터는 `IN ('GA', 'NE', …)` 값까지 한 줄씩 펼쳐 60줄 쿼리를 110줄로 늘린다(#161)
 */
export function formatSqlForDisplay(sql: string): string {
  const trimmed = sql.trim()
  if (!DML_START.test(trimmed)) return sql
  if (trimmed.includes('\n') || trimmed.length <= SHORT_SQL_LENGTH) return sql
  try {
    return formatDialect(sql, { dialect: postgresql, keywordCase: 'preserve' })
  } catch {
    return sql
  }
}

export type SqlTokenKind = 'keyword' | 'string' | 'comment' | 'plain'

export interface SqlToken {
  text: string
  kind: SqlTokenKind
}

/**
 * SQL 에디터(Monaco `pgsql`, `src/lib/monaco.ts`의 `sqlve` 테마)와 같은 단어를 강조하려고
 * Monaco의 언어 정의 목록을 그대로 쓴다. 키워드, 연산자 단어(AND, JOIN), 내장 함수(sum, avg)가 모두 강조 대상이다.
 */
const EMPHASIZED_WORDS = new Set(
  [pgsql.keywords, pgsql.operators, pgsql.builtinFunctions, pgsql.builtinVariables]
    .flat()
    .map((word) => word.toLowerCase()),
)

/**
 * Monaco `pgsql` 토크나이저 규칙을 줄인 것. 순서가 중요하다(주석, 문자열이 단어보다 먼저).
 * - 주석: `-- …` 줄 끝까지, `/* … *\/`
 * - 문자열: `'…'` (`''`은 따옴표 하나), 달러 따옴표 `$$…$$`, `$tag$…$tag$`.
 *   달러 따옴표 안의 `SELECT`, `FROM`도 문자열이라 강조하지 않는다. 태그는 PostgreSQL 이름 규칙대로
 *   숫자로 시작하지 않아서 위치 매개변수 `$1`과 헷갈리지 않는다. 닫는 태그가 없으면 끝까지 문자열로 본다
 * - 따옴표 식별자: `"…"` 는 이름이라 강조하지 않는다
 * - 숫자, `$1`: 강조하지 않는다
 * - 단어: 목록에 있으면 강조
 * - 기호 연산자: Monaco 테마와 같이 강조
 */
const TOKEN = new RegExp(
  [
    String.raw`(?<comment>--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))`,
    String.raw`(?<string>'(?:[^']|'')*'?|\$(?<tag>[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$[\s\S]*?(?:\$\k<tag>\$|$))`,
    String.raw`(?<quoted>"(?:[^"]|"")*"?)`,
    String.raw`(?<number>\$\d+|\d+(?:\.\d*)?(?:[eE][-+]?\d+)?|\.\d+)`,
    String.raw`(?<word>[\w@#$]+)`,
    String.raw`(?<operator>[<>=!%&+\-*/|~^]+)`,
  ].join('|'),
  'g',
)

/** SQL을 강조 종류별 조각으로 나눈다. 조각을 이어 붙이면 원래 문장과 같다 */
export function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  const push = (text: string, kind: SqlTokenKind) => {
    const last = tokens.at(-1)
    if (last && last.kind === kind) last.text += text
    else tokens.push({ text, kind })
  }

  let cursor = 0
  for (const match of sql.matchAll(TOKEN)) {
    const index = match.index
    if (index > cursor) push(sql.slice(cursor, index), 'plain')
    const [text] = match
    const { comment, string, word, operator } = match.groups ?? {}
    if (comment) push(text, 'comment')
    else if (string) push(text, 'string')
    else if (operator || (word && EMPHASIZED_WORDS.has(word.toLowerCase()))) push(text, 'keyword')
    else push(text, 'plain')
    cursor = index + text.length
  }
  if (cursor < sql.length) push(sql.slice(cursor), 'plain')
  return tokens
}
