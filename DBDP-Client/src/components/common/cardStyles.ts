/**
 * 카드 모양. 회색 바탕(`bg-result-canvas`) 위에 테두리 없이 둥근 흰 카드를 띄운다.
 * SQL 분석 결과 화면과 보고서 상세가 같이 쓴다. 모서리와 그림자 값은 `index.css`의 토큰이다.
 */
export const CARD = 'rounded-lg bg-white shadow-card'

/** 카드 제목 */
export const CARD_TITLE = 'text-xl leading-[30px] font-bold text-result-ink'

/** 카드 안쪽 패널 (코드, Diff). 카드보다 한 단계 작은 모서리와 옅은 테두리 */
export const CARD_PANEL = 'rounded-md border border-result-line'

/** 주 버튼 글자 (크기는 공통 `Button`의 `size="xl"`). 분석 결과 화면과 보고서 하단 바가 같이 쓴다 */
export const ACTION_BUTTON = 'text-[13px]'
/** 주 버튼 바탕 (진한 회색 `#333d4b`): `보고서로 내보내기`, `승인`, `튜닝 요청` */
export const PRIMARY_BUTTON = 'bg-result-body text-white hover:bg-result-ink'
