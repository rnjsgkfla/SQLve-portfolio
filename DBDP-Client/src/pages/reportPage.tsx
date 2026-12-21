import { useSearchParams } from 'react-router'

import type { ReportScope } from '@/api/report'
import type { CurrentUser } from '@/api/types'
import { SegmentedToggle } from '@/components/common/segmentedToggle'
import { TabMessage } from '@/components/dashboard/tabMessage'
import { allowedScopes, resolveScope } from '@/components/report/reportFormat'
import { LIST_GUTTER, ReportList } from '@/components/report/reportList'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useReports } from '@/hooks/useReports'
import { cn } from '@/lib/utils'

const SCOPE_LABELS: Record<ReportScope, string> = { inbox: '받은 요청', mine: '내 보고서' }

/**
 * 보고서 목록 (와이어프레임 Section 1-new).
 *
 * 보여 주는 범위는 로그인 역할로 정한다(#101). 개발자는 내 보고서만, DBA는 제목 오른쪽의
 * `받은 요청 / 내 보고서` 전환으로 고른다. 받은 요청이 먼저 열린다.
 *
 * 지금 범위는 주소(`?scope=`)에 둔다. 상세의 `보고서` 버튼이 보던 범위를 붙여 돌아오기 때문에,
 * 화면 안에만 두면 DBA가 자기 보고서에서 돌아와도 받은 요청이 열린다(#259). 역할이 볼 수 없는
 * 범위나 모르는 값은 `resolveScope`가 역할의 기본 범위로 바꾼다.
 *
 * 사용자 정보를 받기 전에는 목록을 요청하지 않는다. 역할을 모르는 채로 보내면 개발자에게
 * 받은 요청(DBA 전용, 403)을 물어보게 된다.
 */
export function ReportPage() {
  const { data: user, isPending } = useCurrentUser()
  if (isPending) {
    return (
      <div className="h-60">
        <TabMessage>보고서 목록을 불러오는 중…</TabMessage>
      </div>
    )
  }
  return <RoleReportPage user={user ?? null} />
}

function RoleReportPage({ user }: { user: CurrentUser | null }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const scopes = allowedScopes(user?.roleCode)
  const scope = resolveScope(searchParams, user?.roleCode)
  const { data, isPending, isError, error } = useReports(scope)

  /** 전환은 히스토리에 쌓지 않는다. 뒤로 가기는 목록에 들어오기 전 화면으로 가는 게 맞다 */
  function setScope(next: ReportScope) {
    const params = new URLSearchParams(searchParams)
    params.delete('view')
    params.set('scope', next)
    setSearchParams(params, { replace: true })
  }

  return (
    <div className="-m-6 min-h-[calc(100dvh-4rem)] bg-[#f4f5f7] px-8 py-6">
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-4">
        {/* 제목·설명은 아래 표의 첫 칸과 같은 자리에서 시작한다 (`LIST_GUTTER`) */}
        <div className={cn('flex items-end justify-between gap-4', LIST_GUTTER)}>
          <div className="flex flex-col gap-1.5">
            <h1 className="text-2xl font-bold text-result-ink">보고서</h1>
            <p className="text-[13px] text-result-body">
              {scope === 'inbox'
                ? 'AI 튜닝 확인 리포트의 승인 요청을 모아 봅니다'
                : 'SQL 분석 결과에서 내보낸 보고서를 모아 봅니다'}
            </p>
          </div>
          {scopes.length > 1 && (
            <SegmentedToggle
              label="보고서 범위"
              options={scopes.map((item) => ({ value: item, label: SCOPE_LABELS[item] }))}
              value={scope}
              onChange={setScope}
              /* 대시보드와 달리 회색 바탕 위에 홀로 떠 있어, 테두리가 없으면 묶음이 안 보인다 */
              className="border border-[#e4e7ec]"
            />
          )}
        </div>

        <div className="rounded-lg border border-[#e4e7ec] bg-white shadow-card">
          {isPending ? (
            <div className="h-60">
              <TabMessage>보고서 목록을 불러오는 중…</TabMessage>
            </div>
          ) : isError ? (
            <div className="h-60">
              <TabMessage>{error?.message ?? '보고서 목록을 불러오지 못했습니다.'}</TabMessage>
            </div>
          ) : (
            // 범위가 바뀌면 탭·검색·쪽을 처음으로 되돌린다
            <ReportList
              key={scope}
              items={data?.items ?? []}
              view={scope === 'inbox' ? 'dba' : 'developer'}
              me={user}
            />
          )}
        </div>
      </div>
    </div>
  )
}
