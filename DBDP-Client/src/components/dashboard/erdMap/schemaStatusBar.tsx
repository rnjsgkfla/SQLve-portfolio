import { RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { SchemaSnapshot } from '@/hooks/useSchema'
import { useSyncSchema } from '@/hooks/useSyncSchema'

import { formatKstDate } from './erdFormat'

interface SchemaStatusBarProps {
  /** 수집할 연결 id (= 고른 DB). 고른 DB가 없으면 null */
  connectionId: string | null
  /** 스키마 요약. 아직 수집하지 않았으면 null, 불러오는 중이면 undefined */
  snapshot: SchemaSnapshot | null | undefined
  /** 스키마 요약을 불러오지 못한 이유. 없으면 null */
  loadError: Error | null
  /** 맵에만 있어 이전 값을 그대로 둔 테이블 */
  missingInSchema: string[]
  /** 스키마에만 있고 맵에는 없는 테이블 */
  notInMap: string[]
  /** 수집이 끝났을 때. ERD 맵은 처음 들어왔을 때처럼 맵 전체 보기로 돌아간다 */
  onSynced?: () => void
}

/**
 * ERD 맵 카드 머리에 두는 스키마 수집 상태 줄 (2026-12-08, 전에는 맵 카드 위에 따로 있었다).
 * 왼쪽에 수집 날짜와 테이블 수, 오른쪽 끝에 `다시 수집`.
 *
 * ERD 맵의 테이블 행 수, 크기, 마지막 ANALYZE는 대상 DB에서 수집한 스키마에서 온다.
 * 한 번도 수집하지 않았으면(스키마 조회가 404) 맵은 등록 쿼리 기준 값만 보여 주므로,
 * 여기서 그 사실을 알리고 바로 수집할 수 있게 한다.
 */
export function SchemaStatusBar({
  connectionId,
  snapshot,
  loadError,
  missingInSchema,
  notInMap,
  onSynced,
}: SchemaStatusBarProps) {
  const sync = useSyncSchema(connectionId)

  const syncButton = (
    // ERD 맵 카드의 다른 버튼(확대기, 범례)과 같은 흰 바탕 테두리 버튼
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={sync.isPending}
      onClick={() => sync.mutate(undefined, { onSuccess: onSynced })}
      className="h-8 shrink-0 rounded-sm border-result-line text-xs font-medium text-result-body shadow-none hover:bg-result-tint"
    >
      <RefreshCw className={sync.isPending ? 'animate-spin' : undefined} aria-hidden />
      {sync.isPending ? '수집 중' : snapshot ? '다시 수집' : '스키마 수집'}
    </Button>
  )

  if (loadError) {
    return (
      <Row>
        <span className="text-destructive">{loadError.message}</span>
        {sync.isError && <span className="text-destructive">{sync.error.message}</span>}
        <span className="flex-1" />
        {/* 다시 수집하면 응답이 곧 새 요약이라 이 줄도 복구된다 */}
        {syncButton}
      </Row>
    )
  }
  // 불러오는 동안은 줄을 비워 둔다 (맵이 먼저 뜨고 이 줄 때문에 흔들리지 않게)
  if (snapshot === undefined) return <Row />

  if (snapshot === null) {
    return (
      <Row>
        <span>
          대상 DB 스키마를 아직 수집하지 않았습니다. 수집하면 테이블 행 수와 크기, 컬럼 정보를 실제
          값으로 보여 줍니다.
        </span>
        {sync.isError && <span className="text-destructive">{sync.error.message}</span>}
        <span className="flex-1" />
        {syncButton}
      </Row>
    )
  }

  return (
    <Row>
      <span className="font-mono text-result-sub">
        {/* 스냅샷 version은 몇 번째 수집인지 세는 번호라 DB 구조의 버전으로 읽히기 쉬워 적지 않는다 (2026-12-08) */}
        {formatKstDate(snapshot.collectedAt ?? null)} 수집 / 테이블 {snapshot.tableCount}개
      </span>
      {missingInSchema.length > 0 && (
        <span title={missingInSchema.join(', ')}>
          스키마에 없는 테이블 {missingInSchema.length}개는 이전 값입니다
        </span>
      )}
      {notInMap.length > 0 && (
        <span title={notInMap.join(', ')}>
          스키마에만 있는 테이블 {notInMap.length}개 (등록 쿼리에 없어 맵에서 뺌)
        </span>
      )}
      {sync.isError && <span className="text-destructive">{sync.error.message}</span>}
      <span className="flex-1" />
      {syncButton}
    </Row>
  )
}

function Row({ children }: { children?: React.ReactNode }) {
  return (
    <div
      aria-label="스키마 수집 상태"
      className="flex min-h-8 w-full flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-result-muted"
    >
      {children}
    </div>
  )
}
