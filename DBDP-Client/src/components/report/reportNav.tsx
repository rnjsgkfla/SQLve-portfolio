import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'
import { List } from 'lucide-react'
import { Link } from 'react-router'

import type { ReportDetail, ReportScope } from '@/api/report'
import { ROUTES, toReportDetail } from '@/constants/routes'
import { useReports } from '@/hooks/useReports'

import { isWaiting, reportNumber } from './reportFormat'
import { listOrder } from './reportOrder'

/** 위쪽 줄의 버튼 모양 (공통 `Button`의 outline, sm) */
const BUTTON = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'gap-2 border-input-outline bg-white text-xs',
)
const STEP = buttonVariants({ variant: 'ghost', size: 'sm' })

/** 목록으로 가는 버튼 */
export function ReportListLink({ scope }: { scope: ReportScope }) {
  return (
    <Link to={`${ROUTES.REPORTS}?scope=${scope}`} className={BUTTON}>
      <List className="size-3.5" aria-hidden />
      보고서
    </Link>
  )
}

/**
 * 상세 위 줄: 보고서 목록으로, 번호, 이전·다음, PDF 저장.
 *
 * 요청 전(DRAFT) 보고서에서도 목록으로 보낸다. 전에는 `SQL 분석`으로 보냈는데, 그 화면은 이제
 * 들어갈 때마다 새 분석부터 시작해서(#256) 방금 내보낸 분석이 아니라 빈 입력 화면이 떴다.
 * 분석으로 돌아가는 길은 반려된 보고서의 `다시 분석`이 SQL과 이름을 채워 맡는다.
 *
 * 이전·다음은 지금 범위(내 보고서 / 받은 요청)의 목록을 따른다. 받은 요청에서 결정할 보고서를 보고 있으면 **결정을
 * 기다리는 보고서끼리** 오가고 몇 번째인지 보여 준다. 그 밖에는 목록 전체(요청 전 제외)를 오간다.
 * 목록에서 고른 탭·기간·검색어는 따르지 않는다(상세로 넘어오면 알 수 없어서).
 *
 * PDF 저장은 브라우저 인쇄(`window.print`)다. 인쇄할 때는 이 화면 대신 A4 문서(`ReportPrint`)를 찍는다.
 */
export function ReportNav({ detail, scope }: { detail: ReportDetail; scope: ReportScope }) {
  const { reportId, displayNo, status } = detail.meta
  // 목록에서 넘어왔다면 캐시에 있어서 다시 요청하지 않는다
  const { data } = useReports(scope)
  const draft = status === 'DRAFT' && scope === 'mine'
  const queue = scope === 'inbox' && isWaiting(status)
  const items = listOrder(
    (data?.items ?? []).filter((item) =>
      queue ? isWaiting(item.status) : item.status !== 'DRAFT',
    ),
    scope,
  )
  const index = items.findIndex((item) => item.reportId === reportId)
  const previous = index > 0 ? items[index - 1] : null
  const next = index >= 0 && index < items.length - 1 ? items[index + 1] : null

  return (
    <nav
      aria-label="보고서 이동"
      className="-mx-6 -mt-6 border-b border-result-line bg-white px-6 py-2.5 print:hidden"
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-4 text-xs">
        <ReportListLink scope={scope} />
        <span className="font-mono text-result-label">{reportNumber(displayNo)}</span>
        <span className="flex-1" />
        {!draft && (
          <>
            {queue && index >= 0 && (
              <span className="text-result-label">
                대기 {index + 1} / {items.length}
              </span>
            )}
            <NavLink target={previous?.reportId ?? null} scope={scope} label="이전" text="‹ 이전" />
            <NavLink target={next?.reportId ?? null} scope={scope} label="다음" text="다음 ›" />
          </>
        )}
        <button type="button" onClick={() => window.print()} className={BUTTON}>
          PDF 저장
        </button>
      </div>
    </nav>
  )
}

function NavLink({
  target,
  scope,
  label,
  text,
}: {
  target: string | null
  scope: ReportScope
  label: string
  text: string
}) {
  // 처음·끝이면 눌러도 갈 데가 없어 흐리게 둔다 (자리는 그대로 두어 위치가 흔들리지 않게)
  if (!target) {
    return (
      <span
        aria-disabled="true"
        className={cn(STEP, 'cursor-not-allowed opacity-50 hover:bg-transparent')}
      >
        {text}
      </span>
    )
  }
  return (
    <Link to={toReportDetail(target, scope)} aria-label={`${label} 리포트`} className={STEP}>
      {text}
    </Link>
  )
}
