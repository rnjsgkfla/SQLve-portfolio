import type { ErdJoin } from '@/api/types'
import type { TableDetail } from '@/hooks/useTableDetail'

import type { Point } from './erdRoute'

import { TABLE_NODE_HEIGHT } from './erdSize'

/**
 * 테이블 상자 아래 컬럼 목록의 크기.
 *
 * 화면(`ColumnList`)과 배치(`erdLayout`), 선 끝점(`erdBottleneckMap`)이 같은 값을 써야 해서
 * 여기 한 곳에 둔다. 한쪽만 바뀌면 선이 컬럼을 빗나가거나 상자끼리 겹친다.
 */
/**
 * 컬럼 한 줄 높이. 줄 사이 구분선도 이 높이 안에 든다.
 * 글자(9px) 위아래에 여백이 조금 있게 18px로 둔다(#207, 예전 14px은 줄이 붙어 답답해 보였다).
 * 글자는 줄 가운데에 둬서(`items-center`) 높이만 바꾸면 위아래 여백이 같이 생긴다
 */
export const COLUMN_ROW_HEIGHT = 18
/** 컬럼 상자 위아래 안쪽 여백. 표처럼 줄이 맞붙어 여백을 두지 않는다 */
const COLUMN_BOX_PADDING = 0
/**
 * 컬럼 상자 아래 테두리. 위 테두리는 두지 않는다 — 테이블 상자의 아래 테두리와 맞붙어
 * 한 상자처럼 보이게 한다 (`border-t-0`)
 */
const COLUMN_BOX_BORDER = 1

/** 컬럼 상자 높이. 보여 줄 컬럼이 없으면 0 */
export function columnBoxHeight(detail: TableDetail | undefined) {
  const rows = detail?.columns?.length ?? 0
  if (rows === 0) return 0
  return rows * COLUMN_ROW_HEIGHT + COLUMN_BOX_PADDING * 2 + COLUMN_BOX_BORDER
}

/**
 * 컬럼까지 펼쳤을 때 테이블 하나가 차지하는 높이.
 *
 * 컬럼을 펼친 배치(3차, 고른 테이블)는 이 높이로 자리를 잡는다. 1·2차의 접힌 배치는
 * 상자 높이(48px)만 쓴다.
 */
export function nodeFullHeight(detail: TableDetail | undefined) {
  return TABLE_NODE_HEIGHT + columnBoxHeight(detail)
}

/** 테이블 이름 → 펼쳤을 때 높이 */
export function nodeHeights(ids: string[], details: Map<string, TableDetail>) {
  const heights: Record<string, number> = {}
  for (const id of ids) heights[id] = nodeFullHeight(details.get(id))
  return heights
}

/**
 * 컬럼 한 줄의 가운데 높이 (테이블 상자 맨 위 기준). 관계선을 그 컬럼에 붙일 때 쓴다.
 * 그 이름의 컬럼이 없으면 null (선은 테이블 옆면에 그대로 붙는다).
 */
export function columnAnchorY(detail: TableDetail | undefined, column: string | null) {
  if (!detail?.columns || !column) return null
  const index = detail.columns.findIndex((item) => item.name === column)
  if (index < 0) return null
  // 테이블 상자 아래에 바로 붙어 있고(위 테두리 없음), 안쪽 여백 다음부터 한 줄씩 쌓인다
  return TABLE_NODE_HEIGHT + COLUMN_BOX_PADDING + index * COLUMN_ROW_HEIGHT + COLUMN_ROW_HEIGHT / 2
}

/** 컬럼 한 줄에 붙이는 표시 */
export interface ColumnMark {
  name: string
  type: string
  /** PK 컬럼 (`PK`) */
  primary: boolean
  /** 다른 테이블을 가리키는 FK 컬럼 (`FK`) */
  foreign: boolean
}

/** 상자에 그릴 컬럼 목록 (테이블 순서 그대로, 전부) */
export function columnMarks(detail: TableDetail | undefined): ColumnMark[] {
  if (!detail?.columns) return []
  const primary = new Set(detail.primaryKey ?? [])
  const foreign = new Set((detail.foreignKeys ?? []).flatMap((fk) => fk.columns ?? []))
  return detail.columns.map((column) => ({
    name: column.name ?? '',
    type: column.type ?? '',
    primary: primary.has(column.name ?? ''),
    foreign: foreign.has(column.name ?? ''),
  }))
}

/** `catalog_returns(cr_call_center_sk)→call_center`에서 괄호 안 컬럼 이름 */
function fkColumnOf(text: string) {
  const match = /\(([^)]+)\)/.exec(text)
  return match ? match[1].split(',')[0].trim() : null
}

/** `(cc_call_center_sk = cr_call_center_sk)`에서 양쪽 컬럼 이름 */
function conditionColumns(condition: string) {
  const match = /([A-Za-z_][\w$]*)\s*=\s*([A-Za-z_][\w$]*)/.exec(condition)
  return match ? [match[1], match[2]] : []
}

/**
 * 조인 선이 어느 컬럼에 닿아야 하는지 (테이블 이름 → 컬럼 이름).
 *
 * FK 조인은 `fkColumns`(`catalog_returns(cr_call_center_sk)→call_center`)에서 자식 컬럼을 읽고,
 * 부모 컬럼은 조인 조건(`(cc_call_center_sk = cr_call_center_sk)`)의 반대쪽에서 찾는다.
 * 조건이 없으면 부모의 PK 첫 컬럼으로 본다. FK가 없는 조인도 조건에 나온 두 컬럼을
 * 각 테이블의 컬럼 목록과 맞춰 쓴다. 못 찾은 쪽은 null (테이블 옆면에 붙인다).
 */
