import type { components } from '@/api/schema'
import type { SqlErrorDetail } from '@/api/types'

type ErrorResponse = components['schemas']['ErrorResponse']

/**
 * 에디터에 밑줄을 그을 위치. SQL 입력 화면의 문법 검사가 쓰는 `SqlErrorMark`
 * (`@/components/analysis/sqlInput/sqlCheck`)와 같은 모양이라 그대로 넘길 수 있다.
 */
export interface SqlErrorMark {
  /** 1부터 */
  line: number
  /** 1부터 */
  column: number
  /** 원문 기준 0부터 */
  position: number
  /** 밑줄 길이(글자 수) */
  length: number
  message: string
}

/** 화면에 보여 줄 접수 오류 */
export interface SqlErrorView {
  /** 토스트·푸터에 보여 줄 문장 */
  message: string
  /** 에디터에 밑줄을 그을 자리. 서버가 위치를 주지 않으면 null */
  mark: SqlErrorMark | null
  /** PostgreSQL HINT. 에디터 밑줄에 마우스를 올리면 함께 보인다 */
  hint: string | null
  /** 잠시 뒤 다시 하면 되는 오류(429)인지. 사용자가 SQL을 고칠 필요는 없다 */
  retryable: boolean
}

const FALLBACK_MESSAGE = '분석을 실행하지 못했습니다.'
const TOO_MANY_MESSAGE = '분석 요청이 많습니다. 잠시 후 다시 시도해 주세요.'

/** 낱말 한 덩어리에 밑줄을 긋는다. 낱말이 아니면 글자 하나만 */
function markLength(sql: string, position: number) {
  const rest = sql.slice(position)
  const word = /^[\w$À-￿]+/.exec(rest)
  return word ? word[0].length : 1
}

function toLineColumn(sql: string, position: number) {
  const before = sql.slice(0, position).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

/** 1부터 세는 line, column을 원문 기준 0부터인 위치로 바꾼다 */
function toPosition(sql: string, line: number, column: number) {
  const lines = sql.split('\n')
  if (line < 1 || line > lines.length) return null
  let position = 0
  for (let i = 0; i < line - 1; i++) position += lines[i].length + 1
  return position + Math.max(column - 1, 0)
}

/** `detail`은 스펙에 형식이 없어(unknown) 값을 하나씩 확인해서 쓴다 */
function toSqlErrorDetail(detail: unknown): SqlErrorDetail | null {
  if (typeof detail !== 'object' || detail === null) return null
  const { sqlState, position, line, column, hint } = detail as Record<string, unknown>
  return {
    sqlState: typeof sqlState === 'string' ? sqlState : '',
    position: typeof position === 'number' ? position : undefined,
    line: typeof line === 'number' ? line : undefined,
    column: typeof column === 'number' ? column : undefined,
    hint: typeof hint === 'string' ? hint : undefined,
  }
}

/**
 * 오류가 난 자리를 찾는다. `position`(원문 기준 0부터)을 먼저 쓰고, 없으면 line, column으로 센다.
 * 둘 다 없거나 원문 밖을 가리키면 null (밑줄 없이 문장만 보여 준다).
 *
 * 입력 끝에서 난 오류(`syntax error at end of input`)는 위치가 원문 길이와 같다. 그 자리에는
 * 밑줄 그을 글자가 없으므로 마지막 글자에 긋는다.
 */
function toMark(detail: SqlErrorDetail, sql: string, message: string): SqlErrorMark | null {
  const found =
    detail.position ??
    (detail.line !== undefined ? toPosition(sql, detail.line, detail.column ?? 1) : null)
  if (found === null || found === undefined || found < 0 || found > sql.length || sql === '') {
    return null
  }
  const position = Math.min(found, sql.length - 1)
  return {
    ...toLineColumn(sql, position),
    position,
    length: markLength(sql, position),
    message,
  }
}

/**
 * 분석 접수 실패 응답을 에디터 표시용 정보로 바꾼다. 부수 효과 없는 순수 함수다.
 *
 * - `SQL_EXECUTION_FAILED`: `detail`의 위치로 에디터에 밑줄을 긋고 HINT를 함께 보여 준다
 * - 그 밖의 `SQL_*`(안전 검사. 예: `SQL_NOT_SELECT`), `VALIDATION_FAILED`: 위치가 없어 문장만
 * - `TOO_MANY_ANALYSES`(429): 사용자가 SQL을 고칠 일이 아니라 `retryable`로 알린다
 * - 응답 본문이 없을 때(네트워크 오류, 500): 상태 코드를 덧붙인 기본 문장
 *
 * 사용 예 — 분석 접수 훅(`src/api/analysis.ts`, 다른 담당자)에서 이렇게 쓸 수 있다.
 *
 * ```ts
 * const created = await api.POST('/api/analyses', { body: { sql } })
 * if (!created.data) {
 *   throw new SqlRequestError(toSqlErrorView(created.error, sql, created.response.status))
 * }
 * ```
 *
 * 화면(`sqlInputPanel`)은 잡은 오류가 `SqlRequestError`면 `error.view.mark`를 에디터의
 * `errorMark`로, `error.view.hint`를 `errorHint`로 넘기면 된다.
 */
export function toSqlErrorView(
  error: ErrorResponse | undefined,
  sql: string,
  status?: number,
): SqlErrorView {
  if (!error?.code) {
    return {
      message: status ? `${FALLBACK_MESSAGE} (${status})` : FALLBACK_MESSAGE,
      mark: null,
      hint: null,
      retryable: false,
    }
  }
  if (error.code === 'TOO_MANY_ANALYSES') {
    return { message: TOO_MANY_MESSAGE, mark: null, hint: null, retryable: true }
  }

  const message = error.message || FALLBACK_MESSAGE
  const detail = toSqlErrorDetail(error.detail)
  if (!detail) return { message, mark: null, hint: null, retryable: false }

  return {
    message,
    mark: toMark(detail, sql, message),
    hint: detail.hint ?? null,
    retryable: false,
  }
}

/**
 * 분석 접수가 실패했을 때 던지는 오류. 화면이 `view`로 밑줄 위치와 hint까지 쓸 수 있게
 * `Error`에 담아 보낸다. `message`는 토스트에 그대로 쓰는 문장이다.
 */
export class SqlRequestError extends Error {
  readonly view: SqlErrorView

  constructor(view: SqlErrorView) {
    super(view.message)
    this.name = 'SqlRequestError'
    this.view = view
  }
}
