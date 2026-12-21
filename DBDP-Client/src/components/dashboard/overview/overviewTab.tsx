import type { LiveSeries } from '@/api/liveSeries'
import type { ResourceCard } from '@/api/resourceCards'
import type {
  DashboardOverview,
  DatabaseSummary,
  ErdMap,
  ResponsePoints,
  TopQueries,
} from '@/api/types'
import { NoDatabaseMessage } from '@/components/dashboard/tabMessage'
import type { SchemaSnapshot } from '@/hooks/useSchema'

import { DatabaseTile } from './databaseTile'
import { ResourceStatTile } from './resourceStatTile'
import { ResponseTrafficTile } from './responseTrafficTile'
import { TopQueryTile } from './topQueryTile'

/** 자원 카드 네 장 위에 붙는 두 칸. 시계열이 없어 대시보드 지표(`stats`)에서 가져온다 */
const STAT_CARDS = [
  { label: '오류', from: '오류' },
  { label: '락 대기', from: '락 대기 세션' },
] as const

const NOT_COLLECTED = '수집한 지표가 아직 없습니다'

interface OverviewTabProps {
  databaseId: string | null
  /** 지표. 수집 전이면 null, 아직 불러오는 중이면 undefined */
  dashboard: DashboardOverview | null | undefined
  /** 불러오기 오류 문구. 오류가 없으면 null */
  errorMessage: string | null
  /** 응답시간 산점도 */
  responsePoints: Feed<ResponsePoints>
  /** 실시간 5분 지표(응답 시간, QPS, TPS). 응답 시간과 트래픽 위젯의 기본 보기가 쓴다 */
  live: Feed<LiveSeries[]>
  /** 평균 실행 시간 상위 쿼리 */
  topQueries: Feed<TopQueries>
  /** 자원 카드 네 장. 수집 전이면 null, 아직 못 받았으면 undefined */
  resources: Feed<ResourceCard[]>
  database: DatabaseSummary | undefined
  schema: SchemaSnapshot | null | undefined
  /** 스키마 불러오기 오류 문구. 오류가 없으면 null */
  schemaErrorMessage: string | null
  erdMap: ErdMap | null | undefined
  /** DB 지도에서 테이블을 누르면 ERD 맵을 그 테이블로 연다 */
  onOpenTable: (table: string) => void
}

/** API 하나에서 받는 값 한 묶음. 위젯마다 API가 달라 한쪽이 실패해도 다른 쪽은 그대로 보인다 */
export interface Feed<T> {
  /** 수집 전이면 null, 아직 못 받았으면 undefined */
  data: T | null | undefined
  /** 한 번도 못 받고 실패했을 때 문구 */
  errorMessage: string | null
}

/**
 * [대시보드] 탭: 회색 바탕에 위젯을 격자로 채운 관제 화면.
 *
 * 왼쪽은 **어떤 DB인지**(DB 지도)와 **그 DB가 지금 어떤 상태인지**(자원 여섯 칸)를, 오른쪽은
 * **쿼리가 지금 빠른지**(응답시간과 트래픽)와 **느리면 어떤 쿼리 때문인지**(평균 실행 시간
 * Top 3)를 위에서 아래로 쌓는다. 왼쪽은 "서버", 오른쪽은 "쿼리"로 나뉘어서, 느려졌을 때
 * 자원 탓인지 쿼리 탓인지를 좌우로 견줘 보게 된다.
 *
 * 넓은 화면(lg 이상)은 스크롤 없이 화면 높이를 채우고, 좁은 화면은 한 열로 쌓아 스크롤한다.
 *
 * 위젯마다 부르는 API가 다르다. 한 API가 실패해도 탭 전체를 오류로 바꾸지 않고 **그 API를
 * 쓰는 위젯만** 문구를 띄운다.
 */
