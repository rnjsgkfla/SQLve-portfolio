import { parse, type SelectFromStatement, type ExprRef, type FromTable } from 'pgsql-ast-parser'

import type { components } from '@/api/schema'
import type { PlanSqlLink } from '@/api/types'
import { tokenizeSql } from '@/lib/sqlDisplay'

type ApiNode = components['schemas']['PlanNode']
type Ast = Record<string, unknown>
function object(value: unknown): value is Ast {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
/** 스코프가 바뀌는 중첩 SELECT는 별도로 방문한다. */
function visit(value: unknown, fn: (node: Ast) => void, nested = true) {
  if (Array.isArray(value)) return value.forEach((item) => visit(item, fn, nested))
  if (!object(value)) return
  if (!nested && value.type === 'select') return
  fn(value)
  Object.entries(value).forEach(([key, child]) => {
    if (key !== '_location') visit(child, fn, nested)
  })
}
/** 하위 노드 위치를 모아 쓸 때의 설명 */
const CHILD_LINK_DESCRIPTION = '선택한 노드의 하위 실행계획에 연결된 SQL 위치예요.'

/** SQL 글자 위치 [start, end)를 줄 범위로 바꾸는 함수. 줄은 1부터 센다 */
function lineLinker(sql: string) {
  const lines = sql.split('\n')
  // 각 줄이 시작하는 글자 위치. 위치마다 앞부분을 다시 나누지 않고 이진 탐색으로 줄을 찾는다
  const lineStarts = [0]
  for (const line of lines) lineStarts.push(lineStarts[lineStarts.length - 1] + line.length + 1)
  const lineAt = (offset: number) => {
    let low = 0
    let high = lines.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (lineStarts[mid] <= offset) low = mid
      else high = mid - 1
    }
    return low + 1
  }
  return (start: number, end: number, label: string, description: string): PlanSqlLink => {
    const startLine = lineAt(start)
    const endLine = lineAt(Math.max(start, end - 1))
    return {
      label,
      startLine,
      endLine,
      snippet: lines.slice(startLine - 1, endLine).join('\n'),
      description,
    }
  }
}

/** 자식 노드 위치를 이 노드 위치로 쓴다 (Gather, Hash 등 자체 위치가 없는 노드) */
function fromChildren(childLinks: PlanSqlLink[]): PlanSqlLink[] {
  return childLinks.map((link) => ({ ...link, description: CHILD_LINK_DESCRIPTION }))
}

/** 같은 줄 범위는 하나만 남기고 위에서부터 정렬한다 */
function uniqueByLines(links: PlanSqlLink[]): PlanSqlLink[] {
  return [
    ...new Map(links.map((link) => [`${link.startLine}-${link.endLine}`, link])).values(),
  ].sort((a, b) => a.startLine - b.startLine)
}

interface Scope {
  tables: FromTable[]
  refs: ExprRef[]
  conditionRefs: ExprRef[]
}

/**
 * pgsql-ast-parser가 지원하지 않는 INTERVAL '90' DAY의 후행 단위만 위치 분석용 사본에서 비운다.
 * 원문, 실행 SQL, 표시 SQL은 바꾸지 않고 문자 수와 줄바꿈을 보존한다.
 * 문자열/주석/따옴표 식별자 내부는 먼저 건너뛰어 SQL 내용으로 해석하지 않는다.
 */
