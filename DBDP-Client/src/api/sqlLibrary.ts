import type { components } from './schema'

/**
 * SQL 불러오기 (#169). 서비스 쿼리를 폴더별로 보여 주고, 고른 쿼리를 에디터에 넣는다 (DBDP-Server #210).
 * - `GET /api/services/{serviceId}/queries/tree`: 폴더와 쿼리 전부. 추천 값은 없다
 * - `GET /api/services/{serviceId}/queries/{id}`: 고른 쿼리 하나와 `$n` 자리의 추천 값(`parameters`)
 *
 * 트리의 문장은 값 자리가 `$1`, `$2`로 남아 있다. 상세의 문장은 실제 값이 든 문장이 있으면 그것이고
 * (`hasParameters`가 false), 없으면 `$n` 문장이다. `$n` 문장이면 같은 `index`의 `literal`을 넣어
 * 사용자에게 실제로 돌릴 문장을 보여 준다.
 *
 * 생성 타입은 모든 필드가 선택(optional)이라, 화면이 빈 값을 다루지 않도록 여기서 한 번만 메운다.
 */

/** 값 자리 한 개. `fillParameters`는 `index`와 `literal`만 본다 */
export type SqlParameter = Pick<
  components['schemas']['QueryParameterView'],
  'kind' | 'column' | 'type' | 'suggested'
> & {
  /** `$1`이면 1 */
  index: number
  /** 문장에 그대로 넣을 SQL 값 (예: `'DONE'`, `10`). 없으면 자리를 `$n`으로 둔다 */
  literal: string | null
}

/** 트리의 쿼리 한 개 */
export interface SqlLibraryFile {
  /** 쿼리 id(지문). 상세 조회에 쓴다 */
  id: string
  /** JPA식 이름 (예: `findByCustomerSk`) */
  name: string
  /** 값 자리가 `$1`, `$2`로 남은 문장 */
  sql: string
  /** 명령 (`select`, `update` …). `select`가 아니면 분석할 수 없다 */
  command: string
}

/** 폴더. 폴더가 없는 쿼리는 끝의 `미분류`에 온다 */
export interface SqlLibraryFolder {
  name: string
  files: SqlLibraryFile[]
}

/** 고른 쿼리의 상세. 에디터에 넣을 값만 추린다 */
export interface SqlLibraryDetail {
  id: string
  /** 입력란에 넣을 문장. 화면 가리기가 켜져 있으면 null이고 `sqlRef`로 분석한다 */
  sql: string | null
  /** 상수를 가린 문장. `sql`이 없을 때 화면에 보여 준다 */
  maskedSql: string
  /** `sql`이 `$n` 자리를 품었으면 true. `parameters`로 채운다 */
  hasParameters: boolean
  /** 500자에서 잘린 문장이면 true. 그대로는 분석이 실패할 수 있다 */
  truncated: boolean
  /** `sql` 대신 분석 요청에 보낼 참조 */
  sqlRef: string | null
  parameters: SqlParameter[]
}

/** 트리 응답을 화면 값으로 바꾼다. 이름이나 문장이 없는 쿼리는 고를 수 없어 뺀다 */
export function toSqlLibraryFolders(
  tree: components['schemas']['ServiceQueryTreeView'],
): SqlLibraryFolder[] {
  return (tree.folders ?? []).map((folder) => ({
    name: folder.name ?? '미분류',
    files: (folder.files ?? []).flatMap((file) =>
      file.id && file.name && file.sql
        ? [{ id: file.id, name: file.name, sql: file.sql, command: file.command ?? '' }]
        : [],
    ),
  }))
}

export function toSqlLibraryDetail(
  view: components['schemas']['ServiceQueryView'],
): SqlLibraryDetail {
  return {
    id: view.id ?? '',
    sql: view.sql ?? null,
    maskedSql: view.maskedSql ?? '',
    hasParameters: view.hasParameters ?? false,
    truncated: view.truncated ?? false,
    sqlRef: view.sqlRef ?? null,
    parameters: (view.parameters ?? []).flatMap((param) =>
      param.index === undefined
        ? []
        : [{ ...param, index: param.index, literal: param.literal ?? null }],
    ),
  }
}

