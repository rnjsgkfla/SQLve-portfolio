import { ServiceActions } from '@/components/databaseSelect/serviceActions'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'

import { isSelectableDatabase } from '@/api/connectionAdapter'
import type { DatabaseSummary } from '@/api/types'
import { ConnectDatabaseDialog } from '@/components/databaseSelect/connectDatabaseDialog'
import { ConnectRequestButton } from '@/components/databaseSelect/connectRequestButton'
import { DatabaseCard } from '@/components/databaseSelect/databaseCard'
import { DatabaseSearch } from '@/components/databaseSelect/databaseSearch'
import {
  EngineFilter,
  type EngineCounts,
  type EngineFilterValue,
} from '@/components/databaseSelect/engineFilter'
import { AppHeader } from '@/components/layout/appHeader'
import { ROUTES } from '@/constants/routes'
import { withDatabase } from '@/hooks/useDatabaseParam'
import { useDatabases } from '@/hooks/useDatabases'
import { isMockMode } from '@/lib/env'
import { useDatabaseStore } from '@/stores/databaseStore'

/** 엔진 탭과 검색어로 거른다. 검색은 연결 이름·DB 이름·설명을 본다(서버 `q`와 같은 범위) */
function matches(database: DatabaseSummary, engine: EngineFilterValue, keyword: string) {
  if (engine !== 'ALL' && database.engine !== engine) return false
  const trimmed = keyword.trim().toLowerCase()
  if (!trimmed) return true
  return [database.name, database.serviceName, database.description].some((text) =>
    text.toLowerCase().includes(trimmed),
  )
}

/** 분석 대상 DB 선택 화면. 로그인 다음에 처음 보는 화면이라 공통 레이아웃(AppLayout)을 쓰지 않는다. */
export function DatabaseSelectPage() {
  const navigate = useNavigate()
  const selectDatabase = useDatabaseStore((state) => state.selectDatabase)
  const { data, isPending, isError, error } = useDatabases()

  const [engine, setEngine] = useState<EngineFilterValue>('ALL')
  const [keyword, setKeyword] = useState('')
  const [connectOpen, setConnectOpen] = useState(false)

  const databases = useMemo(() => data?.items ?? [], [data])
  // 탭에 보이는 개수는 서버가 센 값이다(필터·검색을 적용하기 전 전체 기준)
  const counts: EngineCounts = useMemo(
    () => ({
      ALL: data?.counts.all ?? 0,
      POSTGRESQL: data?.counts.POSTGRESQL ?? 0,
      MYSQL: data?.counts.MYSQL ?? 0,
      MARIADB: data?.counts.MARIADB ?? 0,
    }),
    [data],
  )
  const visible = useMemo(
    () => databases.filter((database) => matches(database, engine, keyword)),
    [databases, engine, keyword],
  )

  function handleSelect(database: DatabaseSummary) {
    // 카드에서도 막지만, 접속 테스트가 실패한 DB로는 대시보드에 들어가지 않는다
    if (!isSelectableDatabase(database.status)) return
    selectDatabase(database.id)
    // 주소에 남겨 두면 새로고침해도 고른 DB가 유지된다
    void navigate(withDatabase(ROUTES.DASHBOARD, database.id))
  }

  return (
    <div className="min-h-svh bg-[#f4f5f7] text-[#191f28]">
      <AppHeader title="서비스 선택" />
      <main className="mx-auto w-full max-w-[1280px] px-14 pt-10 pb-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[28px] leading-[1.35] font-bold tracking-[-0.025em]">
              어떤 서비스를 살펴볼까요?
            </h1>
            <p className="mt-2 text-[15px] tracking-[-0.01em] text-[#4e5968]">
              연결한 DB 계정으로 접근할 수 있는 데이터베이스만 보입니다.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <EngineFilter value={engine} counts={counts} onChange={setEngine} />
            <DatabaseSearch value={keyword} onChange={setKeyword} />
            <ConnectRequestButton onRequest={() => setConnectOpen(true)} />
          </div>
        </div>

        <div className="mt-7">
          {isPending ? (
            <p className="py-20 text-center text-sm text-[#6b7684]">
              데이터베이스 목록을 불러오는 중입니다
            </p>
          ) : isError ? (
            <p className="py-20 text-center text-sm text-destructive" role="alert">
              {error.message}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((database) => (
                <DatabaseCard
                  key={database.id}
                  database={database}
                  onSelect={handleSelect}
                  actions={<ServiceActions database={database} />}
                />
              ))}
            </div>
          )}

          {!isPending && !isError && visible.length === 0 && (
            <p className="mt-2 text-sm text-[#6b7684]">조건에 맞는 데이터베이스가 없습니다.</p>
          )}
        </div>

        {/* 실제 API를 붙이면 보이지 않는다 */}
        {isMockMode && (
          <p className="mt-12 text-[10px] text-muted-foreground/80">
            MSW 목 데이터입니다. 실제 `GET /api/services` 응답과 같은 모습입니다
          </p>
        )}
      </main>

      <ConnectDatabaseDialog open={connectOpen} onOpenChange={setConnectOpen} />
    </div>
  )
}
