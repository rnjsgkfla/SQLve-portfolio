import { lazy, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { isIntentRejection } from '@/api/analysis'
import { findDatabase } from '@/api/connectionAdapter'
import { formatEngine } from '@/constants/databaseEngines'
import { useDatabases } from '@/hooks/useDatabases'
import { useRunAnalysis } from '@/hooks/useRunAnalysis'
import { useAnalysisStore } from '@/stores/analysisStore'
import { useDatabaseStore } from '@/stores/databaseStore'
import { hasIntent, useSqlDraftStore } from '@/stores/sqlDraftStore'

import { AnalysisProgressDialog } from './analysisProgressDialog'
import { EditorFooter, type SyntaxStatus } from './editorFooter'
import { EditorToolbar } from './editorToolbar'
import { SqlLibraryDialog } from './sqlLibraryDialog'
import { checkSql, countLines, countTables, type SqlErrorMark } from './sqlCheck'
import { SqlSidePanel } from './sqlSidePanel'

// Monaco는 용량이 커서(수 MB) 이 화면에 들어올 때만 불러온다
const SqlEditor = lazy(() => import('./sqlEditor').then((m) => ({ default: m.SqlEditor })))

type CheckState =
  { kind: 'unchecked' } | { kind: 'passed' } | { kind: 'failed'; error: SqlErrorMark }

/** 이보다 빨리 끝나는 분석은 진행 창을 열지 않는다 (잠깐 떴다 사라지면 더 어지럽다) */
const PANEL_DELAY_MS = 1000

/** `value`가 `ms` 동안 계속 true였는지 */
function useHeldFor(value: boolean, ms: number) {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!value) return
    const timer = setTimeout(() => setHeld(true), ms)
    return () => {
      clearTimeout(timer)
      setHeld(false)
    }
  }, [value, ms])
  return held
}

/**
 * SQL 입력 화면 (와이어프레임 v7, #169). 흰 카드 하나에 제목 「새 SQL 분석」을 두고, 아래를 나눠
 * 왼쪽은 검색과 초기화 줄 / SQL 에디터 / 판정 기준 줄, 오른쪽 기둥(360px)은 의도 작성과
 * 문법 검사, 분석 실행을 둔다.
 *
 * 분석 실행은 SQL과 의도(필수, #202)가 채워지면 열린다. 버튼과 ⌘ ↵ 모두 검사를 먼저 돌리고 통과하면 이어서 실행한다
 * (가져온 쿼리는 검사 없이 바로). 분석이 도는 동안은 에디터를 잠그고, 화면을 덮는 진행 창(`AnalysisProgressDialog`)을 띄운다.
 * 작성 중인 값은 useSqlDraftStore에 두어 분석 결과 화면에서도 쓴다. 쿼리 이름(`queryName`)은 사용자가
 * 적지 않는다. 다른 화면이나 SQL 불러오기로 가져온 쿼리만 이름이 있고, 직접 쓴 SQL은 백엔드가 지어 준다.
 */
