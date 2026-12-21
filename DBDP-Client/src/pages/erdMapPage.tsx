import { useSearchParams } from 'react-router'

import { findDatabase } from '@/api/connectionAdapter'
import { INFO_TOOLTIP_CONTENT, INFO_TOOLTIP_ICON } from '@/components/common/infoTooltipStyles'
import { ErdMapTab } from '@/components/dashboard/erdMap/erdMapTab'
import { PageTitleRow } from '@/components/dashboard/pageTitleRow'
import { formatEngine } from '@/constants/databaseEngines'
import { useDatabases } from '@/hooks/useDatabases'
import { cn } from '@/lib/utils'
import { useDatabaseStore } from '@/stores/databaseStore'

/**
 * ERD 맵 (`/erd-map`). 헤더 메뉴에서 대시보드와 따로 연다 (#182).
 * `?table=`로 들어오면(대시보드 DB 지도에서 테이블을 누른 경우) 그 테이블을 골라 연다.
 *
 * 맵이 눌리지 않게 화면 높이를 채우되 46rem은 지킨다.
 * 바탕은 SQL 분석 결과 화면과 같은 회색(`bg-result-canvas`)이다. 본문(`main`)의 여백(p-6)을 음수 여백으로
 * 덮어 화면 끝까지 칠하고, 안쪽 여백은 다시 준다.
 */
export function ErdMapPage() {
  const [searchParams] = useSearchParams()
  const databaseId = useDatabaseStore((state) => state.selectedDatabaseId)
  const { data: databases } = useDatabases()
  const database = findDatabase(databases?.items, databaseId)
  // 문장마다 줄을 바꿔 읽기 쉽게 한다. 설명 상자가 줄바꿈(\n)을 그대로 보인다(`whitespace-pre-line`)
  const meta = database
    ? [
        [database.name, formatEngine(database.engine, database.engineVersion)].join(' / '),
        '스키마의 모든 테이블과 FK 관계를 그려요.',
        '테이블 색과 슬로우 조인은 등록 쿼리의 실측 실행계획 기준이에요.',
      ].join('\n')
    : undefined

  return (
    <div className="-m-6 bg-result-canvas p-6">
      <div className="flex h-[calc(100svh-var(--spacing-header)-3rem)] min-h-[46rem] flex-col">
        <PageTitleRow
          title="ERD 맵"
          meta={meta}
          buttonTone="result"
          className="bg-result-canvas"
          info={{
            align: 'start',
            iconClassName: INFO_TOOLTIP_ICON,
            contentClassName: cn(INFO_TOOLTIP_CONTENT, 'max-w-sm whitespace-pre-line'),
          }}
        />
        {/* DB를 바꾸면 고른 테이블과 보던 자리가 남지 않도록 다시 그린다 */}
        <div className="flex min-h-0 flex-1 text-sm">
          <div className="min-w-0 flex-1">
            <ErdMapTab
              key={databaseId}
              databaseId={databaseId}
              initialTableId={searchParams.get('table')}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
