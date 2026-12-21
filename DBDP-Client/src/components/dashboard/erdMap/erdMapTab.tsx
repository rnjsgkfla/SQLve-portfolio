import { useMemo, useState } from 'react'

import type { ErdMap } from '@/api/types'
import { NoDatabaseMessage, TabMessage } from '@/components/dashboard/tabMessage'
import { useErdMap } from '@/hooks/useErdMap'
import { useSchema } from '@/hooks/useSchema'
import { useTableDetail } from '@/hooks/useTableDetail'
import { useTableDetails } from '@/hooks/useTableDetails'
import { useTableInsights } from '@/hooks/useTableInsights'

import { ErdBottleneckMap } from './erdBottleneckMap'
import { emptyErdMap, mergeSchemaIntoErdMap, withSchemaTables } from './erdSchemaMerge'
import { forgetErdViewportsFor } from './erdViewport'
import { SchemaStatusBar } from './schemaStatusBar'
import { SelectedTablePanel } from './selectedTablePanel'

/** 처음 열었을 때 고를 테이블: 슬로우 시간을 가장 많이 차지한 테이블 */
function defaultTableId(map: ErdMap) {
  const top = [...map.nodes].sort((a, b) => b.slowTimeSec - a.slowTimeSec)[0]
  return top?.id ?? null
}

interface ErdMapTabProps {
  databaseId: string | null
  /** 처음 고를 테이블. 맵에 없으면 기본 테이블을 고른다 */
  initialTableId?: string | null
}

/**
 * [ERD 맵] 탭: 맵 데이터와 실제 스키마를 불러와 ERD 맵과 선택한 테이블 패널을 나란히 둔다.
 *
 * 데이터 출처가 둘이다.
 * - 병목 지표(슬로우 쿼리, 조인 오차, 패턴): 등록 쿼리의 실행계획을 모은 맵 API
 * - 테이블 행 수·크기·ANALYZE 시각·구조: 대상 DB에서 수집한 스키마 API
 *
 * 스키마는 없어도 맵은 보여 준다(수집 전일 수 있다). 상태 줄에서 수집할 수 있다.
 */
