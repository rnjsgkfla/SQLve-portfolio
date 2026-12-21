/**
 * ⓘ 설명 상자 모양. SQL 입력 화면 판정 기준 ⓘ(#169 `policySelect`)와 같은 v7 툴팁이다.
 * ERD 맵(제목 줄, 선택한 테이블 패널)과 대시보드(제목 줄, DB 지도, 응답 시간)가 쓴다.
 * 진한 회색 상자에 12px 글자, 화살표도 같은 색으로 칠한다. 설명이 긴 문장이라 너비는 `max-w-xs`로 둔다.
 * `InfoTooltip`의 `contentClassName`에 넘긴다.
 */
export const INFO_TOOLTIP_CONTENT =
  'max-w-xs rounded-sm bg-result-body px-3 py-2.5 text-xs leading-[18px] shadow-popover [&_svg]:bg-result-body [&_svg]:fill-result-body'

/** ⓘ 아이콘 색. SQL 입력 화면과 같다 */
export const INFO_TOOLTIP_ICON = 'text-result-sub'
