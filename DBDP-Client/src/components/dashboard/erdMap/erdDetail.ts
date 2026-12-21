/**
 * 확대 단계. 확대할수록 정보가 하나씩 더 보인다.
 *
 * 1. 테이블 이름과 색(슬로우 비율), 락 표시, **조인 선**
 * 2. 행 수·슬로우 개수·인덱스 배지, FK 끝 기호(1 : N)와 q-error 라벨
 * 3. 테이블 안 컬럼 목록 (선도 테이블 옆면이 아니라 그 컬럼에 닿는다)
 *
 * 조인 선은 1차부터 그린다. 선이 없으면 "무엇과 무엇이 이어졌는지"라는 맵의 본래 쓸모가
 * 없어져서, 전체 보기에서도 관계가 보여야 한다.
 */
export type ErdStage = 1 | 2 | 3

/**
 * 지금 배율에서 각 요소를 얼마나 진하게 그릴지 (0~1).
 *
 * 단계를 딱 끊어 켜고 끄면 배율을 조금만 움직여도 선과 글자가 튀어나왔다 사라진다.
 * 그래서 단계 경계 언저리에서 **서서히 진해지는 값**을 준다. 화면은 이 값을 그대로
 * 투명도로 쓰므로, 확대하는 동안 요소가 자연스럽게 떠오른다.
 */
export interface ErdDetail {
  /** 지금 단계. 화면 안내와 선 끝점 계산, 테스트에 쓴다 */
  stage: ErdStage
  /** 행 수·슬로우 개수·인덱스 배지 (2차) */
  facts: number
  /** FK 끝 기호와 q-error 라벨 (2차) */
  symbols: number
  /**
   * 컬럼 목록 (3차). 다른 값과 달리 경계 **뒤에서부터** 진해진다. 컬럼은 배치가 자리를
   * 벌려 준 뒤(`columnsOpen`)에야 그릴 수 있어서, 경계 앞에서 미리 떠오르면 아래 테이블과 겹친다
   */
  columns: number
  /**
   * 고른 테이블을 얼마나 키워 그릴지 (1 = 다른 테이블과 같은 크기).
   *
   * 1차는 글자가 작아 고른 테이블을 눈으로 찾기 어렵다. 대시보드 DB 지도에서 테이블을 눌러
   * 넘어온 직후가 늘 1차라, 그 화면에서 고른 테이블만 조금 크게 그린다. 확대하면(2차부터)
   * 다른 테이블과 같은 크기로 돌아온다. 그때는 이름도 크게 보여 더 키울 이유가 없다.
   */
  selectedScale: number
}

/**
 * 단계가 바뀌는 지점. 가장 축소한 상태(전체 보기)가 0, 가장 확대한 상태가 1이다.
 *
 * 배율 자체가 아니라 **쓸 수 있는 배율 구간 안에서의 위치**로 나눈다. 전체 보기 배율은
 * 맵 크기와 창 크기에 따라 달라지는데(테이블이 적으면 150%에서도 다 보인다), 배율로
 * 끊으면 그런 맵은 열자마자 3차로 시작해 버린다.
 */
// 컬럼을 보려면 너무 많이 확대해야 해서(전체 보기 52%이면 151%) 앞당겼다.
// 지금은 전체 보기 52%일 때 2차 약 74%, 3차 약 105%다
const STAGE_AT: Record<Exclude<ErdStage, 1>, number> = { 2: 0.22, 3: 0.45 }

/** 경계 앞뒤로 이만큼에 걸쳐 서서히 진해진다 */
const FADE = 0.1

/** 1차에서 고른 테이블을 키우는 비율 (22% 크게). 2차에 가까워지면서 0으로 줄어든다 */
const SELECTED_POP = 0.22

/** 0~1로 자른다 */
function clamp(value: number) {
  return Math.min(Math.max(value, 0), 1)
}

/** `from`에서 `from + span`까지 급하지 않게 오르는 0~1 값 (smoothstep) */
function smooth(position: number, from: number, span: number) {
  const t = clamp((position - from) / span)
  return t * t * (3 - 2 * t)
}

/** 경계 앞뒤에서 급하지 않게 오르내리는 0~1 값 */
function ramp(position: number, at: number) {
  return smooth(position, at - FADE, FADE * 2)
}

/** 펼친 컬럼을 접는 지점. 펼치는 지점(3차 경계)보다 조금 아래 */
const COLUMNS_CLOSE_AT = STAGE_AT[3] - 0.06

/**
 * 컬럼 목록을 펼쳐 둘지 (배치가 컬럼 자리를 벌릴지).
 *
 * 3차 경계에서 펼치고, 그보다 조금 더 축소해야 접는다. 경계 언저리에서 배율이 조금씩
 * 흔들릴 때마다 배치가 벌어졌다 좁아졌다 하지 않게 두 지점을 떼어 둔다(히스테리시스).
 * 펼칠 때는 컬럼이 아직 투명하고(`columns`는 경계 뒤에서부터 진해진다), 접을 때는
 * 이미 다 사라진 뒤라 배치가 바뀌는 순간 컬럼이 다른 테이블과 겹쳐 보이지 않는다.
 */
export function columnsOpen(position: number, wasOpen: boolean) {
  return wasOpen ? position >= COLUMNS_CLOSE_AT : position >= STAGE_AT[3]
}

/**
 * 지금 배율이 쓸 수 있는 구간의 어디쯤인지 (0~1).
 *
 * 배율은 곱으로 커지므로(100% → 200% → 400%가 고르게 느껴진다) 로그로 잰다.
 * 그래야 단계 사이의 간격이 손으로 확대할 때 고르게 느껴진다.
 */
export function zoomPosition(zoom: number, minZoom: number, maxZoom: number) {
  if (!(zoom > 0) || !(minZoom > 0) || !(maxZoom > minZoom)) return 0
  return clamp(Math.log(zoom / minZoom) / Math.log(maxZoom / minZoom))
}

/** 지금 배율에서 무엇을 얼마나 보여 줄지 */
export function erdDetail(zoom: number, minZoom: number, maxZoom: number): ErdDetail {
  const position = zoomPosition(zoom, minZoom, maxZoom)
  // 행 수와 관계 기호는 같은 2차에서 함께 떠오른다 (따로 조절할 수 있게 값은 나눠 둔다)
  const reached = ramp(position, STAGE_AT[2])
  return {
    stage: position >= STAGE_AT[3] ? 3 : position >= STAGE_AT[2] ? 2 : 1,
    facts: reached,
    symbols: reached,
    // 배치가 자리를 벌린 뒤(3차 경계)부터 진해진다
    // 경계에서 바로 읽히도록 다른 요소보다 짧게(0.05) 진해진다
    columns: smooth(position, STAGE_AT[3], FADE / 2),
    // 2차가 다 떠오르면(reached = 1) 고른 테이블도 다른 테이블과 같은 크기가 된다
    selectedScale: 1 + SELECTED_POP * (1 - reached),
  }
}

/** 단계 안내 문구 (확대 버튼 옆) */
export const STAGE_LABEL: Record<ErdStage, string> = {
  1: '테이블과 연결',
  2: '관계',
  3: '컬럼',
}