export function SqlInputPanel() {
  const {
    queryName,
    intent,
    sql,
    sqlRef,
    policyId,
    setIntent,
    setSql,
    setQueryName,
    setPolicyId,
    load,
    clear,
  } = useSqlDraftStore()
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [check, setCheck] = useState<CheckState>({ kind: 'unchecked' })
  const databaseId = useDatabaseStore((state) => state.selectedDatabaseId)
  const { data: databases } = useDatabases()
  const database = findDatabase(databases?.items ?? [], databaseId)
  const engineLabel = database ? formatEngine(database.engine, database.engineVersion) : null
  const setResult = useAnalysisStore((state) => state.setResult)
  const { run, isPending, start, cancel, dismiss } = useRunAnalysis()
  const waitedLong = useHeldFor(isPending, PANEL_DELAY_MS)
  // 진행 창에서 다시 시도하면 1초를 기다리지 않고 열어 둔다 (닫혔다 다시 열리지 않게)
  const [keepOpen, setKeepOpen] = useState(false)
  /*
    서버가 작성 의도를 거절했을 때(400 VALIDATION_FAILED, DBDP-Server#234) 그 이유와 그때의 의도.
    의도를 고치면(초기화, 다른 쿼리 가져오기 포함) 오류를 내린다. 따로 지우는 effect 없이 비교로 가린다
  */
  const [intentRejection, setIntentRejection] = useState<{
    intent: string
    message: string
  } | null>(null)
  const intentError = intentRejection?.intent === intent ? intentRejection.message : null
  const panelOpen = run !== null && (waitedLong || keepOpen || run.failure !== null)

  // 대시보드·ERD에서 가져온 쿼리는 참조(sqlRef)로 분석한다. 서버가 가진 문장으로 분석하므로 화면에서
  // 고치거나 검사하지 않는다. 평균 실행 시간 Top·산점도 쿼리는 $1이 남은 정규화 문장이라 더 그렇다
  const fromRef = sqlRef !== null
  const isEmpty = sql.trim() === '' && !fromRef
  const status: SyntaxStatus = isEmpty
    ? { kind: 'empty' }
    : fromRef
      ? { kind: 'imported' }
      : check.kind === 'failed'
        ? { kind: 'failed', line: check.error.line }
        : check

  /** 문법 검사. 통과하면 true */
  function runCheck() {
    const result = checkSql(sql)
    if (result.ok) {
      setCheck({ kind: 'passed' })
      toast.success('문법 검사 완료', { description: '고칠 부분이 없습니다.' })
      return true
    }
    setCheck({ kind: 'failed', error: result.error })
    toast.error('문법 오류 발견', { description: '밑줄 친 부분을 고친 뒤 다시 검사해 주세요.' })
    return false
  }

  function handleSqlChange(next: string) {
    // 읽기 전용이어도 값을 새로 넣으면 에디터가 변경을 알린다. 이때 참조를 버리지 않게 막는다
    if (fromRef) return
    setSql(next)
    // 통과한 뒤 고치면 다시 검사해야 한다. 오류 밑줄은 같은 쿼리를 고치는 동안 다시 검사할
    // 때까지 두고, 에디터를 다 비우면 새 쿼리로 보고 지운다.
    if (check.kind === 'passed' || next.trim() === '') setCheck({ kind: 'unchecked' })
    // 불러온 SQL을 다 지우고 새로 쓰면 더 이상 그 쿼리가 아니라 이름도 비운다 (백엔드가 새로 짓는다).
    // 일부만 고치면 이름을 남긴다. 값만 바꿔 돌리는 일이 흔하고, 서버는 이 이름을 보고서 제목으로만 쓴다
    if (next.trim() === '' && queryName !== '') setQueryName('')
  }

  /**
   * SQL 불러오기에서 고른 문장을 채운다. 값을 다 넣은 원문이라 직접 쓴 SQL처럼 고치고 검사한다.
   * 문장이 가려진 쿼리는 대시보드에서 가져온 쿼리처럼 참조(`sqlRef`)로 분석한다.
   * 의도 칸은 같은 화면에 있어, 불러오기 전에 적은 의도를 지우지 않는다
   */
  function handleLoad(draft: { queryName: string; sql: string; sqlRef: string | null }) {
    load(draft, { keepIntent: true })
    setCheck({ kind: 'unchecked' })
  }

  function handleClear() {
    clear()
    setCheck({ kind: 'unchecked' })
  }

  function handleRetry() {
    setKeepOpen(true)
    startRun()
  }

  function handleRun() {
    setKeepOpen(false)
    startRun()
  }

  function startRun() {
    // ⌘ ↵는 버튼을 거치지 않아, 의도가 비었으면 여기서도 막는다
    if (isEmpty || isPending) return
    if (!hasIntent(intent)) {
      toast.error('의도를 적어 주세요', { description: '의도를 적으면 분석할 수 있어요.' })
      return
    }
    if (!fromRef && !runCheck()) return
    start(
      { databaseId, queryName, sql, sqlRef, policyId, intent },
      {
        onSuccess: setResult,
        onRejected: (error) => {
          // 의도 검증 실패는 토스트 대신 의도 입력란 아래에 알린다
          if (isIntentRejection(error)) {
            setIntentRejection({ intent, message: error.message })
            return
          }
          toast.error('분석을 실행하지 못했습니다.', { description: error.message })
        },
        onCancelled: () => toast.success('분석을 취소했습니다.'),
        onCancelFailed: (error) =>
          toast.error('분석을 취소하지 못했습니다.', { description: error.message }),
      },
    )
  }

  return (
    <section
      aria-label="SQL 입력"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-line bg-white"
    >
      <div className="flex h-15 shrink-0 items-center border-b border-line px-6">
        <h1 className="text-xl leading-[30px] font-bold tracking-[-0.01em] text-result-ink">
          새 SQL 분석
        </h1>
      </div>
      {/*
       * 좁은 화면(lg 미만)에서는 옆에 세우면 둘 다 좁아져서 위아래로 쌓고, 쌓은 높이가 넘치면
       * 스크롤한다(바깥 section이 overflow-hidden이라 그냥 두면 잘린다).
       *
       * 왼쪽 칸에 `min-w-0`이 꼭 있어야 한다. 없으면 아래 줄의 줄바꿈 없는 내용이 칸을
       * 제 내용 너비까지 밀어내, 1280px에서 오른쪽 기둥이 통째로 화면 밖으로 나간다.
       */}
      <div className="grid min-h-0 flex-1 max-lg:overflow-y-auto lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 min-w-0 flex-col max-lg:min-h-80">
          <EditorToolbar
            name={queryName}
            onOpenLibrary={() => setLibraryOpen(true)}
            engineLabel={engineLabel}
            onClear={handleClear}
            clearDisabled={isEmpty && queryName === '' && intent === ''}
            disabled={isPending}
          />
          <div className="flex min-h-0 flex-1 flex-col">
            <Suspense fallback={<div className="min-h-0 flex-1" />}>
              <SqlEditor
                value={sql}
                onChange={handleSqlChange}
                errorMark={!fromRef && check.kind === 'failed' ? check.error : null}
                onRun={handleRun}
                readOnly={isPending || fromRef}
                readOnlyReason={
                  fromRef && !isPending
                    ? '가져온 쿼리는 서버에 있는 문장으로 분석해 고칠 수 없습니다. 직접 쓰려면 초기화를 누르세요.'
                    : undefined
                }
              />
            </Suspense>
          </div>
          <EditorFooter
            status={status}
            lineCount={countLines(sql)}
            tableCount={isEmpty ? null : countTables(sql)}
            policyId={policyId}
            onPolicyChange={setPolicyId}
          />
        </div>

        <div className="min-h-0 border-line bg-input-panel max-lg:border-t lg:border-l">
          <SqlSidePanel
            intent={intent}
            onIntentChange={setIntent}
            intentError={intentError}
            onCheck={runCheck}
            onRun={handleRun}
            isRunning={isPending}
            isEmpty={isEmpty}
            disabled={isPending}
            fromRef={fromRef}
          />
        </div>
      </div>
      {run && (
        <AnalysisProgressDialog
          run={run}
          open={panelOpen}
          onCancel={cancel}
          onEdit={dismiss}
          onRetry={handleRetry}
          editLabel={fromRef ? '닫기' : undefined}
        />
      )}
      <SqlLibraryDialog open={libraryOpen} onOpenChange={setLibraryOpen} onLoad={handleLoad} />
    </section>
  )
}
