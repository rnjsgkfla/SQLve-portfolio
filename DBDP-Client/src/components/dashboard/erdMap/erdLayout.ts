import { getViewportForBounds, type CoordinateExtent, type Viewport } from '@xyflow/react'
import type { ElkExtendedEdge } from 'elkjs/lib/elk-api'

import type { ErdMap } from '@/api/types'

import { joinId } from './erdFormat'
import {
  fkDirection,
  countCrossings,
  routeColumns,
  simplify,
  type ErdRoutes,
  type Point,
} from './erdRoute'
import {
  heightOf,
  TABLE_NODE_HEIGHT,
  TABLE_NODE_WIDTH,
  type ErdPositions,
  type NodeHeights,
} from './erdSize'

export { TABLE_NODE_HEIGHT, TABLE_NODE_WIDTH, type ErdPositions, type NodeHeights }

/** 배치 결과: 테이블 위치, 조인 선 경로 */
export interface ErdLayout {
  positions: ErdPositions
  routes: ErdRoutes
  /**
   * 격자 배치의 열 수. 컬럼을 펼친 배치를 같은 열 수로 다시 잡을 때 쓴다(`layoutErd`의 `columns`).
   * elkjs 배치(팩트 테이블이 없는 스키마)는 열이 없어 undefined
   */
  columns?: number
}

type LayoutInput = Pick<ErdMap, 'nodes' | 'edges'>

/**
 * 같은 열 노드 사이 세로 여백.
 *
 * 테이블 상자(48px)보다 넓게 잡는다. 통로를 지나는 가로선과 열 건너기 선이 테이블 틈으로
 * 지나가야 해서다. 컬럼을 펼친 상자는 길어진 만큼 아래 테이블을 밀어 낸다(`placeColumn`).
 */
const ROW_GAP = 82
/** 열 사이 가로 간격 (노드 중심 기준). 직각으로 꺾인 선의 세로 줄이 지나갈 통로를 남긴다 */
export const COLUMN_STEP = TABLE_NODE_WIDTH + 170
/** 같은 열에서 이웃한 노드 중심 사이 세로 거리 */
export const ROW_STEP = TABLE_NODE_HEIGHT + ROW_GAP
/** 노드 사이 최소 여백 (겹침 검사) */
const GAP = 18

/**
 * 테이블 위치와 조인 선 경로를 계산한다. 선은 모두 직각으로 꺾여 테이블 사이 통로로 지나간다.
 *
 * 팩트 테이블이 있으면(스타 스키마) 격자 배치(`layoutGrid`)에 통로 경로(`routeColumns`)를 쓴다.
 * 팩트 테이블이 없으면 elkjs layered 배치와 직각 경로를 쓴다.
 * 같은 데이터면 결과도 같아서, 다시 불러와도 테이블 위치가 움직이지 않는다.
 */
export async function layoutErd(
  map: LayoutInput,
  heights?: NodeHeights,
  options: {
    /**
     * 열 수를 정해 둔다. 컬럼을 펼친 배치를 접힌 배치와 같은 열 수로 잡으면 테이블이 다른 열로
     * 옮겨 가지 않고 같은 열 안에서 위아래로만 벌어진다. 없으면 선이 가장 덜 엇갈리는 열 수를 고른다
     */
    columns?: number
  } = {},
): Promise<ErdLayout> {
  const { positions, routes, columns } = map.nodes.some((node) => node.role === 'fact')
    ? layoutGridRouted(map, heights, options.columns)
    : { ...(await layoutWithElk(map, heights)), columns: undefined }
  return { positions, routes, columns }
}

/**
 * 열 수 후보를 고를 때 노리는 맵의 가로:세로 비. 화면이 가로로 길어서 맵도 가로로 퍼져야
 * [전체 보기] 배율이 덜 작아진다.
 *
 * 테이블 상자가 길어지면(컬럼이 많은 스키마) 열을 더 많이 만들어 세로 길이를 줄인다.
 * 상자 높이가 기본(48px)일 때는 예전 기준(`sqrt(테이블 수 × 0.7)`)과 같은 열 수가 나온다.
 */
const TARGET_ASPECT = 1.9

/** 한 줄이 차지하는 평균 높이 (상자 + 여백) */
function averageStep(map: LayoutInput, heights?: NodeHeights) {
  const count = Math.max(map.nodes.length, 1)
  return map.nodes.reduce((sum, node) => sum + heightOf(heights, node.id), 0) / count + ROW_GAP
}

