/**
 * SQL 입력 화면에서 쓰는 가벼운 SQL 검사.
 *
 * 백엔드에 문법 검사 API가 생기기 전까지 쓰는 클라이언트 검사입니다. PostgreSQL 파서가 아니라서
 * 자주 나오는 실수(따옴표·괄호 짝, 붙어 있는 문자열, 문장 여러 개, SELECT / WITH 외 문장)만 잡습니다.
 * 와이어프레임 기준에 맞춰 첫 오류에서 멈추고 그 위치만 알려 줍니다(자동 수정 없음).
 */

type TokenKind = 'word' | 'string' | 'quotedIdent' | 'number' | 'symbol'

interface Token {
  kind: TokenKind
  text: string
  /** 원문 기준 0부터 */
  start: number
  end: number
  /** 앞 토큰과의 사이(공백, 주석)에 줄바꿈이 있는지 */
  newlineBefore: boolean
}

/** 에디터에 밑줄을 그을 오류 위치 */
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

export type SqlCheckResult = { ok: true } | { ok: false; error: SqlErrorMark }

class SqlCheckError extends Error {
  readonly position: number
  readonly length: number

  constructor(message: string, position: number, length: number) {
    super(message)
    this.position = position
    this.length = length
  }
}

function tokenize(sql: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let newlineBefore = false

  while (i < sql.length) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (/\s/.test(ch)) {
      if (ch === '\n') newlineBefore = true
      i++
      continue
    }
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      const close = sql.indexOf('*/', i + 2)
      if (close === -1) throw new SqlCheckError('주석이 닫히지 않았습니다.', i, 2)
      if (sql.slice(i, close).includes('\n')) newlineBefore = true
      i = close + 2
      continue
    }

    const start = i
    let kind: TokenKind
    const dollarTag = ch === '$' ? /^\$(?:[A-Za-z_À-￿][\wÀ-￿]*)?\$/.exec(sql.slice(i)) : null
    if (dollarTag) {
      // $$ ... $$, $tag$ ... $tag$: 안의 내용은 이스케이프 없이 그대로 문자열
      const close = sql.indexOf(dollarTag[0], i + dollarTag[0].length)
      if (close === -1) {
        throw new SqlCheckError('달러 인용 문자열이 닫히지 않았습니다.', start, dollarTag[0].length)
      }
      i = close + dollarTag[0].length
      kind = 'string'
    } else if ((ch === 'E' || ch === 'e') && next === "'") {
      // E'...': 백슬래시 이스케이프(\', \\ 등)와 ''를 모두 쓴다
      i += 2
      for (;;) {
        if (i >= sql.length) throw new SqlCheckError('문자열 따옴표가 닫히지 않았습니다.', start, 2)
        if (sql[i] === '\\') {
          i += 2
          continue
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      kind = 'string'
    } else if (ch === "'" || ch === '"') {
      // '' 또는 ""는 따옴표 자체를 나타내는 이스케이프
      i++
      for (;;) {
        if (i >= sql.length) {
          throw new SqlCheckError(
            ch === "'" ? '문자열 따옴표가 닫히지 않았습니다.' : '큰따옴표가 닫히지 않았습니다.',
            start,
            1,
          )
        }
        if (sql[i] === ch) {
          if (sql[i + 1] === ch) {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      kind = ch === "'" ? 'string' : 'quotedIdent'
    } else if (/[A-Za-z_À-￿]/.test(ch)) {
      while (i < sql.length && /[\w$À-￿]/.test(sql[i])) i++
      kind = 'word'
    } else if (/\d/.test(ch) || (ch === '.' && /\d/.test(next ?? ''))) {
      while (i < sql.length && /[\d.eE]/.test(sql[i])) i++
      kind = 'number'
    } else {
      i++
      kind = 'symbol'
    }

    tokens.push({ kind, text: sql.slice(start, i), start, end: i, newlineBefore })
    newlineBefore = false
  }

  return tokens
}

function check(tokens: Token[]) {
  const first = tokens.find((t) => t.text !== '(')
  // 주석이나 괄호만 있는 입력
  if (!first) throw new SqlCheckError('분석할 문장이 없습니다.', tokens[0]?.start ?? 0, 1)
  const firstWord = first.text.toUpperCase()
  if (first.kind !== 'word' || (firstWord !== 'SELECT' && firstWord !== 'WITH')) {
    throw new SqlCheckError(
      'SELECT 또는 WITH로 시작하는 문장만 분석할 수 있습니다.',
      first.start,
      first.end - first.start,
    )
  }

  const openParens: Token[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const prev = tokens[i - 1]

    if (token.text === '(') openParens.push(token)
    if (token.text === ')') {
      if (!openParens.pop()) throw new SqlCheckError('여는 괄호 없이 닫혔습니다.', token.start, 1)
    }

    // PostgreSQL은 같은 줄에 붙은 두 문자열을 문법 오류로 처리한다(줄이 바뀌면 이어 붙임).
    if (token.kind === 'string' && prev?.kind === 'string' && !token.newlineBefore) {
      throw new SqlCheckError(
        '문자열 사이에 쉼표가 빠졌습니다.',
        prev.start,
        token.end - prev.start,
      )
    }

    if (token.text === ';' && i < tokens.length - 1) {
      const rest = tokens[i + 1]
      throw new SqlCheckError(
        '한 번에 한 문장만 분석할 수 있습니다.',
        rest.start,
        rest.end - rest.start,
      )
    }
  }

  const unclosed = openParens.at(-1)
  if (unclosed) throw new SqlCheckError('괄호가 닫히지 않았습니다.', unclosed.start, 1)
}

function toLineColumn(sql: string, position: number) {
  const before = sql.slice(0, position).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

/** 첫 오류에서 멈추고 그 위치를 돌려준다. */
export function checkSql(sql: string): SqlCheckResult {
  try {
    check(tokenize(sql))
    return { ok: true }
  } catch (error) {
    if (!(error instanceof SqlCheckError)) throw error
    return {
      ok: false,
      error: {
        ...toLineColumn(sql, error.position),
        position: error.position,
        length: Math.max(error.length, 1),
        message: error.message,
      },
    }
  }
}

/** 에디터 하단에 표시할 줄 수. 비어 있으면 0 */
export function countLines(sql: string) {
  return sql.trim() === '' ? 0 : sql.replace(/\s+$/, '').split('\n').length
}

const FROM_CLAUSE_END = new Set([
  'WHERE',
  'GROUP',
  'HAVING',
  'ORDER',
  'LIMIT',
  'OFFSET',
  'FETCH',
  'WINDOW',
  'UNION',
  'INTERSECT',
  'EXCEPT',
  'FOR',
  'RETURNING',
])

/**
 * FROM, JOIN 뒤에 나온 테이블 참조 수(같은 테이블을 두 번 쓰면 두 번 센다).
 * 서브쿼리 자체는 세지 않고 그 안의 FROM을 센다. 문법 오류가 있으면 null.
 */
export function countTables(sql: string): number | null {
  let tokens: Token[]
  try {
    tokens = tokenize(sql)
  } catch {
    return null
  }

  let count = 0
  let depth = 0
  // 괄호 깊이마다 FROM 절 안인지, SELECT가 나왔는지 기록
  const inFrom: boolean[] = []
  const hasSelect: boolean[] = []
  let expectTable = false
  let prevUpper = ''

  for (const token of tokens) {
    const upper = token.kind === 'word' ? token.text.toUpperCase() : token.text
    const before = prevUpper
    prevUpper = upper

    if (token.text === '(') {
      expectTable = false
      depth++
      inFrom[depth] = false
      hasSelect[depth] = false
      continue
    }
    if (token.text === ')') {
      inFrom[depth] = false
      hasSelect[depth] = false
      depth = Math.max(depth - 1, 0)
      continue
    }

    if (upper === 'SELECT') hasSelect[depth] = true
    // EXTRACT(YEAR FROM d), SUBSTRING(x FROM 1)처럼 SELECT 없는 괄호 안의 FROM과
    // a IS DISTINCT FROM b의 FROM은 FROM 절이 아니다
    if (upper === 'FROM' && hasSelect[depth] && before !== 'DISTINCT') {
      inFrom[depth] = true
      expectTable = true
      continue
    }
    if (!inFrom[depth]) continue

    if (FROM_CLAUSE_END.has(upper)) {
      inFrom[depth] = false
      expectTable = false
    } else if (upper === 'JOIN' || token.text === ',') {
      expectTable = true
    } else if (upper === 'ON' || upper === 'USING') {
      expectTable = false
    } else if (expectTable && upper !== 'LATERAL' && upper !== 'ONLY') {
      if (token.kind === 'word' || token.kind === 'quotedIdent') count++
      expectTable = false
    }
  }

  return count
}
