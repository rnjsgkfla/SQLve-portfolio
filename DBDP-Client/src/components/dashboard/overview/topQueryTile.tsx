import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import type { TopQuery } from '@/api/types'
import { Button } from '@/components/ui/button'
import { useOpenAnalysis } from '@/hooks/useOpenAnalysis'
import { queryStatementOptions, useQueryNames } from '@/hooks/useQueryMetrics'
import { cn } from '@/lib/utils'
import { useDatabaseStore } from '@/stores/databaseStore'

import { toQuerySource } from './queryAnalysis'
import { tableOf } from './queryTable'
import { Tile, TileMessage } from './tile'

interface TopQueryTileProps {
  /** 수집 전이면 null, 아직 못 받았으면 undefined */
  queries: TopQuery[] | null | undefined
  /** 불러오기 오류 문구. 오류가 없으면 null */
  errorMessage: string | null
  /** 오른쪽 위 경고 (예: 슬로우 쿼리 2건 실행 중 (1 s 이상)). 없으면 비운다 */
  runningNote?: string
  className?: string
}

/**
 * 평균 실행 시간 Top 3.
 *
 * **지금 실행 중인 쿼리가 아니라 최근 1시간 집계다.** 지금 오래 걸리고 있는 쿼리 수는 제목 줄
 * 오른쪽에 한 줄로만 적는다. 둘을 같은 목록에 섞으면 "평균 512 ms인 쿼리"와 "지금 3분째 돌고
 * 있는 쿼리"가 같은 종류로 읽힌다. 그래서 그 문구는 빨간 글자 대신 회색 글자에 빨간 점만 붙인다.
 *
 * 한 행은 토스 TDS ListRow 구조를 따른다.
 * - 가운데: 무슨 쿼리인지 알아보는 JPA식 이름(제목)과 SQL 한 줄(설명). 이름은 쿼리 불러오기 목록과 같은
 *   이름이라(서비스 쿼리 목록, #196) 개발자가 자기 Repository 메서드로 바로 알아본다. 이름을 못 받은
 *   쿼리만 테이블 이름으로 대신한다
 * - 오른쪽: 평균(큰 값, 슬로우 기준에 따라 색)과 최대·호출 수(작은 보조 값). 세로 구분선으로 SQL과 떼어 놓는다
 * - 끝: 공통 버튼(`Button` brand-soft)으로 분석을 연다. 상수가 가려진 쿼리도 열고, 분석 화면에서 값을 넣게 한다
 *
 * 이름은 `/queries/top` 응답에 없어 줄마다 문장 조회를 부른다(`useQueryNames`, 캐시). "분석" 버튼도
 * 같은 캐시를 쓰므로 이름을 받은 쿼리는 다시 묻지 않는다.
 *
 * 테이블 이름도 응답에 없어 쿼리문에서 뽑는다(`tableOf`). 목록용 `query`는 80자에서 잘려 있어
 * (`WITH ... AS ( SELECT ...`처럼) `FROM`이 잘려 나가면 이름을 찾지 못하므로, 참조가 있는 쿼리는
 * 전체 문장(`maskedSql`)에서 먼저 찾는다.
 */