/**
 * 격자 배치 + 직각 경로. 열 수를 몇 가지 시험해서 선이 가장 덜 엇갈리는 배치를 고른다.
 * 열 수 후보와 비교 순서가 정해져 있어서 같은 데이터면 결과도 같다.
 */
function layoutGridRouted(
  map: LayoutInput,
  heights?: NodeHeights,
  fixedColumns?: number,
): { positions: ErdPositions; routes: ErdRoutes; columns: number } {
  const count = map.nodes.length
  const around = Math.round(
    Math.sqrt((TARGET_ASPECT * count * averageStep(map, heights)) / COLUMN_STEP),
  )
  const candidates =
    fixedColumns !== undefined
      ? [Math.max(fixedColumns, 1)]
      : [...new Set([around - 1, around, around + 1].map((n) => Math.max(n, 2)))]
  let best: { positions: ErdPositions; routes: ErdRoutes; columns: number } | null = null
  let bestCrossings = Infinity
  for (const columns of candidates) {
    const routed = routeColumns(map, layoutGrid(map, columns, heights), heights)
    const crossings = countCrossings(routed.routes)
    if (crossings < bestCrossings) {
      best = { ...routed, columns }
      bestCrossings = crossings
    }
  }
  return best!
}

/**
 * 격자 배치. 조인으로 이어진 테이블끼리 가까이 두는 2차원 배치(stress majorization)를 먼저 구하고,
 * 그 가로 순서대로 `columns`개 열에 고르게 나눈 뒤, 열 안에서는 세로 순서를 지켜 위아래로 쌓는다.
 * 팩트를 한가운데 한 줄로 세우지 않아서, 흔한 ERD처럼 여러 방향으로 퍼진 모양이 된다.
 */
export function layoutGrid(map: LayoutInput, columns: number, heights?: NodeHeights): ErdPositions {
  const ids = [...map.nodes.map((node) => node.id)].sort()
  const index = new Map(ids.map((id, i) => [id, i]))
  const n = ids.length
  if (n === 0) return {}

  // 조인으로 이어진 정도(가중치)와 최단 거리(조인 몇 번을 거쳐야 닿는지)
  const adjacent: Map<number, number>[] = ids.map(() => new Map())
  for (const edge of map.edges) {
    const a = index.get(edge.source)
    const b = index.get(edge.target)
    if (a === undefined || b === undefined || a === b) continue
    adjacent[a].set(b, 1)
    adjacent[b].set(a, 1)
  }
  const dist = ids.map((_, start) => {
    const d = new Array<number>(n).fill(-1)
    d[start] = 0
    const queue = [start]
    for (let head = 0; head < queue.length; head += 1) {
      for (const next of adjacent[queue[head]].keys()) {
        if (d[next] < 0) {
          d[next] = d[queue[head]] + 1
          queue.push(next)
        }
      }
    }
    return d
  })
  // 서로 안 이어진 덩어리 사이는 가장 먼 거리보다 한 칸 더 멀게
  const farthest = Math.max(1, ...dist.flat())
  for (const row of dist) row.forEach((value, j) => (row[j] = value < 0 ? farthest + 1 : value))

  // 연결이 많은 테이블부터 원 위에 놓고 시작한다 (같은 데이터면 같은 출발점)
  const byDegree = ids.map((_, i) => i).sort((a, b) => adjacent[b].size - adjacent[a].size || a - b)
  const px = new Array<number>(n)
  const py = new Array<number>(n)
  byDegree.forEach((node, rank) => {
    const angle = (rank / n) * Math.PI * 2
    px[node] = Math.cos(angle) * (1 + (rank % 3) * 0.3)
    py[node] = Math.sin(angle) * (1 + (rank % 3) * 0.3)
  })

  // stress majorization (SMACOF): 화면 거리가 조인 거리에 가까워지도록 반복해서 옮긴다.
  // 테이블이 하나면 맞출 거리가 없어(가중치 합 0) 0으로 나누게 되므로 건너뛴다
  for (let iteration = 0; n > 1 && iteration < 300; iteration += 1) {
    const nx = new Array<number>(n).fill(0)
    const ny = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i += 1) {
      let weightSum = 0
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue
        const weight = 1 / (dist[i][j] * dist[i][j])
        const dx = px[i] - px[j]
        const dy = py[i] - py[j]
        const length = Math.hypot(dx, dy) || 1e-6
        nx[i] += weight * (px[j] + (dist[i][j] * dx) / length)
        ny[i] += weight * (py[j] + (dist[i][j] * dy) / length)
        weightSum += weight
      }
      nx[i] /= weightSum
      ny[i] /= weightSum
    }
    for (let i = 0; i < n; i += 1) {
      px[i] = nx[i]
      py[i] = ny[i]
    }
  }

  /*
    가로 순서대로 열에 고르게 나누고, 열마다 세로 순서대로 쌓는다.

    무게중심(bary) 간격은 상자가 길어져도 **늘리지 않는다**(`ROW_STEP` 고정). 늘리면 맵
    전체가 컬럼 수에 비례해 세로로 길어져 [전체 보기] 배율이 뚝 떨어진다. 대신 겹치는
    만큼만 아래에서 밀어 내서(`placeColumn`), 필요한 곳만 벌어지게 둔다.
  */
  const columnCount = Math.min(Math.max(columns, 1), n)
  const byX = ids.map((_, i) => i).sort((a, b) => px[a] - px[b] || a - b)
  const x = new Map<string, number>()
  const top = new Map<string, number>()
  const offset = (columnCount - 1) / 2
  for (let c = 0; c < columnCount; c += 1) {
    const start = Math.floor((c * n) / columnCount)
    const end = Math.floor(((c + 1) * n) / columnCount)
    const items = byX.slice(start, end).map((node) => ({
      id: ids[node],
      bary: py[node] * ROW_STEP * 1.6,
      height: heightOf(heights, ids[node]),
    }))
    placeColumn(items, (c - offset) * COLUMN_STEP, x, top)
  }

  const positions: ErdPositions = {}
  for (const [id, cx] of x) {
    positions[id] = { x: cx - TABLE_NODE_WIDTH / 2, y: top.get(id)! }
  }
  return positions
}