export function OverviewTab({
  databaseId,
  dashboard,
  errorMessage,
  responsePoints,
  live,
  topQueries,
  resources,
  database,
  schema,
  schemaErrorMessage,
  erdMap,
  onOpenTable,
}: OverviewTabProps) {
  if (databaseId === null) return <NoDatabaseMessage />

  const emptyMessage = errorMessage ?? (dashboard === null ? NOT_COLLECTED : '불러오는 중…')

  return (
    <div className="grid grid-cols-1 gap-3 bg-result-canvas p-3 lg:h-full lg:grid-cols-[4fr_6fr]">
      {/* 왼쪽: 어떤 DB이고 서버가 지금 어떤 상태인지 */}
      <div className="grid min-h-0 grid-cols-1 gap-3 lg:grid-rows-[minmax(0,13fr)_minmax(18rem,12fr)]">
        <DatabaseTile
          className="h-[36rem] sm:h-96 lg:h-auto"
          database={database}
          schema={schema}
          errorMessage={schemaErrorMessage}
          erdMap={erdMap}
          locks={dashboard?.lockWaits ?? null}
          onOpenTable={onOpenTable}
        />
        <div className="grid min-h-0 grid-cols-2 gap-3 lg:grid-rows-[auto_minmax(0,1fr)_minmax(0,1fr)]">
          {STAT_CARDS.map(({ label, from }) => {
            const stat = dashboard?.stats.find((item) => item.label === from)
            return (
              <ResourceStatTile
                key={label}
                label={label}
                value={stat?.value ?? '-'}
                unit={stat?.unit ?? ''}
                note={stat?.note ?? emptyMessage}
                compact
              />
            )
          })}
          {resourceCards(resources).map((card) => (
            <ResourceStatTile
              key={card.label}
              label={card.label}
              value={card.value}
              unit={card.unit}
              note={card.note}
              raised={card.raised}
              samples={card.samples}
              className="h-28 lg:h-auto"
            />
          ))}
        </div>
      </div>
      {/* 오른쪽: 쿼리가 지금 빠른지, 느리면 어떤 쿼리 때문인지 */}
      <div className="grid min-h-0 grid-cols-1 gap-3 lg:grid-rows-[minmax(0,480fr)_minmax(0,288fr)]">
        <ResponseTrafficTile
          className="h-[30rem] lg:h-auto"
          points={responsePoints.data}
          pointsError={responsePoints.errorMessage}
          traffic={dashboard?.traffic}
          measuredAt={dashboard?.measuredAt}
          live={live.data}
          liveError={live.errorMessage}
        />
        <TopQueryTile
          className="h-72 lg:h-auto"
          queries={topQueries.data === null ? null : topQueries.data?.queries}
          errorMessage={topQueries.errorMessage}
          runningNote={runningNote(dashboard)}
        />
      </div>
    </div>
  )
}

/** 자원 카드가 없을 때도 남겨 둘 이름과 순서 */
const RESOURCE_LABELS = ['CPU', '메모리', '디스크 읽기', 'DB 커넥션']

/**
 * 자원 카드 네 장. 아직 못 받았거나 실패해도 **칸과 이름은 남긴다.**
 * 빈 칸은 고장으로 보이므로 값 대신 이유를 적는다.
 */
function resourceCards(resources: Feed<ResourceCard[]>) {
  if (resources.data) return resources.data
  const note =
    resources.data === null
      ? '이 서버는 자원을 수집하지 않습니다'
      : (resources.errorMessage ?? '불러오는 중…')
  return RESOURCE_LABELS.map((label) => ({
    label,
    value: '-',
    unit: '',
    note,
    raised: false,
    samples: [],
  }))
}

/** Top 3 제목 줄 오른쪽의 경고. 지금 기준을 넘겨 돌고 있는 쿼리가 있을 때만 적는다 */
function runningNote(dashboard: DashboardOverview | null | undefined) {
  const stat = dashboard?.stats.find((item) => item.label === '슬로우 쿼리')
  const running = Number(stat?.value)
  if (!stat || !Number.isFinite(running) || running <= 0) return undefined
  return `슬로우 쿼리 ${running}건 실행 중 (1 s 이상)`
}
