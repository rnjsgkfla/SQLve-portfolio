import { Navigate, useNavigate, useSearchParams } from 'react-router'

import { findDatabase } from '@/api/connectionAdapter'
import { INFO_TOOLTIP_CONTENT, INFO_TOOLTIP_ICON } from '@/components/common/infoTooltipStyles'
import { PageTitleRow } from '@/components/dashboard/pageTitleRow'
import { LiveBadge } from '@/components/dashboard/overview/liveBadge'
import { OverviewTab } from '@/components/dashboard/overview/overviewTab'
import { formatEngine } from '@/constants/databaseEngines'
import { ROUTES, toErdMap } from '@/constants/routes'
import { DASHBOARD_REFRESH_MS, useDashboard } from '@/hooks/useDashboard'
import { useDatabases } from '@/hooks/useDatabases'
import { useErdMap } from '@/hooks/useErdMap'
import { useLiveMetrics } from '@/hooks/useLiveMetrics'
import { useResponsePoints, useTopQueries } from '@/hooks/useQueryMetrics'
import { useResourceCards } from '@/hooks/useResourceCards'
import { useSchema } from '@/hooks/useSchema'
import { cn } from '@/lib/utils'
import { useDatabaseStore } from '@/stores/databaseStore'

/**
 * 대시보드. ERD 맵은 헤더 메뉴의 따로 된 화면(`/erd-map`)이다 (#182).
 * 예전 주소(`/dashboard?tab=erd`)로 들어오면 ERD 맵으로 보낸다.
 * 고른 DB(`useDatabaseStore`)는 주소의 `?db=`로 남는다 (`useDatabaseParamSync`).
 */
export function DashboardPage() {
  const [searchParams] = useSearchParams()
  if (searchParams.get('tab') === 'erd') {
    const next = new URLSearchParams(searchParams)
    next.delete('tab')
    return <Navigate to={{ pathname: ROUTES.ERD_MAP, search: next.toString() }} replace />
  }
  return <Dashboard />
}

function Dashboard() {
  const navigate = useNavigate()
  const databaseId = useDatabaseStore((state) => state.selectedDatabaseId)
  const { data: databases } = useDatabases()
  const database = findDatabase(databases?.items, databaseId)
  const { data: dashboard, isError, error } = useDashboard(databaseId)
  /**
   * 자원 현황은 다른 API(`GET /api/monitoring/resources`)에서 받아 카드 네 장으로 보여 준다.
   * 자원 쪽이 실패해도 다른 위젯은 그대로 보여야 하므로, 오류를 화면 전체로 올리지 않고
   * 카드 안에서만 문구로 보여 준다.
   */
  const resourceCards = useResourceCards(databaseId)
  // 위젯마다 API가 다르므로 서로 기다리지 않는다. 한 API가 늦어도 나머지는 먼저 보인다
  const liveOpen = databaseId !== null
  // 제목 줄의 LIVE 시계와 응답 시간, 트래픽의 실시간 5분 보기가 쓴다. 2초마다 받는다
  const liveLoad = useLiveMetrics(databaseId)
  const responsePoints = useResponsePoints(databaseId)
  const topQueries = useTopQueries(databaseId)
  // DB 지도에 쓴다. ERD 맵 화면과 캐시를 함께 쓰므로 화면을 옮겨도 다시 받지 않는다
  const schema = useSchema(databaseId)
  const erdMap = useErdMap(databaseId)

  // 갱신이 한 번 실패해도 이전 값을 계속 보여 준다. 받아 둔 지표가 없을 때만 오류 문구로 바꾼다
  const refreshFailed = isError && dashboard != null

  const meta = database
    ? [
        `${database.name} / ${formatEngine(database.engine, database.engineVersion)}`,
        `${dashboard?.rangeLabel ?? '최근 24시간'} / ${DASHBOARD_REFRESH_MS / 1000}초마다 갱신`,
        refreshFailed ? '갱신 실패, 마지막 값 표시 중' : '앱이 아닌 DB에서 측정한 값',
        // ERD 맵처럼 한 줄에 하나씩 적는다
      ].join('\n')
    : undefined

  // 화면 높이에 딱 맞춰 채운다: 100svh - 헤더(--spacing-header) - main 위아래 여백(3rem).
  // 스크롤이 생기지 않아야 해서 위젯이 남은 높이를 나눠 갖는다. 글자를 읽을 수 없을 만큼 낮은
  // 화면(세로 600px 미만)과 좁은 화면(가로 1024px 미만)에서만 스크롤을 허용한다.
  return (
    <div className="flex flex-col lg:h-[calc(100svh-var(--spacing-header)-3rem)] lg:min-h-[31rem]">
      <PageTitleRow
        title="대시보드"
        meta={meta}
        // ⓘ와 SQL 분석하기 버튼은 ERD 맵 제목 줄과 같은 모양이다
        buttonTone="result"
        info={{
          align: 'start',
          iconClassName: INFO_TOOLTIP_ICON,
          contentClassName: cn(INFO_TOOLTIP_CONTENT, 'max-w-sm whitespace-pre-line'),
        }}
        status={
          liveOpen ? (
            <LiveBadge
              updatedAt={liveLoad.data ? liveLoad.dataUpdatedAt : responsePoints.dataUpdatedAt}
              failed={liveLoad.isError || responsePoints.isError || refreshFailed}
            />
          ) : undefined
        }
      />
      {/* 탭을 쓰던 때와 같은 틀이다. 개요는 main 좌우와 아래 여백까지 채운다 */}
      <div className="relative flex min-h-0 flex-1">
        <div className="-mx-6 -mb-6 min-w-0 flex-1 text-sm">
          {/* DB를 바꾸면 고른 튄 구간이 남지 않도록 다시 그린다 */}
          <OverviewTab
            key={databaseId}
            databaseId={databaseId}
            dashboard={dashboard}
            errorMessage={isError && dashboard == null ? error.message : null}
            database={database}
            schema={schema.data}
            schemaErrorMessage={schema.data === undefined ? (schema.error?.message ?? null) : null}
            erdMap={erdMap.data}
            onOpenTable={(table) => void navigate(toErdMap(table))}
            responsePoints={{
              data: responsePoints.data,
              errorMessage: responsePoints.error?.message ?? null,
            }}
            live={{
              data: liveLoad.data,
              errorMessage: liveLoad.error?.message ?? null,
            }}
            topQueries={{
              data: topQueries.data,
              errorMessage: topQueries.error?.message ?? null,
            }}
            resources={{
              data: resourceCards.data,
              errorMessage: resourceCards.error?.message ?? null,
            }}
          />
        </div>
      </div>
    </div>
  )
}