export function TopQueryTile({ queries, errorMessage, runningNote, className }: TopQueryTileProps) {
  const openAnalysis = useOpenAnalysis()
  const databaseId = useDatabaseStore((state) => state.selectedDatabaseId)
  const queryClient = useQueryClient()
  const names = useQueryNames(databaseId, queries?.map((query) => query.queryId) ?? [])
  /** 문장을 받아 오는 중인 쿼리. 그동안 그 버튼을 막는다 */
  const [opening, setOpening] = useState<string | null>(null)

  /**
   * 분석 화면을 연다. 문장 조회 API로 JPA식 이름과 전체 문장을 받는다.
   * - 참조가 있는 쿼리: 지금처럼 참조로 넘기고, 이름만 받아 쿼리 이름에 채운다
   * - 참조가 없는 쿼리(상수가 $n): 받은 전체 문장을 고칠 수 있는 SQL로 채워, 사용자가 값을 넣고 분석한다
   * - 받지 못하면 목록의 문장으로 채운다. 목록 문장은 80자에서 잘려 있을 수 있어 알린다
   */
  async function analyze(query: TopQuery, key: string) {
    const ready = toQuerySource(query)
    setOpening(key)
    const statement =
      databaseId === null
        ? null
        : await queryClient
            .fetchQuery(queryStatementOptions(databaseId, query.queryId))
            .catch(() => null)
    setOpening(null)

    const name = statement?.name ?? ''
    if (ready) {
      openAnalysis(ready, name)
      return
    }
    if (statement) {
      if (statement.truncated) {
        toast.warning('저장된 문장이 500자에서 잘려 있습니다. 분석 전에 문장 끝을 확인하세요')
      }
      openAnalysis(
        {
          sql: statement.sqlRef ? statement.maskedSql : (statement.sql ?? statement.maskedSql),
          sqlRef: statement.sqlRef,
        },
        name,
      )
      return
    }
    toast.warning('전체 문장을 찾지 못해 목록의 문장으로 채웠습니다. 잘린 부분이 있는지 확인하세요')
    openAnalysis({ sql: query.maskedSql || query.query, sqlRef: null })
  }

  return (
    <Tile
      title="평균 실행 시간 Top 3"
      tag="최근 1시간"
      className={className}
      aside={
        runningNote && (
          <span className="flex items-center gap-1.5 text-result-label">
            <span
              aria-hidden
              className="size-1.5 animate-blink-slow rounded-full bg-result-bad motion-reduce:animate-none"
            />
            {runningNote}
          </span>
        )
      }
    >
      {!queries || queries.length === 0 ? (
        <TileMessage error={Boolean(errorMessage) && queries === undefined}>
          {queries === null
            ? '수집한 지표가 아직 없습니다'
            : queries
              ? '표본에 잡힌 쿼리가 없습니다'
              : (errorMessage ?? '불러오는 중…')}
        </TileMessage>
      ) : (
        // 세 행이 카드 높이를 나눠 갖는다. 남는 공간이 목록 아래에 몰리지 않게 한다.
        // 호버 배경이 글자보다 좌우로 넓게 깔리도록 목록을 양옆으로 넓힌다. 목록이 스크롤 상자라
        // 행에 음수 여백을 주면 잘린다.
        // 열 폭은 목록이 정하고 세 행이 같이 쓴다(subgrid). 행마다 정하면 수치 길이에 따라 세로
        // 구분선 위치가 행마다 어긋난다. 첫 열은 행의 왼쪽 여백(0.5rem)까지 포함한 폭이다
        <ol className="-mx-2 grid min-h-0 flex-1 auto-rows-[minmax(min-content,1fr)] grid-cols-[1.5rem_minmax(0,1fr)_auto_auto] gap-x-4 overflow-auto">
          {queries.map((query, index) => {
            const needsValues = query.sqlRef == null
            // 전체 문장이 있으면 그쪽에서 찾는다. 목록 문장은 80자에서 잘려 FROM이 없을 수 있다
            const table = tableOf(query.maskedSql || query.query)
            const name = names.get(query.queryId)
            const key = `${query.queryId}-${query.user}`
            return (
              // 구분선은 행 테두리가 아니라 따로 그린 선이다. 행의 둥근 모서리(호버 배경)를 따라 휘지 않고,
              // 글자 폭에 맞춰 곧게 그어진다
              <li
                key={key}
                className="relative col-span-full grid grid-cols-subgrid items-center rounded-sm px-2 py-3 transition-colors before:absolute before:inset-x-2 before:top-0 before:border-t before:border-result-line first:before:hidden hover:bg-result-tint hover:before:opacity-0 short:py-2 [&:hover+li]:before:opacity-0"
              >
                <span className="font-mono text-xs text-result-muted">{index + 1}</span>
                <div className="min-w-0">
                  <p
                    className="truncate font-mono text-sm leading-6 font-semibold text-result-ink"
                    title={name && table ? `${name} · ${table}` : undefined}
                  >
                    {name ?? table ?? '-'}
                  </p>
                  {/* 한 줄만 보여 준다. 어느 쿼리를 분석할지는 테이블 이름과 평균으로 고르고,
                      전체 문장은 마우스를 올리거나 분석 화면에서 본다 */}
                  <p
                    className="truncate font-mono text-xs leading-5 text-result-label"
                    title={query.query}
                  >
                    {query.query}
                  </p>
                </div>
                {/* 구분선은 행 높이를 다 채우고, 수치는 그 안에서 세로 가운데에 둔다 */}
                <div className="flex flex-col justify-center self-stretch border-l border-result-line pl-4 text-right">
                  <p
                    className={cn(
                      'font-mono text-lg leading-6 font-semibold',
                      AVG_TONE[toneOf(query.avgMs)],
                    )}
                  >
                    {formatMs(query.avgMs)}
                    {toneOf(query.avgMs) !== 'normal' && (
                      <span className="sr-only">
                        {toneOf(query.avgMs) === 'slow'
                          ? ', 슬로우 기준 넘음'
                          : ', 슬로우 기준에 가까움'}
                      </span>
                    )}
                  </p>
                  <p className="text-xs leading-5 whitespace-nowrap text-result-label">
                    최대 <span className="font-mono">{formatMs(query.maxMs)}</span> /{' '}
                    <span className="font-mono">{query.calls.toLocaleString('ko-KR')}</span>회
                  </p>
                </div>
                <Button
                  type="button"
                  variant="brand-soft"
                  size="sm"
                  title={needsValues ? NEEDS_VALUES : undefined}
                  disabled={opening === key}
                  aria-busy={opening === key}
                  onClick={() => void analyze(query, key)}
                  className="rounded-sm text-xs font-medium active:not-aria-[haspopup]:translate-y-0 active:not-aria-[haspopup]:scale-[0.97]"
                >
                  분석
                </Button>
              </li>
            )
          })}
        </ol>
      )}
    </Tile>
  )
}

/** 상수가 가려진 쿼리의 분석 버튼 설명. 눌러도 되고, 분석 화면에서 값을 넣어야 한다는 것만 알린다 */
const NEEDS_VALUES = '상수가 $1처럼 가려진 쿼리입니다. 분석 화면에서 실제 값을 넣어 분석하세요'

/**
 * 슬로우 쿼리 기준. 제목 줄의 "실행 중" 문구(overviewTab `runningNote`)와 같은 1 s다.
 * 평균이 기준을 넘으면 빨강, 기준의 절반을 넘으면 주황 글자로 둔다. 둘 다 흰 바탕 4.5:1 이상인 글자용 토큰이다
 */
const SLOW_MS = 1000

type AvgTone = 'normal' | 'near' | 'slow'

const AVG_TONE: Record<AvgTone, string> = {
  normal: 'text-result-ink',
  near: 'text-state-warn',
  slow: 'text-result-bad-text',
}

function toneOf(avgMs: number): AvgTone {
  if (avgMs >= SLOW_MS) return 'slow'
  if (avgMs >= SLOW_MS / 2) return 'near'
  return 'normal'
}

/** 목록 안에서는 자리 수가 들쭉날쭉하면 읽기 어려워 정수 ms로 맞춘다 */
function formatMs(value: number) {
  return `${Math.round(value).toLocaleString('ko-KR')} ms`
}
