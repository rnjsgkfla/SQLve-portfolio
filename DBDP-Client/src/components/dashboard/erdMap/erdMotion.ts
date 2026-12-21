import type { ErdPositions } from './erdSize'
import type { Point } from './erdRoute'

/**
 * 펼침·접힘 애니메이션 (3차 경계를 넘을 때).
 *
 * 배치가 접힌 배치 ↔ 펼친 배치로 바뀔 때 테이블을 한 번에 옮기지 않고 미끄러지듯 옮긴다.
 * 테이블 위치와 선 경로를 같은 진행률로 섞으므로 선 끝은 움직이는 내내 테이블 옆면에 붙어 있다.
 */

/** 애니메이션 시간 (ms). 확대 버튼(240ms)과 비슷하게 둔다 */
export const LAYOUT_MOTION_MS = 260

/**
 * 테이블을 고르거나 풀 때 화면이 새 자리로 옮겨 가는 시간 (ms).
 * 화면 배율, 테이블 위치, 고른 테이블의 컬럼 펼침이 같은 시간에 함께 움직인다
 */
export const FOCUS_MOTION_MS = 450

/** 처음과 끝이 느린 진행률 (0~1) */
export function easeInOut(t: number) {
  const x = Math.min(Math.max(t, 0), 1)
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

function mix(a: number, b: number, e: number) {
  return a + (b - a) * e
}

/** 두 배치 사이 위치. 한쪽에만 있는 테이블은 도착 배치 위치를 쓴다 */
export function mixPositions(from: ErdPositions, to: ErdPositions, e: number): ErdPositions {
  const result: ErdPositions = {}
  for (const [id, end] of Object.entries(to)) {
    const start = from[id] ?? end
    result[id] = { x: mix(start.x, end.x, e), y: mix(start.y, end.y, e) }
  }
  return result
}

/**
 * 점 수를 `count`로 늘린 경로. 모자란 만큼 끝에서 두 번째 점을 겹쳐 넣는다.
 * 겹친 점은 길이 0인 구간이라 모양은 그대로다. 끝점은 그대로 끝에 둔다.
 */
function padRoute(route: Point[], count: number): Point[] {
  if (route.length >= count || route.length < 2) return route
  const inner = route[route.length - 2]
  const extra = Array.from({ length: count - route.length }, () => ({ ...inner }))
  return [...route.slice(0, -1), ...extra, route[route.length - 1]]
}

/**
 * 두 경로 사이 경로. 점 수가 다르면 짧은 쪽을 늘려 점끼리 섞는다.
 *
 * 끝점은 두 배치의 연결점을 같은 진행률로 섞으므로, 같은 진행률로 섞은 테이블 옆면에 늘 닿는다.
 * 중간 구간은 잠깐 비스듬해질 수 있지만 선이 끊기지는 않는다.
 */
export function mixRoute(from: Point[] | undefined, to: Point[], e: number): Point[] {
  if (!from || from.length < 2 || to.length < 2) return to
  const count = Math.max(from.length, to.length)
  const a = padRoute(from, count)
  const b = padRoute(to, count)
  return b.map((point, index) => ({
    x: mix(a[index].x, point.x, e),
    y: mix(a[index].y, point.y, e),
  }))
}

/** 두 배치 사이 경로 전체 */
export function mixRoutes(
  from: Record<string, Point[]>,
  to: Record<string, Point[]>,
  e: number,
): Record<string, Point[]> {
  const result: Record<string, Point[]> = {}
  for (const [id, route] of Object.entries(to)) result[id] = mixRoute(from[id], route, e)
  return result
}

/**
 * 애니메이션 없이 한 번에 바꿀지.
 * - 사용자가 움직임 줄이기를 켰을 때
 * - 탭이 보이지 않을 때: 브라우저가 프레임을 거의 주지 않아 옛 배치에 멈춰 있게 된다
 */
export function skipLayoutMotion() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

/**
 * 테이블에 마우스를 올리면 같은 열의 위·아래 테이블이 이만큼(맵 좌표) 비켜난다.
 * 열 사이 통로로 지나가는 세로 줄을 건드리지 않도록 위아래로만 민다.
 */
export const HOVER_PUSH = 16
/** 마우스를 이만큼 올려 두어야 비켜난다. 맵을 훑어 지나갈 때 테이블이 출렁이지 않게 한다 */
export const HOVER_PUSH_DELAY_MS = 120
/** 비켜나거나 돌아오는 데 걸리는 시간 */
export const HOVER_PUSH_MS = 180

/**
 * 마우스를 올린 테이블 기준으로 같은 열 테이블이 비켜날 거리 (세로, 맵 좌표).
 * 위에 있는 테이블은 모두 위로, 아래 있는 테이블은 모두 아래로 같은 거리만큼 밀려서
 * 고른 테이블 양옆 틈만 벌어지고 나머지 틈은 그대로다(테이블끼리 겹치지 않는다).
 */
export function pushOffsets(
  positions: ErdPositions,
  id: string,
  distance: number,
): Record<string, number> {
  const center = positions[id]
  if (!center) return {}
  const column = Math.round(center.x)
  const offsets: Record<string, number> = {}
  for (const [other, point] of Object.entries(positions)) {
    if (other === id || Math.round(point.x) !== column) continue
    offsets[other] = point.y < center.y ? -distance : distance
  }
  return offsets
}

/**
 * 양 끝 테이블이 위아래로 움직인 만큼 옮긴 경로.
 *
 * 끝점을 같이 옮기고, 끝 구간이 가로선이면 바로 앞 꺾인 점도 같이 옮겨 가로로 들어오는
 * 모양을 지킨다(통로의 세로 줄은 길이만 바뀐다). 끝 구간이 세로선(바로 위아래 테이블)이면
 * 끝점만 옮겨 선이 늘어나거나 줄어든다. 두 점짜리 가로선의 두 끝이 서로 다르게 움직이면
 * 가운데에서 한 번 꺾는다.
 */
export function shiftRoute(route: Point[], dyStart: number, dyEnd: number): Point[] {
  if (route.length < 2 || (dyStart === 0 && dyEnd === 0)) return route
  const horizontal = (a: Point, b: Point) => Math.abs(a.y - b.y) < 0.01
  const last = route.length - 1
  if (route.length === 2 && horizontal(route[0], route[1]) && Math.abs(dyStart - dyEnd) > 0.01) {
    const [a, b] = route
    const mid = (a.x + b.x) / 2
    return [
      { x: a.x, y: a.y + dyStart },
      { x: mid, y: a.y + dyStart },
      { x: mid, y: b.y + dyEnd },
      { x: b.x, y: b.y + dyEnd },
    ]
  }
  const points = route.map((point) => ({ ...point }))
  if (route.length === 2) {
    points[0].y += dyStart
    points[1].y += dyEnd
    return points
  }
  if (dyStart !== 0) {
    points[0].y += dyStart
    if (horizontal(route[0], route[1])) points[1].y += dyStart
  }
  if (dyEnd !== 0) {
    points[last].y += dyEnd
    if (horizontal(route[last], route[last - 1])) points[last - 1].y += dyEnd
  }
  return points
}