/**
 * 한 열 배치: 무게중심 순서로 놓되 노드끼리 겹치지 않게 밀고,
 * 민 만큼 열 전체를 되돌려 무게중심에서 평균적으로 가장 가깝게 둔다.
 *
 * 상자 높이가 테이블마다 다르므로(펼친 컬럼 수) 가운데 사이 거리가 아니라
 * **위아래 상자 높이의 절반씩 + `ROW_GAP`**으로 띄운다. 결과는 상자의 위쪽 좌표다.
 */
function placeColumn(
  items: { id: string; bary: number; height: number }[],
  columnX: number,
  x: Map<string, number>,
  top: Map<string, number>,
) {
  const sorted = [...items].sort((a, b) => a.bary - b.bary || a.id.localeCompare(b.id))
  const placed: number[] = []
  sorted.forEach((item, index) => {
    const least =
      index === 0
        ? -Infinity
        : placed[index - 1] + (sorted[index - 1].height + item.height) / 2 + ROW_GAP
    placed.push(Math.max(item.bary, least))
  })
  const shift =
    sorted.reduce((sum, item, index) => sum + (placed[index] - item.bary), 0) /
    Math.max(sorted.length, 1)
  sorted.forEach((item, index) => {
    x.set(item.id, columnX)
    top.set(item.id, placed[index] - shift - item.height / 2)
  })
}

/** 배치 결과(왼쪽 위 좌표)에 여백을 두고 겹친 노드 쌍이 하나라도 있는지 */
export function hasOverlap(positions: ErdPositions, heights?: NodeHeights) {
  const boxes = Object.entries(positions).map(([id, point]) => ({
    ...point,
    height: heightOf(heights, id),
  }))
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const vertical = boxes[i].y < boxes[j].y ? [boxes[i], boxes[j]] : [boxes[j], boxes[i]]
      if (
        Math.abs(boxes[i].x - boxes[j].x) < TABLE_NODE_WIDTH + GAP &&
        vertical[1].y - (vertical[0].y + vertical[0].height) < GAP
      ) {
        return true
      }
    }
  }
  return false
}

/**
 * elkjs layered 배치: 팩트 테이블이 없는 스키마에 쓴다. 부모(FK로 참조되는) 테이블을 왼쪽에 두고,
 * 선은 직각으로 꺾어 테이블을 피해 간다.
 * elkjs는 1.6 MB쯤 되어서, 이 배치가 필요할 때만 따로 불러온다.
 */
