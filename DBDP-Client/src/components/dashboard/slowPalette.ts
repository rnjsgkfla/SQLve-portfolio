/**
 * 슬로우 비율 4단계 색. DB 지도(`overview/databaseTile.tsx`)와 ERD 맵(`erdMap/erdHeat.ts`)이
 * 같은 값을 쓴다. 두 화면은 DB 지도의 칸을 눌러 ERD 맵으로 넘어가며 **같은 지표**를 보는 자리라,
 * 색이 조금만 달라도 다른 뜻으로 읽힌다.
 *
 * 농도 단계로만 쓴다: 흰 칸, 회색 칸, 연한 빨강, 빨강 바탕. 10% 미만은 느린 쿼리가 스치기만 한
 * 테이블이라 빨강을 쓰지 않고 회색으로 가라앉힌다.
 */
export const SLOW_FILL = {
  none: '#ffffff',
  low: 'var(--color-result-chip)',
  mid: 'var(--color-result-bad-bg)',
  high: 'var(--color-result-bad)',
} as const

/**
 * ERD 맵 노드 테두리. DB 지도는 칸이 맞붙어 있어 옅은 선(`--color-result-line`)으로 충분하지만,
 * ERD 맵은 흰 바탕에 상자가 띄엄띄엄 떠 있어 같은 선을 쓰면 상자 자체가 안 보인다.
 * 그래서 연한 칸만 한 단계 진한 선을 쓴다(#235가 범례 네모에 쓴 것과 같은 이유).
 */
export const SLOW_BORDER = {
  none: 'var(--color-result-faint)',
  low: 'var(--color-result-faint)',
  mid: 'var(--color-result-faint)',
  high: 'var(--color-result-bad)',
} as const

/**
 * 위 두 표를 값으로 적어 둔 것(`src/index.css`의 `--color-result-*`). ERD 맵 미니맵이 쓴다.
 * 미니맵은 이 값을 SVG `fill`과 `stroke`로 넘기는데, 거기서는 `var(...)`를 읽지 못한다.
 *
 * 토큰을 바꾸면 여기도 함께 바꿔야 한다. 잊어도 `slowPalette.test.ts`가 알려 준다.
 */
export const SLOW_FILL_VALUE = {
  none: '#ffffff',
  low: '#f2f4f6',
  mid: '#ffeef0',
  high: '#f04452',
} as const

export const SLOW_STROKE_VALUE = {
  none: '#c9d0d9',
  low: '#c9d0d9',
  mid: '#c9d0d9',
  high: '#f04452',
} as const

/**
 * 범례에 쓰는 단계 순서: 눈에 띄어야 하는 단계(50% 이상)부터 적는다.
 * 지도에서 먼저 찾는 것이 가장 느린 칸이라, 범례도 그 색을 맨 앞에 둔다.
 */
export const SLOW_TIERS_DESC = ['high', 'mid', 'low', 'none'] as const
