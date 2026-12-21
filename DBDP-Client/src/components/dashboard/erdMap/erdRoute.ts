import type { ErdJoin, ErdMap } from '@/api/types'

import { joinId } from './erdFormat'
import {
  heightOf,
  TABLE_NODE_HEIGHT,
  TABLE_NODE_WIDTH,
  type ErdPositions,
  type NodeHeights,
} from './erdSize'

export type Point = { x: number; y: number }
/** 조인 선 경로 (joinId → 꺾이는 점들). 첫 점과 끝 점은 테이블 가장자리에 붙는다 */
export type ErdRoutes = Record<string, Point[]>

type LayoutInput = Pick<ErdMap, 'nodes' | 'edges'>
type Side = 'left' | 'right' | 'top' | 'bottom'

/** 맨 바깥 열 바깥쪽에 선이 돌아갈 자리 */
const OUTER_GAP = 120
/** 열 사이 통로에서 테이블 가장자리와 세로 선 사이 최소 거리. 끝 기호(까마귀발)가 들어갈 자리다 */
const LANE_MARGIN = 22
/** 같은 세로 줄에 두 선을 이어 놓을 때 사이 여백 */
const LANE_GAP = 10
/** 테이블을 피해 가로로 건널 때 테이블과 띄우는 거리 */
const CROSS_CLEARANCE = 8

/**
 * FK 조인에서 부모(1) 쪽과 자식(N) 쪽. 자식은 FK 컬럼을 가진 테이블이다.
 * `fkColumns`는 `catalog_sales(cs_catalog_page_sk)→catalog_page` 꼴이라 괄호 앞이 자식이다.
 * FK가 없으면 null.
 */
export function fkDirection(join: ErdJoin): { parent: string; child: string } | null {
  if (!join.fk || join.fkColumns.length === 0) return null
  const child = join.fkColumns[0].split('(')[0]
  if (child === join.source) return { parent: join.target, child: join.source }
  if (child === join.target) return { parent: join.source, child: join.target }
  return null
}

/**
 * 열(격자) 배치 위에서 조인 선을 직각으로 꺾어 그린다 (MySQL Workbench ERD처럼).
 *
 * - 선은 테이블 옆면에서 가로로 나와, 열 사이 통로의 세로 줄을 타고, 가로로 상대 테이블에 들어간다.
 *   테이블을 가로지르는 선이 없다.
 * - 한 차원 테이블에서 여러 팩트로 가는 선은 세로 줄 하나를 함께 쓰고(줄기), 팩트 쪽에서 갈라진다.
 *   그래서 통로의 세로 줄 수가 차원 테이블 수 정도로 줄어든다.
 * - 팩트 쪽 연결점은 옆면에 고르게 나눠, 선 끝이 한 점에 몰리지 않는다. 순서는 상대 테이블의 높이 순이라 가지끼리 엇갈리지 않는다.
 * - 세로 줄은 위아래로 겹치지 않으면 같은 x를 다시 쓴다.
 * - 같은 열에서 바로 위아래로 붙은 테이블은 짧은 세로선으로, 떨어진 테이블은 통로로 돌아서 잇는다.
 * - 열을 하나 이상 건너는 선은 사이 열의 테이블 틈으로 가로질러 간다.
 */
export function routeColumns(
  map: LayoutInput,
  positions: ErdPositions,
  heights?: NodeHeights,
): { positions: ErdPositions; routes: ErdRoutes } {
  // 통로마다 세로 줄이 몇 개 필요한지 먼저 보고(세로 줄 수는 좌우 순서와 상관없어 순서 고르기는 건너뛴다),
  // 좁은 통로는 넓혀서 한 번만 제대로 그린다
  const first = planRoutes(map, positions, false, heights)
  const widened = widenGaps(positions, first.columnXs, first.laneCounts)
  return { positions: widened, routes: planRoutes(map, widened, true, heights).routes }
}

/** 세로 줄 사이 간격. 통로에 줄이 많으면 이 간격이 나오도록 통로를 넓힌다 */
const LANE_PITCH = 12