async function layoutWithElk(
  map: LayoutInput,
  heights?: NodeHeights,
): Promise<{ positions: ErdPositions; routes: ErdRoutes }> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const graph = await new ELK().layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '110',
      'elk.spacing.nodeNode': '30',
      'elk.layered.spacing.edgeNodeBetweenLayers': '22',
      'elk.spacing.edgeEdge': '10',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.randomSeed': '1',
    },
    children: map.nodes.map((node) => ({
      id: node.id,
      width: TABLE_NODE_WIDTH,
      // 지금 보이는 높이(컬럼을 펼친 테이블은 컬럼까지)로 자리를 잡는다
      height: heightOf(heights, node.id),
    })),
    edges: map.edges.map((edge) => {
      const direction = fkDirection(edge)
      return {
        id: joinId(edge),
        sources: [direction?.parent ?? edge.source],
        targets: [direction?.child ?? edge.target],
      }
    }),
  })
  const positions: ErdPositions = {}
  for (const child of graph.children ?? []) {
    positions[child.id] = { x: child.x ?? 0, y: child.y ?? 0 }
  }
  const routes: ErdRoutes = {}
  for (const edge of (graph.edges ?? []) as ElkExtendedEdge[]) {
    const section = edge.sections?.[0]
    if (!section) continue
    const points: Point[] = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]
    // 경로는 언제나 join.source에서 시작한다
    const join = map.edges.find((item) => joinId(item) === edge.id)
    routes[edge.id] = simplify(join && edge.sources[0] === join.source ? points : points.reverse())
  }
  return { positions, routes }
}

/**
 * 맵을 볼 수 있는 범위.
 * - `minZoom`: 맵 전체가 화면에 딱 맞는 배율. 이보다 더 축소할 수 없다 (= [전체 보기] 배율)
 * - `translateExtent`: 끌어서 옮길 수 있는 범위. 최소 배율에서 보이는 영역과 같아서, 맵이 화면 밖으로 나가지 않는다
 * - `fit`: [전체 보기] 화면 (맵이 가운데, 최소 배율)
 *
 * 화면(캔버스) 크기가 바뀌면 다시 계산한다. 맵이 아주 작아 맞는 배율이 `maxZoom`보다 크면 `maxZoom`을 쓴다.
 */
export function viewportLimits(
  positions: ErdPositions,
  width: number,
  height: number,
  padding: number,
  maxZoom: number,
  /** 테이블 밖으로 나가는 선의 꺾이는 점. 맵 범위에 함께 넣는다 */
  routes: ErdRoutes = {},
  /** 테이블마다 보이는 높이(컬럼을 펼쳤으면 컬럼까지). 맨 아래 컬럼이 범위 밖으로 나가지 않게 한다 */
  heights?: NodeHeights,
): { minZoom: number; translateExtent: CoordinateExtent; fit: Viewport } | null {
  const points = Object.values(positions)
  if (points.length === 0 || width <= 0 || height <= 0) return null
  const boxes = Object.entries(positions).map(([id, point]) => ({
    ...point,
    height: heightOf(heights, id),
  }))
  const bends = Object.values(routes).flat()
  const minX = Math.min(...points.map((p) => p.x), ...bends.map((p) => p.x))
  const minY = Math.min(...points.map((p) => p.y), ...bends.map((p) => p.y))
  const maxX = Math.max(...points.map((p) => p.x + TABLE_NODE_WIDTH), ...bends.map((p) => p.x))
  const maxY = Math.max(...boxes.map((p) => p.y + p.height), ...bends.map((p) => p.y))
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  // React Flow의 [전체 보기](fitView)와 같은 계산을 써서 두 배율이 어긋나지 않게 한다
  const fit = getViewportForBounds(bounds, width, height, 0, maxZoom, padding)
  const { zoom } = fit
  // 최소 배율에서 화면에 보이는 영역 (맵이 가운데)
  const halfWidth = width / zoom / 2
  const halfHeight = height / zoom / 2
  const cx = minX + bounds.width / 2
  const cy = minY + bounds.height / 2
  return {
    minZoom: zoom,
    fit,
    translateExtent: [
      [cx - halfWidth, cy - halfHeight],
      [cx + halfWidth, cy + halfHeight],
    ],
  }
}
