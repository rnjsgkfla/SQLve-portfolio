import { ACTION_BUTTON, CARD, CARD_TITLE, PRIMARY_BUTTON } from '@/components/common/cardStyles'

/**
 * SQL 분석 결과 화면의 카드 모양 (와이어프레임 v7). 회색 바탕(`bg-result-canvas`) 위에 둥근 흰 카드를 띄운다.
 * 보고서 상세도 같은 카드를 써서 값은 `common/cardStyles.ts`에 있다. 색은 `index.css`의 `--color-result-*`.
 */
export const RESULT_CARD = CARD

/** 카드 제목 (`병목 진단`, `개선 후보 및 성능 비교`) */
export const RESULT_CARD_TITLE = CARD_TITLE

/** 두세 칸짜리 고르기 버튼 묶음 바탕 (`원본 / 후보 A`, `통합 diff / 원본 SQL / 개선 SQL`) */
export const SEGMENTED = 'flex w-fit gap-0.5 rounded-md bg-result-chip p-[3px]'

/** shadcn TabsTrigger의 Radix 상태에 따라 선택 모양을 적용한다. */
export const SEGMENT_TRIGGER =
  'rounded-sm border-0 text-result-label shadow-none data-[state=active]:bg-white data-[state=active]:text-result-ink data-[state=active]:shadow-xs'

/** 결과 화면 주 버튼 글자 (크기는 앱 공통 `size="xl"`) */
export const RESULT_BUTTON = ACTION_BUTTON
/** 와이어프레임 v7의 주 버튼 바탕 (진한 회색 `#333d4b`). `보고서로 내보내기`, ERD 맵의 `SQL 분석하기` */
export const RESULT_PRIMARY_BUTTON = PRIMARY_BUTTON