export function ErdMapTab({ databaseId, initialTableId = null }: ErdMapTabProps) {
  const { data: map, isPending, isError, error } = useErdMap(databaseId)
  const schema = useSchema(databaseId)
  /*
    사용자가 **직접 고른** 테이블 (DB 지도에서 눌러 넘어왔거나 맵에서 누름).
    고르면 맵이 그 테이블과 이웃만 남기고 그 테이블의 컬럼을 펼친다.
    맵 빈 바탕을 누르면 풀린다(null → 맵 전체). 고르기 전에는 슬로우 시간이 가장 큰 테이블을
    오른쪽 패널에 보여 주되, 맵은 전체를 보여 준다.
  */
  const [pickedTableId, setPickedTableId] = useState<string | null>(initialTableId)
  /*
    스키마를 다시 수집한 횟수. 수집하면 테이블과 배치가 바뀌므로, 맵을 새로 만들어 처음 들어왔을
    때처럼 맵 전체 보기로 돌아간다. 고른 테이블과 확대해 보던 자리도 푼다(남겨 두면 바뀐 배치에서
    엉뚱한 곳을 비춘다)
  */
  const [syncCount, setSyncCount] = useState(0)
  function handleSynced() {
    setPickedTableId(null)
    if (databaseId) forgetErdViewportsFor(databaseId)
    setSyncCount((count) => count + 1)
  }

  /*
    맵 데이터에 실제 스키마 값을 덮어쓴다. 결과를 기억해 두는 이유:
    아래 맵은 이 객체가 바뀌면 테이블 배치를 다시 계산하고 보던 화면을 다시 맞춘다.
    렌더마다 새로 만들면(상세가 하나씩 도착할 때마다 렌더된다) 확대해 보던 자리가 풀린다.
  */
  const merged = useMemo(() => {
    // 등록 쿼리가 없어 맵 API가 비어도, 스키마가 있으면 스키마만으로 ERD를 그린다
    const base = map ?? (databaseId && schema.data?.tables?.length ? emptyErdMap(databaseId) : null)
    if (!base) return null
    const result = mergeSchemaIntoErdMap(base, schema.data)
    // 스키마의 모든 테이블을 그리므로 "맵에 없는 테이블"은 없다
    return { ...result, map: result.map, notInMap: [] }
  }, [map, schema.data, databaseId])

  // 맵에 없는 테이블을 골랐으면(주소에 남은 옛 이름 등) 고르지 않은 것으로 본다
  const focusTableId =
    merged &&
    pickedTableId &&
    (merged.map.nodes.some((table) => table.id === pickedTableId) ||
      schema.data?.tables?.some((table) => table.name === pickedTableId))
      ? pickedTableId
      : null
  const selectedId =
    merged && (focusTableId ?? defaultTableId(merged.map) ?? schema.data?.tables?.[0]?.name ?? null)
  // 오른쪽 패널이 보여 주는 고른 테이블의 구조.
  // 스키마를 수집하지 않았으면 어차피 404라 요청하지 않는다
  const tableDetail = useTableDetail(databaseId, schema.data === null ? null : (selectedId ?? null))
  // 오른쪽 패널의 운영 지표(최근 24시간, 운영 연결). 스키마와 상관없이 서버 표본으로 만든다(#200)
  const tableInsights = useTableInsights(databaseId, selectedId ?? null)
  /*
    맵에 그리는 테이블들의 구조. 상자 안 컬럼과 인덱스 배지에 쓴다.
    맵은 3차(컬럼)와 고른 테이블의 자리를 컬럼 수만큼 잡으므로 배치하기 전에 모두 필요하다.
    위 `useTableDetail`과 쿼리 키가 같아 고른 테이블은 두 번 받지 않는다.
  */
  const mapTableNames = useMemo(
    () =>
      schema.data === null
        ? []
        : [
            ...new Set([
              ...(merged?.map.nodes.map((table) => table.id) ?? []),
              ...(schema.data?.tables?.flatMap((table) => (table.name ? [table.name] : [])) ?? []),
            ]),
          ],
    [merged, schema.data],
  )
  const tableDetails = useTableDetails(databaseId, mapTableNames)
  /*
    FK는 테이블 상세에만 있어서, 상세를 다 받은 뒤에 FK 선을 한 번에 더한다.
    하나씩 도착할 때마다 더하면 선이 바뀔 때마다 배치를 다시 하게 된다 (배치도 상세를 기다린다)
  */
  const detailsForEdges = tableDetails.settled ? tableDetails.byName : null
  const drawnMap = useMemo(
    () =>
      merged && detailsForEdges
        ? withSchemaTables(merged.map, schema.data, detailsForEdges)
        : (merged?.map ?? null),
    [merged, schema.data, detailsForEdges],
  )

  const statusBar = (
    <SchemaStatusBar
      connectionId={databaseId}
      snapshot={schema.isPending ? undefined : (schema.data ?? null)}
      loadError={schema.error}
      missingInSchema={merged?.missingInSchema ?? []}
      notInMap={merged?.notInMap ?? []}
      onSynced={handleSynced}
    />
  )

  if (databaseId === null) return <NoDatabaseMessage />
  if (isPending) return <TabMessage>ERD 맵을 불러오는 중…</TabMessage>
  if (isError) return <TabMessage>{error.message}</TabMessage>
  if (merged === null || drawnMap === null) {
    // 스키마를 불러오는 중이면 기다린다 (등록 쿼리가 없는 DB는 스키마로만 그린다)
    if (schema.isPending) return <TabMessage>ERD 맵을 불러오는 중…</TabMessage>
    return (
      <div className="flex flex-col gap-2">
        {statusBar}
        <TabMessage>
          {schema.isError
            ? schema.error.message
            : schema.data === null
              ? '스키마를 수집하지 않아 ERD 맵을 그릴 수 없습니다. 스키마를 수집하면 테이블과 관계가 그려집니다.'
              : '수집한 스키마에 테이블이 없습니다. 대상 DB를 확인하고 다시 수집해 주세요.'}
        </TabMessage>
      </div>
    )
  }

  const selected = drawnMap.nodes.find((table) => table.id === selectedId) ?? null

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* 패널 폭 320px. 맵에 폭을 더 주려고 Figma 시안(400px)보다 줄였다(2026-12-08). 지표 세 칸은 이 폭에서도 한 줄에 들어간다 */}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_320px] grid-rows-[minmax(0,1fr)] gap-3">
        <ErdBottleneckMap
          key={syncCount}
          map={drawnMap}
          // 스키마 수집 상태와 다시 수집은 맵 카드 머리에 둔다 (페이지 제목과 카드 사이에 따로 떠 있지 않게)
          toolbar={statusBar}
          selectedTableId={selectedId}
          focusTableId={focusTableId}
          onSelectTable={setPickedTableId}
          onClearSelection={() => setPickedTableId(null)}
          details={tableDetails.byName}
          detailsReady={tableDetails.settled}
          // 탭을 옮겼다 와도 확대해 보던 자리로 돌아가게, DB 단위로 그 자리를 기억한다
          viewKey={databaseId}
        />
        <SelectedTablePanel
          table={selected}
          insights={tableInsights.data}
          insightsError={tableInsights.error?.message ?? null}
          // 스키마를 수집하지 않았으면 상세도 없다 (null → 패널이 수집 안내를 보여 준다)
          schema={
            schema.data === null ? null : tableDetail.isPending ? undefined : tableDetail.data
          }
          // 못 불러왔을 때 "불러오는 중…"에 머물지 않도록 이유를 넘긴다
          schemaError={tableDetail.error?.message ?? null}
        />
      </div>
    </div>
  )
}
