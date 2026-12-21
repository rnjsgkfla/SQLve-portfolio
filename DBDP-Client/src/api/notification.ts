/**
 * 알림(헤더 종) API 타입. 백엔드 `NotificationView`·`NotificationPage`(DBDP-Server #138, 프론트 가이드 17절)와
 * 같은 모양이다. 아직 `schema.d.ts`에 없어 손으로 적었다. `pnpm api:types`로 다시 만들면 그쪽으로 옮긴다.
 *
 * | API                                                     | 하는 일                         |
 * | ------------------------------------------------------- | ------------------------------- |
 * | `GET /api/notifications?unreadOnly=&page=&size=`        | 내 알림 최신순과 `unreadCount`  |
 * | `POST /api/notifications/{id}/read`                     | 한 건 읽음 (남의 알림이면 404)  |
 * | `POST /api/notifications/read-all`                      | 모두 읽음 → `{ updated }`       |
 */

/**
 * 알림 종류. 받는 사람은 백엔드가 정한다.
 *
 * | 종류                       | 받는 사람            | 누르면          |
 * | -------------------------- | -------------------- | --------------- |
 * | `REPORT_REQUESTED`         | DBA 전원             | 보고서 (받은 함) |
 * | `REPORT_REQUEST_CANCELLED` | DBA 전원             | 보고서 (받은 함) |
 * | `REPORT_DECIDED`           | 요청한 개발자        | 보고서 (내 보고서) |
 * | `INCIDENT_DETECTED`        | DBA 전원             | 장애 (화면 없음) |
 * | `INCIDENT_REPORT_READY`    | DBA 전원             | 보고서 (받은 함) |
 * | `INCIDENT_RESOLVED`        | DBA 전원             | 장애 (화면 없음) |
 */
export type NotificationKind =
  | 'REPORT_REQUESTED'
  | 'REPORT_REQUEST_CANCELLED'
  | 'REPORT_DECIDED'
  | 'INCIDENT_DETECTED'
  | 'INCIDENT_REPORT_READY'
  | 'INCIDENT_RESOLVED'

export interface NotificationView {
  id: string
  /** 모르는 종류가 와도 화면이 깨지지 않게 문자열로도 받는다 */
  kind: NotificationKind | (string & {})
  /** 예: `RPT-1203-004 검토 요청`, `RPT-1203-004 승인`. 결정 알림은 끝에 결정 이름이 붙는다 */
  title: string
  /** 보충 설명. SQL 원문은 넣지 않는다 */
  body: string | null
  /** 누르면 갈 곳: `REPORT`(보고서 id) · `INCIDENT`(장애 id) */
  linkType: 'REPORT' | 'INCIDENT' | null
  linkId: string | null
  /** 알림을 일으킨 직원. 시스템이면 null */
  actorNo: string | null
  actorName: string | null
  read: boolean
  createdAt: string
}

export interface NotificationPage {
  /** 최신순 */
  items: NotificationView[]
  /** 안 읽은 알림 수 (헤더 종 배지) */
  unreadCount: number
  page: number
  size: number
  totalElements: number
}