/**
 * 추천 값을 못 찾아 `$n`으로 남는 자리가 있는지. 그대로 실행하면 분석이 실패해 사용자가 값을 넣어야 한다.
 * 서버는 값을 못 찾으면 `literal`을 null로 준다
 */
export function hasEmptyParameter(detail: SqlLibraryDetail) {
  if (detail.sql === null || !detail.hasParameters) return false
  return detail.parameters.length === 0 || detail.parameters.some((param) => param.literal === null)
}

/** 분석할 수 있는 쿼리인지. 분석은 조회문(SELECT)만 받는다 */
export function isAnalyzable(file: Pick<SqlLibraryFile, 'command'>) {
  return file.command.toLowerCase() === 'select'
}

/**
 * 상세를 에디터에 넣을 값으로 바꾼다. `$n` 문장이면 추천 값을 채운다.
 * 문장이 가려져 있으면 가린 문장을 보여 주고 참조(`sqlRef`)로 분석한다. 둘 다 없으면 null.
 */
export function toDraft(detail: SqlLibraryDetail): { sql: string; sqlRef: string | null } | null {
  if (detail.sql !== null) {
    return {
      sql: detail.hasParameters ? fillParameters(detail.sql, detail.parameters) : detail.sql,
      sqlRef: null,
    }
  }
  if (detail.sqlRef !== null) return { sql: detail.maskedSql, sqlRef: detail.sqlRef }
  return null
}

/**
 * 문장의 `$n` 자리에 같은 `index`의 `literal`을 넣는다.
 * 문자열(`'…'`), 따옴표 이름(`"…"`), 줄 주석(`-- …`), 블록 주석(`/*`로 열고 `*\/`로 닫음, 겹친 주석 포함) 안의 `$n`은
 * 값 자리가 아니라 건드리지 않는다. 블록 주석 안의 따옴표도 문자열 시작으로 읽지 않는다.
 * 달러 따옴표(`$$ … $$`) 안의 상수는 pg_stat_statements가 이미 `$n`으로 바꿔 주므로 따로 다루지 않는다.
 * `literal`이 없는 자리는 `$n` 그대로 둔다.
 */
export function fillParameters(sql: string, parameters: SqlParameter[]) {
  const literals = new Map(parameters.map((param) => [param.index, param.literal]))
  let out = ''
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]
    if (ch === "'" || ch === '"') {
      const end = sql.indexOf(ch, i + 1)
      const stop = end === -1 ? sql.length : end + 1
      out += sql.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '/' && sql[i + 1] === '*') {
      // PostgreSQL은 블록 주석을 겹쳐 쓸 수 있어, 여는 표시와 닫는 표시의 짝을 세어 바깥 주석 끝까지 건너뛴다
      let depth = 0
      let j = i
      while (j < sql.length) {
        if (sql.startsWith('/*', j)) {
          depth += 1
          j += 2
        } else if (sql.startsWith('*/', j)) {
          depth -= 1
          j += 2
          if (depth === 0) break
        } else {
          j += 1
        }
      }
      out += sql.slice(i, j)
      i = j
      continue
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i)
      const stop = end === -1 ? sql.length : end
      out += sql.slice(i, stop)
      i = stop
      continue
    }
    // `$1`: 앞이 이름 글자(`a$1`)가 아니고 뒤가 숫자로 끝나야 값 자리다
    const placeholder =
      ch === '$' && !/[\w$]/.test(sql[i - 1] ?? '') && /^\$(\d+)/.exec(sql.slice(i))
    if (placeholder) {
      const literal = literals.get(Number(placeholder[1]))
      out += literal ?? placeholder[0]
      i += placeholder[0].length
      continue
    }
    out += ch
    i += 1
  }
  return out
}
