import type { ErdMap } from '@/api/types'
import type { SchemaSnapshot } from '@/hooks/useSchema'

/** 이보다 작은 테이블은 글자도 안 들어가서 `기타`로 묶는다 (전체 크기 대비). 상태가 있는 테이블은 묶지 않는다 */
const MIN_SHARE = 0.012
/**
 * 개별 표시하는 작은 테이블의 배치 가중치 하한. 실제 용량이 작아도 이름을 읽을 공간을 둔다.
 * 실제 크기는 칸의 설명(툴팁)에 그대로 적는다.
 */
const VISIBLE_MIN_SHARE = 0.03
const MAX_VISIBLE_TABLES = 10
export interface Cell {
  name: string
  /** 실제 디스크 크기 */
  bytes: number
  /** 지도에서 차지할 면적. 보통 `bytes`와 같고, 작은 테이블은 표시 하한까지 키운다 */
  area: number
  rows: number | null
  /** 전체 슬로우 시간 중 이 테이블 몫 (0~1). 집계가 없으면 null */
  slowShare: number | null
  /** 이 테이블을 읽은 슬로우 쿼리 수. 집계가 없으면 null */
  slowQueries: number | null
  /** 기타로 묶은 테이블 수 */
  grouped: number
}

/**
 * 스키마 테이블을 지도 칸으로. 작은 테이블은 `기타`로 묶되, 지금 락이 걸렸거나 슬로우 쿼리에 걸린
 * 테이블은 크기와 상관없이 따로 칸을 주고 최소 면적을 보장한다(#99). 그래야 잠긴 작은 테이블이
 * 회색 `기타` 칸에 묻히지 않고 빨간 `지금 락` 칸으로 보인다.
 */
export function toCells(
  schema: SchemaSnapshot | null | undefined,
  erdMap: ErdMap | null | undefined,
  totalBytes: number,
  lockedTables: ReadonlySet<string> = new Set(),
): Cell[] {
  const nodes = new Map(erdMap?.nodes.map((node) => [node.id, node]))
  const cells: Cell[] = []
  const rest: Cell = {
    name: '기타',
    bytes: 0,
    area: 0,
    rows: null,
    slowShare: null,
    slowQueries: null,
    grouped: 0,
  }
  for (const table of schema?.tables ?? []) {
    const bytes = table.totalBytes ?? 0
    if (!table.name) continue
    const node = nodes.get(table.name)
    const notable = lockedTables.has(table.name) || (node?.slowQueries ?? 0) > 0
    if (!notable && bytes < totalBytes * MIN_SHARE) {
      rest.bytes += bytes
      rest.area += bytes
      rest.grouped += 1
      continue
    }
    cells.push({
      name: table.name,
      bytes,
      area: Math.max(bytes, totalBytes * VISIBLE_MIN_SHARE),
      rows: table.rowEstimate ?? null,
      slowShare: nodes.get(table.name)?.slowTimeShare ?? null,
      slowQueries: nodes.get(table.name)?.slowQueries ?? null,
      grouped: 0,
    })
  }
  return rest.area > 0 ? [...cells, rest] : cells
}

/**
 * 지도에 남길 칸을 고른다. 지금 락이 걸린 테이블을 먼저 전부 넣고, 남은 자리를 병목 시간 비율 순으로
 * 채운다. 같은 비율이면 슬로우 건수와 크기 순이다.
 *
 * 락 테이블을 슬로우와 같은 줄에 세워 10개를 자르면, 슬로우가 거의 없는데 지금 잠긴 테이블이 지도에서
 * 사라진다(#99 회귀). 그 테이블은 「수집한 스키마에 없는 락 테이블」 줄에도 걸리지 않아서 — 그 줄은
 * 스키마에 아예 없는 이름만 모은다 — 락이 걸렸다는 사실이 화면 어디에도 남지 않는다. 그래서 락은
 * 자리다툼에서 빼고, 락 테이블이 10개를 넘으면 그만큼 칸을 늘린다.
 *
 * `erdMap` 집계가 없으면 모든 비율이 null이라 사실상 크기가 큰 테이블 순이 된다(병목 순이 아니다).
 */
export function topBottleneckCells(
  cells: Cell[],
  lockedTables: ReadonlySet<string> = new Set(),
  limit = MAX_VISIBLE_TABLES,
) {
  const byBottleneck = (a: Cell, b: Cell) =>
    (b.slowShare ?? -1) - (a.slowShare ?? -1) ||
    (b.slowQueries ?? -1) - (a.slowQueries ?? -1) ||
    b.bytes - a.bytes
  const tables = cells.filter((cell) => cell.grouped === 0)
  const locked = tables.filter((cell) => lockedTables.has(cell.name)).sort(byBottleneck)
  const rest = tables.filter((cell) => !lockedTables.has(cell.name)).sort(byBottleneck)
  return [...locked, ...rest].slice(0, Math.max(limit, locked.length))
}

/**
 * 칸 크기에 비례한 글자 크기(px). 덩치 큰 테이블일수록 이름이 커져서, 숫자를 읽기 전에 지도 모양만
 * 봐도 어느 테이블이 큰지 잡힌다.
 *
 * 기준점은 최소 면적까지만 키운 칸(`VISIBLE_MIN_SHARE`)이다. 슬로우나 락 때문에 지도에 올라온
 * 작은 테이블이 전부 이 크기라 지도에서 가장 흔한 칸이고, 여기서 기존 12px이 그대로 나오게 맞췄다.
 *
 * 면적이 아니라 **한 변 길이**(면적의 제곱근)에 비례시킨다. 면적에 비례시키면 가장 큰 칸이 기준칸의
 * 20배라 글자가 감당 못 할 만큼 커진다. 한 변 기준이면 4배 남짓이라 눈에 자연스럽다.
 */
const NAME_ANCHOR_SIDE = Math.sqrt(VISIBLE_MIN_SHARE)
const NAME_ANCHOR_PX = 12
/** 한 변이 기준칸보다 1.0 늘 때 이름이 몇 px 커지는지. 가장 큰 칸이 상한에 닿도록 잡았다 */
const NAME_PX_PER_SIDE = 24
const NAME_MIN_PX = 11
const NAME_MAX_PX = 24
/**
 * 용량·슬로우 비율은 이름보다 늘 작다. 칸에서 먼저 읽혀야 하는 건 테이블 이름이고, 숫자는 그다음이다.
 * 비율(0.72)과 상·하한을 함께 둬서 이름이 상한에 닿아도 숫자가 따라 커지지 않는다.
 */
const META_RATIO = 0.72
const META_MIN_PX = 10
const META_MAX_PX = 15

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

export function cellFontSizes(width: number, height: number) {
  const side = Math.sqrt(width * height)
  const name = clamp(
    NAME_ANCHOR_PX + NAME_PX_PER_SIDE * (side - NAME_ANCHOR_SIDE),
    NAME_MIN_PX,
    NAME_MAX_PX,
  )
  return {
    name: Math.round(name),
    meta: Math.round(clamp(name * META_RATIO, META_MIN_PX, META_MAX_PX)),
  }
}
