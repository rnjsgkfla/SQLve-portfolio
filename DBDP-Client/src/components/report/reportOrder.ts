import type { ReportListItem, ReportScope } from '@/api/report'

/** 목록에 보이는 시각: 개발자는 최근 변경, DBA는 요청 시각 */
export function listTime(item: ReportListItem, scope: ReportScope) {
  return scope === 'inbox' ? (item.requestedAt ?? item.updatedAt) : item.updatedAt
}

/** 시각을 비교할 수 있는 값으로. 표기(`Z`, `+09:00`)가 섞여 있어 글자로 비교하면 순서가 틀린다 */
function timeOf(value: string) {
  return new Date(value).getTime()
}

/** 목록 순서. 화면에 보이는 시각(`listTime`)이 최근인 것부터. 승인 대기 탭도 같다 */
export function listOrder(items: ReportListItem[], scope: ReportScope) {
  return items.toSorted((a, b) => timeOf(listTime(b, scope)) - timeOf(listTime(a, scope)))
}

/** 최근 `days`일 안에 바뀐 보고서인지. 방금 결정한 오래된 요청이 사라지지 않게 최근 변경으로 본다 */
export function changedWithin(item: ReportListItem, days: number) {
  return timeOf(item.updatedAt) >= Date.now() - days * 24 * 60 * 60 * 1000
}