export function joinColumns(
  join: ErdJoin,
  details: Map<string, TableDetail>,
): { source: string | null; target: string | null } {
  const has = (table: string, column: string | null) =>
    column !== null && (details.get(table)?.columns ?? []).some((item) => item.name === column)

  const found: Record<string, string | null> = { [join.source]: null, [join.target]: null }

  // FK 설명에서 자식 쪽 컬럼
  for (const text of join.fkColumns) {
    const child = text.split('(')[0]
    const column = fkColumnOf(text)
    if ((child === join.source || child === join.target) && has(child, column)) {
      found[child] = column
    }
  }

  // 조인 조건에서 각 테이블에 있는 컬럼을 찾는다 (양쪽 모두, 이미 찾은 쪽은 그대로 둔다)
  for (const condition of join.conditions) {
    for (const column of conditionColumns(condition)) {
      for (const table of [join.source, join.target]) {
        if (found[table] === null && has(table, column) && found[other(table, join)] !== column) {
          found[table] = column
        }
      }
    }
  }

  // 부모 쪽이 비었으면 PK 첫 컬럼
  for (const table of [join.source, join.target]) {
    if (found[table] === null) {
      const pk = details.get(table)?.primaryKey?.[0] ?? null
      if (has(table, pk)) found[table] = pk
    }
  }

  return { source: found[join.source], target: found[join.target] }
}

function other(table: string, join: ErdJoin) {
  return table === join.source ? join.target : join.source
}

/**
 * 선 끝을 컬럼 줄 높이로 옮긴 경로.
 *
 * 경로는 배치할 때 테이블 상자(머리) 옆면을 기준으로 한 번 계산해 둔다. 컬럼을 펼친
 * 테이블에서는 그 끝을 해당 컬럼 줄로 내려, 관계가 테이블이 아니라 **컬럼에서 컬럼으로**
 * 이어지게 한다(흔한 ERD 표기). 끝을 옮길 때는 바로 앞 꺾인 점도 같이 옮겨 수평으로
 * 들어오는 모양을 지킨다. 위아래로 들어오는 선(바로 위아래 테이블)은 그대로 둔다.
 *
 * `startY`·`endY`는 맵 좌표의 목표 높이다. null이면 그쪽 끝은 건드리지 않는다.
 */
export function anchorRoute(route: Point[], startY: number | null, endY: number | null): Point[] {
  if (route.length < 2 || (startY === null && endY === null)) return route
  const points = route.map((point) => ({ ...point }))
  const last = points.length - 1
  const horizontal = (a: Point, b: Point) => Math.abs(a.y - b.y) < 0.01

  if (points.length === 2) {
    if (!horizontal(points[0], points[1])) return route
    const a = startY ?? points[0].y
    const b = endY ?? points[1].y
    if (Math.abs(a - b) < 0.01) {
      return [
        { ...points[0], y: a },
        { ...points[1], y: b },
      ]
    }
    // 두 컬럼 높이가 다르면 가운데서 한 번 꺾어 내려간다
    const mid = (points[0].x + points[1].x) / 2
    return [
      { x: points[0].x, y: a },
      { x: mid, y: a },
      { x: mid, y: b },
      { x: points[1].x, y: b },
    ]
  }
  if (startY !== null && horizontal(points[0], points[1])) {
    points[0].y = startY
    points[1].y = startY
  }
  if (endY !== null && horizontal(points[last], points[last - 1])) {
    points[last].y = endY
    points[last - 1].y = endY
  }
  return points
}

/** PostgreSQL 타입 이름 → ERD에 적는 짧은 키워드 */
const TYPE_KEYWORDS: Record<string, string> = {
  smallint: 'SMALLINT',
  int2: 'SMALLINT',
  integer: 'INT',
  int: 'INT',
  int4: 'INT',
  bigint: 'BIGINT',
  int8: 'BIGINT',
  serial: 'SERIAL',
  bigserial: 'BIGSERIAL',
  numeric: 'NUM',
  decimal: 'NUM',
  real: 'FLOAT',
  float4: 'FLOAT',
  'double precision': 'DOUBLE',
  float8: 'DOUBLE',
  money: 'MONEY',
  'character varying': 'VARCHAR',
  varchar: 'VARCHAR',
  character: 'CHAR',
  char: 'CHAR',
  bpchar: 'CHAR',
  text: 'TEXT',
  boolean: 'BOOL',
  bool: 'BOOL',
  date: 'DATE',
  'time without time zone': 'TIME',
  time: 'TIME',
  'time with time zone': 'TIMETZ',
  timetz: 'TIMETZ',
  'timestamp without time zone': 'TIMESTAMP',
  timestamp: 'TIMESTAMP',
  'timestamp with time zone': 'TIMESTAMPTZ',
  timestamptz: 'TIMESTAMPTZ',
  interval: 'INTERVAL',
  uuid: 'UUID',
  json: 'JSON',
  jsonb: 'JSONB',
  bytea: 'BYTEA',
}

/**
 * ERD 상자에 적는 컬럼 타입: `integer` → `INT`, `numeric(7,2)` → `NUM`,
 * `character varying(50)` → `VARCHAR`. 길이와 자릿수는 빼고 키워드만 남긴다
 * (자세한 타입은 오른쪽 패널의 테이블 구조에서 본다). 배열은 `INT[]`처럼 뒤에 `[]`를 붙인다.
 * 모르는 타입은 괄호 앞 이름을 대문자로 적는다.
 */
export function typeKeyword(type: string) {
  const trimmed = type.trim()
  const array = trimmed.endsWith('[]')
  const base = (array ? trimmed.slice(0, -2) : trimmed)
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  const keyword = TYPE_KEYWORDS[base] ?? base.toUpperCase()
  return array ? `${keyword}[]` : keyword
}