export function sqlForLocations(sql: string): string {
  const token =
    /--[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|\$(?<tag>[A-Za-z_][\w]*)?\$[\s\S]*?\$\k<tag>\$|\binterval\s+'(?:[^']|'')*'\s+(?<unit>(?:year|month|day|hour|minute|second)(?:\s*\(\s*\d+\s*\))?(?:\s+to\s+(?:month|day|hour|minute|second)(?:\s*\(\s*\d+\s*\))?)?)\b|'(?:[^']|'')*'/gi
  return sql.replace(token, (match: string, ...args: unknown[]) => {
    const groups = args[args.length - 1] as { unit?: string }
    if (!groups?.unit) return match
    const start = match.length - groups.unit.length
    return match.slice(0, start) + groups.unit.replace(/[^\r\n]/g, ' ')
  })
}

/**
 * 위치 정보가 있는 SQL AST로 테이블/별칭과 열 참조를 연결한다.
 * 반복된 테이블은 별칭이나 실행계획 조건의 열로 스코프를 구분할 수 있을 때만 연결한다.
 * PostgreSQL 전체 문법을 지원하는 파서는 아니므로 파싱 실패/모호함은 빈 연결로 남긴다.
 */
export function planSqlLinks(root: ApiNode, sql: string): Map<number, PlanSqlLink[]> {
  const result = new Map<number, PlanSqlLink[]>()
  const scopes: Scope[] = []
  try {
    visit(parse(sqlForLocations(sql), { locationTracking: true }), (node) => {
      if (node.type !== 'select') return
      const select = node as unknown as SelectFromStatement
      const refs: ExprRef[] = []
      Object.entries(node).forEach(([key, value]) => {
        if (key !== '_location')
          visit(
            value,
            (child) => {
              if (child.type === 'ref') refs.push(child as unknown as ExprRef)
            },
            false,
          )
      })
      const conditionRefs: ExprRef[] = []
      visit(
        select.where,
        (child) => {
          if (child.type === 'ref') conditionRefs.push(child as unknown as ExprRef)
        },
        false,
      )
      scopes.push({
        tables: (select.from ?? []).filter((from): from is FromTable => from.type === 'table'),
        refs,
        conditionRefs,
      })
    })
  } catch {
    return result
  }
  const toLink = lineLinker(sql)
  function linkFor(
    location: { start: number; end: number } | undefined,
    label: string,
  ): PlanSqlLink | null {
    if (!location) return null
    return toLink(
      location.start,
      location.end,
      label,
      '원본 SQL의 테이블과 열 참조를 기준으로 연결한 위치예요.',
    )
  }
  function walk(node: ApiNode): PlanSqlLink[] {
    const childLinks = (node.children ?? []).flatMap(walk)
    const conditions = [
      node.filter,
      node.indexCond,
      node.hashCond,
      node.mergeCond,
      node.joinFilter,
      ...(node.sortKey ?? []),
      ...(node.groupKey ?? []),
    ]
      .filter(Boolean)
      .join(' ')
    // 문자열과 주석을 제외해 그 안의 열 이름을 근거로 삼지 않는다.
    const identifiers = new Set(
      tokenizeSql(conditions)
        .filter((token) => token.kind !== 'string' && token.kind !== 'comment')
        .flatMap((token) => token.text.match(/[\p{L}_][\p{L}\p{N}_$]*/gu) ?? []),
    )
    const relation = node.relationName ?? node.cteName
    let links: PlanSqlLink[] = []
    if (relation) {
      let matches = scopes.flatMap((scope) =>
        scope.tables
          .filter(
            (table) =>
              table.name.name === relation &&
              (!node.schema || !table.name.schema || table.name.schema === node.schema),
          )
          .map((table) => ({ scope, table })),
      )
      const aliasMatches = matches.filter(
        ({ table }) => (table.name.alias ?? table.name.name) === (node.alias ?? relation),
      )
      if (aliasMatches.length) matches = aliasMatches
      if (matches.length > 1) {
        const ranked = matches
          .map((match) => ({
            ...match,
            score: new Set(
              match.scope.conditionRefs
                .filter((ref) => identifiers.has(ref.name))
                .map((ref) => ref.name),
            ).size,
          }))
          .sort((a, b) => b.score - a.score)
        matches = ranked[0].score > (ranked[1]?.score ?? 0) ? [ranked[0]] : []
      }
      if (matches.length === 1) {
        const { table, scope } = matches[0]
        const name = table.name.alias ?? table.name.name
        const matchingRefs = scope.refs.filter((ref) =>
          ref.table
            ? ref.table.name === name
            : scope.tables.length === 1 || identifiers.has(ref.name),
        )
        links = [
          linkFor(table.name._location, 'FROM'),
          ...matchingRefs.map((ref) => linkFor(ref._location, '조건')),
        ].filter((link): link is PlanSqlLink => link !== null)
      }
    } else {
      // Gather/Hash/Join 등 자체 테이블이 없는 노드는 자식 범위를 집계한다.
      links = fromChildren(childLinks)
    }
    const unique = uniqueByLines(links)
    if (node.id !== undefined) result.set(node.id, unique)
    return unique
  }
  walk(root)
  return result
}

/**
 * 백엔드 위치(`sqlSpans`)에 붙일 라벨. 위치만 오고 무엇인지는 오지 않아 노드 종류로 정한다.
 * 와이어프레임 v7의 SQL 위치 버튼(`6행 FROM`, `15–18행 조인`)과 같은 말을 쓴다
 */
function spanLabel(node: ApiNode) {
  const type = node.nodeType ?? ''
  if (type === 'CTE Scan') return 'WITH'
  if (node.relationName) return 'FROM'
  if (type.endsWith('Join') || type === 'Nested Loop') return '조인'
  if (type.endsWith('Sort')) return 'ORDER BY'
  if (type === 'Aggregate' || type === 'Group') return 'GROUP BY'
  return type || 'SQL'
}

/**
 * 백엔드가 준 노드별 SQL 글자 위치(`sqlSpans`, [start, end), 0부터)를 줄 범위로 바꾼다.
 * 위치가 없는 노드(Hash, Gather 등)는 하위 노드의 위치를 모은다.
 * 백엔드가 위치를 붙이지 않은 계획(`sqlSpans` null, 후보 계획 등)이면 null을 돌려준다
 */
export function spanSqlLinks(root: ApiNode, sql: string): Map<number, PlanSqlLink[]> | null {
  if (root.sqlSpans == null) return null
  const result = new Map<number, PlanSqlLink[]>()
  const toLink = lineLinker(sql)
  function walk(node: ApiNode): PlanSqlLink[] {
    const childLinks = (node.children ?? []).flatMap(walk)
    const label = spanLabel(node)
    const own = (node.sqlSpans ?? [])
      .filter(
        (span) =>
          span.start != null &&
          span.end != null &&
          span.start >= 0 &&
          span.end > span.start &&
          span.end <= sql.length,
      )
      .map((span) =>
        toLink(span.start!, span.end!, label, '실행계획 노드와 SQL을 맞춰 찾은 위치예요.'),
      )
    const unique = uniqueByLines(own.length ? own : fromChildren(childLinks))
    if (node.id !== undefined) result.set(node.id, unique)
    return unique
  }
  walk(root)
  return result
}

/** 노드별 SQL 위치. 백엔드 위치(`sqlSpans`)가 있으면 그것을, 없으면 SQL AST로 찾은 위치를 쓴다 */
export function nodeSqlLinks(root: ApiNode, sql: string): Map<number, PlanSqlLink[]> {
  return spanSqlLinks(root, sql) ?? planSqlLinks(root, sql)
}
