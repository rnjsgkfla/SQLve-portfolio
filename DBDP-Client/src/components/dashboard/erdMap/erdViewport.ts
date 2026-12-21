import type { CoordinateExtent, Viewport } from '@xyflow/react'

/**
 * 확대해 보던 자리를 기억한다 (DB · 보기 단위).
 *
 * 맵은 두 가지 이유로 처음부터 다시 그려진다.
 * - 다른 탭으로 갔다 오면: 안 보이는 탭은 React가 떼어 내므로 맵이 새로 만들어진다
 * - 맵 데이터를 다시 받으면: 배치를 다시 계산해 테이블 위치 객체가 새로 생긴다
 *
 * 그때마다 [전체 보기]로 돌리면 확대해 들여다보던 자리를 잃는다. 그래서 보던 자리를
 * 적어 두고, 다시 그릴 때 그 자리로 돌려 놓는다.
 *
 * 컴포넌트 밖 모듈 변수에 둔다. 화면을 다시 그릴 필요가 없는 값인데 상태로 두면 배율이
 * 바뀔 때마다(손가락 한 번에 수십 번) 맵 전체가 다시 그려진다. 새로고침하면 사라져도 되는
 * 값이라 저장소에도 두지 않는다.
 */
const remembered = new Map<string, Viewport>()

export function rememberErdViewport(key: string, viewport: Viewport) {
  remembered.set(key, viewport)
}

export function rememberedErdViewport(key: string) {
  return remembered.get(key) ?? null
}

/**
 * 한 DB(`viewKey`)의 기억한 자리를 모두 지운다 (맵 전체, 테이블 중심 보기 모두).
 * 스키마를 다시 수집하면 테이블 배치가 바뀌어 예전 자리는 엉뚱한 곳을 가리킨다
 */
export function forgetErdViewportsFor(viewKey: string) {
  for (const key of remembered.keys()) {
    if (key.startsWith(`${viewKey}|`)) remembered.delete(key)
  }
}

/** 테스트에서 기억한 자리를 비운다 (모듈 변수라 테스트 사이에 남는다) */
export function forgetErdViewports() {
  remembered.clear()
}

interface ViewportLimits {
  minZoom: number
  maxZoom: number
  /** 맵 화면 크기 (px) */
  width: number
  height: number
  /** 움직일 수 있는 범위 (맵 좌표) */
  translateExtent: CoordinateExtent
}

/**
 * 기억한 자리를 지금 쓸 수 있는 범위 안으로 밀어 넣는다.
 *
 * 적어 둔 뒤에 창 크기가 바뀌었거나(최소 배율이 달라진다) 맵이 바뀌었을 수 있다. 그대로
 * 되돌리면 맵 밖 빈 곳을 보여 주게 되므로, 배율은 쓸 수 있는 구간으로 자르고 위치는 보이는
 * 영역이 이동 범위 안에 들어오게 민다. 범위가 화면보다 좁으면 가운데에 둔다.
 */
export function clampErdViewport(viewport: Viewport, limits: ViewportLimits): Viewport {
  const { minZoom, maxZoom, width, height, translateExtent } = limits
  const zoom = Math.min(Math.max(viewport.zoom, minZoom), maxZoom)
  const [[minX, minY], [maxX, maxY]] = translateExtent
  // 화면 왼쪽 위가 보는 맵 좌표는 -x / zoom이다. 그 영역이 [min, max] 안에 들어오는 x 범위
  const axis = (value: number, min: number, max: number, size: number) => {
    const lower = size - max * zoom
    const upper = -min * zoom
    if (lower > upper) return (lower + upper) / 2
    return Math.min(Math.max(value, lower), upper)
  }
  return {
    zoom,
    x: axis(viewport.x, minX, maxX, width),
    y: axis(viewport.y, minY, maxY, height),
  }
}

/**
 * 배치가 바뀐 뒤에도 화면 가운데 테이블이 화면의 같은 자리에 있도록 옮긴 화면.
 *
 * 3차까지 확대하면 컬럼을 펼친 배치로 바뀌어 테이블이 위아래로 벌어진다. 화면을 그대로
 * 두면 보던 테이블이 화면에서 밀려나므로, 화면 가운데에 가장 가까운 테이블이 움직인
 * 만큼 화면도 함께 옮긴다. 두 배치에 같이 있는 테이블이 없으면 그대로 둔다.
 */
export function anchorErdViewport(
  viewport: Viewport,
  size: { width: number; height: number },
  before: Record<string, { x: number; y: number }>,
  after: Record<string, { x: number; y: number }>,
): Viewport {
  const cx = (size.width / 2 - viewport.x) / viewport.zoom
  const cy = (size.height / 2 - viewport.y) / viewport.zoom
  let anchor: string | null = null
  let best = Infinity
  for (const [id, point] of Object.entries(before)) {
    if (!after[id]) continue
    const distance = Math.hypot(point.x - cx, point.y - cy)
    if (distance < best) {
      best = distance
      anchor = id
    }
  }
  if (anchor === null) return viewport
  const dx = after[anchor].x - before[anchor].x
  const dy = after[anchor].y - before[anchor].y
  return {
    zoom: viewport.zoom,
    x: viewport.x - dx * viewport.zoom,
    y: viewport.y - dy * viewport.zoom,
  }
}