/** 세로 줄 수에 맞춰 열 사이 통로를 넓힌다. 넓힐 곳이 없으면 받은 객체를 그대로 돌려준다 */
function widenGaps(positions: ErdPositions, columnXs: number[], laneCounts: Map<number, number>) {
  const shift = new Map<number, number>()
  let total = 0
  columnXs.forEach((x, index) => {
    if (index > 0) {
      const width = x - (columnXs[index - 1] + TABLE_NODE_WIDTH)
      const need = 2 * LANE_MARGIN + ((laneCounts.get(index) ?? 0) - 1) * LANE_PITCH
      total += Math.max(0, need - width)
    }
    shift.set(x, total)
  })
  if (total === 0) return positions
  // 가운데가 제자리에 있도록 전체를 반만큼 되돌린다
  const out: ErdPositions = {}
  for (const [id, point] of Object.entries(positions)) {
    out[id] = { x: point.x + (shift.get(Math.round(point.x)) ?? 0) - total / 2, y: point.y }
  }
  return out
}

function planRoutes(
  map: LayoutInput,
  positions: ErdPositions,
  optimize: boolean,
  heights?: NodeHeights,
) {
  const ids = map.nodes.map((node) => node.id).filter((id) => positions[id])
  const columnXs = [...new Set(ids.map((id) => Math.round(positions[id].x)))].sort((a, b) => a - b)
  const columnOf = new Map(ids.map((id) => [id, columnXs.indexOf(Math.round(positions[id].x))]))
  const columns = columnXs.map((_, index) =>
    ids.filter((id) => columnOf.get(id) === index).sort((a, b) => positions[a].y - positions[b].y),
  )
  const rankOf = new Map<string, number>()
  columns.forEach((column) => column.forEach((id, rank) => rankOf.set(id, rank)))

  const top = (id: string) => positions[id].y
  /*
    선이 닿는 자리는 **테이블 상자(머리)** 옆면이다. 컬럼까지 펼친 전체 높이로 잡으면
    컬럼이 안 보이는 배율에서 선이 허공에 붙는다. 컬럼에 붙이는 일은 다 그린 뒤
    화면에서 끝점만 그 컬럼 줄로 내려서 한다 (`erdBottleneckMap`).
  */
  const centerY = (id: string) => positions[id].y + TABLE_NODE_HEIGHT / 2
  /** 컬럼까지 펼친 전체 높이. 선이 피해 가야 할 자리를 잴 때 쓴다 */
  const bottom = (id: string) => positions[id].y + heightOf(heights, id)
  const centerX = (id: string) => positions[id].x + TABLE_NODE_WIDTH / 2
  const sideX = (id: string, side: Side) =>
    side === 'left' ? positions[id].x : positions[id].x + TABLE_NODE_WIDTH

  /** 통로 g: 열 g-1과 열 g 사이 (g=0은 맨 왼쪽 바깥, g=열 수는 맨 오른쪽 바깥) */
  const gapBounds = (g: number) => {
    const left = g > 0 ? columnXs[g - 1] + TABLE_NODE_WIDTH : columnXs[0] - OUTER_GAP
    const right =
      g < columnXs.length
        ? columnXs[g]
        : columnXs[columnXs.length - 1] + TABLE_NODE_WIDTH + OUTER_GAP
    return { left, right }
  }

  // 옆면 연결점: (테이블, 면)마다 연결점 키 목록. 같은 줄기를 쓰는 선은 키 하나를 함께 쓰고,
  // 정렬 기준은 그 줄기로 이어진 상대 테이블 높이들의 평균이다
  const portKeys = new Map<string, Map<string, { key: string; sum: number; count: number }>>()
  const addPort = (id: string, side: Side, key: string, otherY: number) => {
    const slot = `${id}|${side}`
    const ports = portKeys.get(slot) ?? new Map()
    const port = ports.get(key) ?? { key, sum: 0, count: 0 }
    port.sum += otherY
    port.count += 1
    ports.set(key, port)
    portKeys.set(slot, ports)
  }

  type Plan =
    | { kind: 'stack'; upper: string; lower: string }
    | { kind: 'loop'; a: string; b: string; side: Side; gap: number }
    | {
        kind: 'span'
        a: string
        b: string
        aSide: Side
        bSide: Side
        aKey: string
        bKey: string
        /** 줄기를 함께 쓰는 선이면 줄기 키 */
        trunk: string | null
        aGap: number
        bGap: number
      }
  const plans = new Map<string, Plan>()
  const requestCount = new Map<number, number>()
  const countRequest = (gap: number) => requestCount.set(gap, (requestCount.get(gap) ?? 0) + 1)

  // 팩트 테이블이 가장 많은 열. 줄기는 이 열에서 먼 쪽(차원 테이블, 1 쪽) 테이블이 가진다
  const factCount = columns.map(
    (column) =>
      column.filter((id) => map.nodes.find((node) => node.id === id)?.role === 'fact').length,
  )
  const factColumn = factCount.indexOf(Math.max(...factCount))

  // 1단계: 열 사이 선
  for (const join of map.edges) {
    const id = joinId(join)
    const ca = columnOf.get(join.source)
    const cb = columnOf.get(join.target)
    if (ca === undefined || cb === undefined || ca === cb) continue
    const [a, b] = ca < cb ? [join.source, join.target] : [join.target, join.source]
    const [colA, colB] = [Math.min(ca, cb), Math.max(ca, cb)]
    const aGap = colA + 1
    const bGap = colB
    let trunk: string | null = null
    let aKey = `${id}|a`
    let bKey = `${id}|b`
    if (aGap === bGap) {
      // 팩트 열에서 먼 쪽 테이블이 줄기를 가진다. 차원 하나에서 여러 팩트로 갈라지는 모양이 된다
      const owner = Math.abs(colA - factColumn) > Math.abs(colB - factColumn) ? a : b
      trunk = `${owner}|${aGap}`
      if (owner === a) aKey = trunk
      else bKey = trunk
    }
    plans.set(id, {
      kind: 'span',
      a,
      b,
      aSide: 'right',
      bSide: 'left',
      aKey,
      bKey,
      trunk,
      aGap,
      bGap,
    })
    addPort(a, 'right', aKey, centerY(b))
    addPort(b, 'left', bKey, centerY(a))
  }
  // 통로마다 세로 줄 요청 수 (줄기는 한 번만 센다)
  const trunkGaps = new Map<string, number>()
  for (const plan of plans.values()) {
    if (plan.kind === 'span' && plan.trunk) trunkGaps.set(plan.trunk, plan.aGap)
  }
  for (const gap of trunkGaps.values()) countRequest(gap)
  for (const plan of plans.values()) {
    if (plan.kind === 'span' && !plan.trunk) {
      countRequest(plan.aGap)
      countRequest(plan.bGap)
    }
  }

  // 2단계: 같은 열 선. 앞서 정한 선이 통로 혼잡도를 바꾸므로, 조인 목록 순서와 상관없이 같은 결과가 나오게 이름 순으로 정한다
  const byId = [...map.edges].sort((p, q) => joinId(p).localeCompare(joinId(q)))
  for (const join of byId) {
    const id = joinId(join)
    const c = columnOf.get(join.source)
    if (c === undefined || c !== columnOf.get(join.target)) continue
    const [upper, lower] =
      rankOf.get(join.source)! < rankOf.get(join.target)!
        ? [join.source, join.target]
        : [join.target, join.source]
    if (rankOf.get(lower)! - rankOf.get(upper)! === 1) {
      plans.set(id, { kind: 'stack', upper, lower })
      continue
    }
    // 바깥쪽 통로가 기본이고, 반대쪽 통로가 덜 붐비면 그쪽으로 돈다
    const outer: Side = c < (columnXs.length - 1) / 2 ? 'left' : 'right'
    const gapOf = (side: Side) => (side === 'left' ? c : c + 1)
    const inner: Side = outer === 'left' ? 'right' : 'left'
    const side =
      (requestCount.get(gapOf(inner)) ?? 0) < (requestCount.get(gapOf(outer)) ?? 0) ? inner : outer
    countRequest(gapOf(side))
    plans.set(id, { kind: 'loop', a: upper, b: lower, side, gap: gapOf(side) })
    addPort(upper, side, `${id}|a`, centerY(lower))
    addPort(lower, side, `${id}|b`, centerY(upper))
  }

  // 연결점 높이: 상대 테이블 높이(줄기는 평균) 순으로 옆면에 고르게 나눈다
  const portY = new Map<string, number>()
  for (const [slot, ports] of portKeys) {
    const id = slot.slice(0, slot.lastIndexOf('|'))
    const average = (port: { sum: number; count: number }) => port.sum / port.count
    const list = [...ports.values()].sort(
      (p, q) => average(p) - average(q) || p.key.localeCompare(q.key),
    )
    list.forEach((port, index) => {
      portY.set(
        `${slot}|${port.key}`,
        top(id) + (TABLE_NODE_HEIGHT * (index + 1)) / (list.length + 1),
      )
    })
  }
  const port = (id: string, side: Side, key: string) => portY.get(`${id}|${side}|${key}`)!

  /** 사이 열(colFrom < c < colTo)의 테이블을 모두 피하는 가로 높이. 원하는 높이에 가장 가까운 틈을 고른다 */
  const crossingY = (colFrom: number, colTo: number, want: number) => {
    const blocked: [number, number][] = []
    for (let c = colFrom + 1; c < colTo; c += 1) {
      for (const id of columns[c]) {
        blocked.push([top(id) - CROSS_CLEARANCE, bottom(id) + CROSS_CLEARANCE])
      }
    }
    const free = (y: number) => blocked.every(([lo, hi]) => y < lo || y > hi)
    if (free(want)) return want
    const candidates = blocked.flatMap(([lo, hi]) => [lo - 1, hi + 1]).filter(free)
    candidates.sort((p, q) => Math.abs(p - want) - Math.abs(q - want))
    return candidates[0] ?? want
  }

  // 통로의 세로 줄 요청
  type LaneRequest = { key: string; gap: number; lo: number; hi: number }
  const requests = new Map<string, LaneRequest>()
  const request = (key: string, gap: number, ys: number[]) => {
    const existing = requests.get(key)
    const lo = Math.min(...ys, existing?.lo ?? Infinity)
    const hi = Math.max(...ys, existing?.hi ?? -Infinity)
    requests.set(key, { key, gap, lo, hi })
  }
  const crossY = new Map<string, number>()
  for (const [id, plan] of plans) {
    if (plan.kind === 'loop') {
      request(id, plan.gap, [
        port(plan.a, plan.side, `${id}|a`),
        port(plan.b, plan.side, `${id}|b`),
      ])
    } else if (plan.kind === 'span') {
      const ya = port(plan.a, plan.aSide, plan.aKey)
      const yb = port(plan.b, plan.bSide, plan.bKey)
      if (plan.trunk) {
        request(plan.trunk, plan.aGap, [ya, yb])
      } else {
        const y = crossingY(plan.aGap - 1, plan.bGap, (ya + yb) / 2)
        crossY.set(id, y)
        request(`${id}|a`, plan.aGap, [ya, y])
        request(`${id}|b`, plan.bGap, [y, yb])
      }
    }
  }

  // 세로 줄 배정: 위아래로 겹치지 않으면 같은 줄을 다시 쓴다 (구간 분할)
  type Lane = { lo: number; hi: number; keys: string[] }
  const lanesByGap = new Map<number, Lane[]>()
  const byGap = new Map<number, LaneRequest[]>()
  for (const item of requests.values()) byGap.set(item.gap, [...(byGap.get(item.gap) ?? []), item])
  for (const [gap, items] of byGap) {
    items.sort((p, q) => p.lo - q.lo || q.hi - p.hi || p.key.localeCompare(q.key))
    const lanes: Lane[] = []
    for (const item of items) {
      const lane = lanes.find((candidate) => candidate.hi + LANE_GAP < item.lo)
      if (lane) {
        lane.hi = item.hi
        lane.keys.push(item.key)
      } else {
        lanes.push({ lo: item.lo, hi: item.hi, keys: [item.key] })
      }
    }
    lanesByGap.set(gap, lanes)
  }

  const laneX = new Map<string, number>()
  const placeLanes = (gap: number, lanes: Lane[]) => {
    const { left, right } = gapBounds(gap)
    const from = left + LANE_MARGIN
    const to = right - LANE_MARGIN
    lanes.forEach((lane, index) => {
      const x =
        lanes.length === 1 ? (from + to) / 2 : from + ((to - from) * index) / (lanes.length - 1)
      for (const key of lane.keys) laneX.set(key, x)
    })
  }
  for (const [gap, lanes] of lanesByGap) placeLanes(gap, lanes)

  // 통로 안 세로 줄의 좌우 순서: 몇 가지 순서 중 선이 가장 덜 엇갈리는 순서를 고른다.
  // 한 통로의 순서를 바꾸면 그 통로를 지나는 선만 움직이므로, 그 선들만 다시 그리고
  // "움직인 선 ↔ 나머지 선", "움직인 선끼리"의 교차만 센다
  const orders: ((p: Lane, q: Lane) => number)[] = [
    (p, q) => p.lo - q.lo,
    (p, q) => q.lo - p.lo,
    (p, q) => p.hi - q.hi,
    (p, q) => q.hi - p.hi,
    (p, q) => p.hi - p.lo - (q.hi - q.lo),
    (p, q) => q.hi - q.lo - (p.hi - p.lo),
    (p, q) => p.lo + p.hi - (q.lo + q.hi),
    (p, q) => q.lo + q.hi - (p.lo + p.hi),
  ]
  const laneCounts = new Map([...lanesByGap].map(([gap, lanes]) => [gap, lanes.length]))
  const routes: ErdRoutes = {}
  for (const join of map.edges) {
    const id = joinId(join)
    const points = buildRoute(join)
    if (points) routes[id] = points
  }
  if (!optimize) return { routes, columnXs, laneCounts }

  // 통로마다 그 통로를 지나는 선
  const edgesByGap = new Map<number, ErdJoin[]>()
  for (const join of map.edges) {
    const plan = plans.get(joinId(join))
    if (!plan || plan.kind === 'stack') continue
    const gaps = plan.kind === 'loop' ? [plan.gap] : [plan.aGap, plan.bGap]
    for (const gap of new Set(gaps)) edgesByGap.set(gap, [...(edgesByGap.get(gap) ?? []), join])
  }
  for (const [gap, lanes] of lanesByGap) {
    if (lanes.length < 2) continue
    const moving = edgesByGap.get(gap) ?? []
    const movingIds = new Set(moving.map(joinId))
    const fixed = segmentIndex(
      Object.entries(routes)
        .filter(([id]) => !movingIds.has(id))
        .map(([, points]) => points),
    )
    const score = () => {
      const moved = moving.map((join) => buildRoute(join)!)
      const own = segmentIndex(moved)
      return (
        crossingsBetween(own, fixed) + crossingsBetween(fixed, own) + crossingsBetween(own, own)
      )
    }
    let best = lanes
    let bestCrossings = score()
    for (const order of orders) {
      if (bestCrossings === 0) break
      const candidate = [...lanes].sort((p, q) => order(p, q) || p.keys[0].localeCompare(q.keys[0]))
      placeLanes(gap, candidate)
      const crossings = score()
      if (crossings < bestCrossings) {
        best = candidate
        bestCrossings = crossings
      }
    }
    placeLanes(gap, best)
    for (const join of moving) routes[joinId(join)] = buildRoute(join)!
  }
  return { routes, columnXs, laneCounts }

  function buildRoute(join: ErdJoin): Point[] | null {
    const id = joinId(join)
    const plan = plans.get(id)
    if (!plan) return null
    let points: Point[]
    if (plan.kind === 'stack') {
      const x = centerX(plan.upper)
      points = [
        { x, y: bottom(plan.upper) },
        { x, y: top(plan.lower) },
      ]
    } else if (plan.kind === 'loop') {
      const x = laneX.get(id)!
      const ya = port(plan.a, plan.side, `${id}|a`)
      const yb = port(plan.b, plan.side, `${id}|b`)
      points = [
        { x: sideX(plan.a, plan.side), y: ya },
        { x, y: ya },
        { x, y: yb },
        { x: sideX(plan.b, plan.side), y: yb },
      ]
    } else {
      const ya = port(plan.a, plan.aSide, plan.aKey)
      const yb = port(plan.b, plan.bSide, plan.bKey)
      const start = { x: sideX(plan.a, plan.aSide), y: ya }
      const end = { x: sideX(plan.b, plan.bSide), y: yb }
      if (plan.trunk) {
        const x = laneX.get(plan.trunk)!
        points = [start, { x, y: ya }, { x, y: yb }, end]
      } else {
        const xa = laneX.get(`${id}|a`)!
        const xb = laneX.get(`${id}|b`)!
        const y = crossY.get(id)!
        points = [start, { x: xa, y: ya }, { x: xa, y }, { x: xb, y }, { x: xb, y: yb }, end]
      }
    }
    // 경로는 언제나 join.source에서 시작한다 (끝 기호를 어느 쪽에 그릴지 정할 때 쓴다)
    const starts = plan.kind === 'stack' ? plan.upper : plan.a
    return simplify(starts === join.source ? points : [...points].reverse())
  }
}

