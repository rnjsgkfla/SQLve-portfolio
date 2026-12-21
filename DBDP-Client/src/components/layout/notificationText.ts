import type { NotificationView } from '@/api/notification'
import { toReportDetail } from '@/constants/routes'

/** 동사 강조 색. 승인·시작은 브랜드, 반려·장애는 빨강, 보류는 주황, 나머지는 회색 */
export type NotificationTone = 'good' | 'bad' | 'warn' | 'muted'

/**
 * 알림 한 줄. 문장을 `before` + **`verb`** + `after`로 나눠 동사만 색을 입힌다.
 * 예) `사용자 DBA가 요청을 ` + **`반려`** + `했어요`
 */
export interface NotificationLine {
  before: string
  verb: string
  after: string
  tone: NotificationTone
  /** 문장 아래 한 줄 설명. 장애 요약처럼 백엔드 본문이 문장에 없는 정보를 줄 때만 쓴다 */
  detail: string | null
  /** 누르면 갈 화면. 장애처럼 아직 화면이 없으면 null(읽음 처리만 한다) */
  href: string | null
}

/** 결정 알림 제목 끝의 결정 이름 → 문장 (백엔드 `ReportReviewService.choiceLabel`) */
const DECISIONS: Record<
  string,
  Pick<NotificationLine, 'verb' | 'after' | 'tone'> & { object: string }
> = {
  승인: { object: '요청을 ', verb: '승인', after: '했어요', tone: 'good' },
  반려: { object: '요청을 ', verb: '반려', after: '했어요', tone: 'bad' },
  보류: { object: '요청을 ', verb: '보류', after: '했어요', tone: 'warn' },
  '조치 불필요': { object: '', verb: '조치 불필요', after: '로 결정했어요', tone: 'muted' },
  '튜닝 시작': { object: '', verb: '튜닝을 시작', after: '했어요', tone: 'good' },
}

/** 제목 `RPT-1203-004 반려`에서 결정 이름(`반려`)만 떼어 낸다. 보고서 번호에는 빈칸이 없다 */
function decisionOf(title: string) {
  const space = title.indexOf(' ')
  return space < 0 ? '' : title.slice(space + 1).trim()
}

function reportHref(view: NotificationView, scope: 'mine' | 'inbox') {
  return view.linkType === 'REPORT' && view.linkId ? toReportDetail(view.linkId, scope) : null
}

/**
 * 백엔드 알림을 화면 문장으로 바꾼다. 제목의 보고서 번호는 보고 바로 알아보기 어려워 문장에 넣지 않는다.
 *
 * 결정 코멘트·요청 메모는 알림 응답에 없어 보여 주지 않는다(누르면 보고서에서 본다).
 */
export function toNotificationLine(view: NotificationView): NotificationLine {
  const actor = view.actorName ?? '알 수 없는 사용자'
  switch (view.kind) {
    case 'REPORT_REQUESTED':
      return {
        before: `${actor} 님이 `,
        verb: '검토를 요청',
        after: '했어요',
        tone: 'good',
        detail: null,
        href: reportHref(view, 'inbox'),
      }
    case 'REPORT_REQUEST_CANCELLED':
      return {
        before: `${actor} 님이 요청을 `,
        verb: '취소',
        after: '했어요',
        tone: 'muted',
        detail: null,
        href: reportHref(view, 'inbox'),
      }
    case 'REPORT_DECIDED': {
      const decision = DECISIONS[decisionOf(view.title)]
      return {
        before: `${actor} DBA가 ${decision?.object ?? ''}`,
        verb: decision?.verb ?? '결정',
        after: decision?.after ?? '했어요',
        tone: decision?.tone ?? 'muted',
        detail: null,
        href: reportHref(view, 'mine'),
      }
    }
    case 'INCIDENT_DETECTED':
      return {
        before: '모니터링 에이전트가 ',
        verb: '장애를 감지',
        after: '했어요',
        tone: 'bad',
        detail: view.body,
        href: null,
      }
    case 'INCIDENT_REPORT_READY':
      return {
        before: '',
        verb: '장애 진단 보고서',
        after: '가 도착했어요',
        tone: 'bad',
        detail: null,
        href: reportHref(view, 'inbox'),
      }
    case 'INCIDENT_RESOLVED':
      return {
        before: '감지했던 장애가 ',
        verb: '회복',
        after: '됐어요',
        tone: 'good',
        detail: view.body,
        href: null,
      }
    default:
      // 새 종류가 생겨도 백엔드 제목을 그대로 보여 준다
      return {
        before: view.title,
        verb: '',
        after: '',
        tone: 'muted',
        detail: view.body,
        href: reportHref(view, 'mine'),
      }
  }
}

/** 하루의 시작(현지 시각) */
function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

const DAY_MS = 24 * 60 * 60 * 1000

/** 알림 묶음: 오늘 · 어제 · 이전 */
export type NotificationGroup = '오늘' | '어제' | '이전'

export function groupOf(createdAt: string, now: Date): NotificationGroup {
  const day = startOfDay(new Date(createdAt))
  const today = startOfDay(now)
  if (day >= today) return '오늘'
  if (day >= today - DAY_MS) return '어제'
  return '이전'
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * 알림 시각. 오늘은 `방금`·`5분 전`·`3시간 전`, 어제는 `어제 17:42`, 그 전은 `12월 1일`.
 */
export function formatNotificationTime(createdAt: string, now: Date) {
  const at = new Date(createdAt)
  const group = groupOf(createdAt, now)
  if (group === '오늘') {
    const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000))
    if (minutes < 1) return '방금'
    if (minutes < 60) return `${minutes}분 전`
    return `${Math.floor(minutes / 60)}시간 전`
  }
  if (group === '어제') return `어제 ${pad(at.getHours())}:${pad(at.getMinutes())}`
  return `${at.getMonth() + 1}월 ${at.getDate()}일`
}

/** 배지 숫자. 두 자리를 넘으면 `99+` */
export function badgeText(count: number) {
  return count > 99 ? '99+' : String(count)
}