/** 같은 점이 겹치거나 한 직선 위에 있는 가운데 점을 뺀다 */
export function simplify(points: Point[]): Point[] {
  const out: Point[] = []
  for (const point of points) {
    const last = out.at(-1)
    if (last && Math.abs(last.x - point.x) < 0.01 && Math.abs(last.y - point.y) < 0.01) continue
    const prev = out.at(-2)
    if (
      prev &&
      last &&
      ((Math.abs(prev.x - last.x) < 0.01 && Math.abs(last.x - point.x) < 0.01) ||
        (Math.abs(prev.y - last.y) < 0.01 && Math.abs(last.y - point.y) < 0.01))
    ) {
      out[out.length - 1] = point
      continue
    }
    out.push(point)
  }
  return out
}

/** 가로 선분 [y, x1, x2]은 y 순, 세로 선분 [x, y1, y2]은 x 순으로 정렬해 둔 묶음 */
type SegmentIndex = { horizontal: number[][]; vertical: number[][] }

function segmentIndex(routes: Point[][]): SegmentIndex {
  const horizontal: number[][] = []
  const vertical: number[][] = []
  for (const points of routes) {
    for (let i = 1; i < points.length; i += 1) {
      const [p, q] = [points[i - 1], points[i]]
      if (Math.abs(p.y - q.y) < 0.01) horizontal.push([p.y, Math.min(p.x, q.x), Math.max(p.x, q.x)])
      else if (Math.abs(p.x - q.x) < 0.01)
        vertical.push([p.x, Math.min(p.y, q.y), Math.max(p.y, q.y)])
    }
  }
  horizontal.sort((p, q) => p[0] - q[0])
  vertical.sort((p, q) => p[0] - q[0])
  return { horizontal, vertical }
}

/** 정렬된 배열에서 첫 값이 value보다 큰(inclusive면 value 이상인) 첫 위치 */
function bound(items: number[][], value: number, inclusive: boolean) {
  let lo = 0
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (inclusive ? items[mid][0] < value : items[mid][0] <= value) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** a의 가로 선분이 b의 세로 선분과 엇갈리는 횟수 (끝점에서 닿는 것은 세지 않는다). b는 x로 이분 탐색한다 */
function crossingsBetween(a: SegmentIndex, b: SegmentIndex) {
  let count = 0
  for (const [y, x1, x2] of a.horizontal) {
    // x1 + 0.5 < x < x2 - 0.5인 세로 선분만 본다
    const end = bound(b.vertical, x2 - 0.5, true)
    for (let i = bound(b.vertical, x1 + 0.5, false); i < end; i += 1) {
      const [, y1, y2] = b.vertical[i]
      if (y > y1 + 0.5 && y < y2 - 0.5) count += 1
    }
  }
  return count
}

/** 경로들 사이에서 가로 선분과 세로 선분이 엇갈리는 횟수 (끝점에서 닿는 것은 세지 않는다) */
export function countCrossings(routes: ErdRoutes) {
  const index = segmentIndex(Object.values(routes))
  return crossingsBetween(index, index)
}
