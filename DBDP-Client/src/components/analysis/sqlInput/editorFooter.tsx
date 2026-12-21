import { CheckIcon, CircleAlertIcon, LockIcon } from 'lucide-react'

import { PolicySelect } from './policySelect'

/** 문법 검사 상태 */
export type SyntaxStatus =
  | { kind: 'empty' }
  | { kind: 'unchecked' }
  | { kind: 'passed' }
  | { kind: 'failed'; line: number }
  /** 대시보드·ERD에서 가져온 쿼리. 서버가 가진 문장으로 분석해 화면에서 검사하지 않는다 */
  | { kind: 'imported' }

interface EditorFooterProps {
  status: SyntaxStatus
  lineCount: number
  /** 셀 수 없으면 null (표시하지 않음) */
  tableCount: number | null
  policyId: string
  onPolicyChange: (policyId: string) => void
}

function StatusLabel({ status }: { status: SyntaxStatus }) {
  switch (status.kind) {
    case 'empty':
      return <span>입력 대기</span>
    case 'unchecked':
      return <span>문법 검사 전</span>
    case 'imported':
      return (
        <>
          <LockIcon className="size-3.5" aria-hidden />
          <span title="직접 쓰려면 초기화를 누르세요.">가져온 쿼리라 읽기 전용</span>
        </>
      )
    case 'passed':
      return (
        <>
          <CheckIcon className="size-3.5 text-state-good-text" aria-hidden />
          문법 검사 통과
        </>
      )
    case 'failed':
      return (
        <>
          <CircleAlertIcon className="size-3.5 fill-red-600 text-white" aria-hidden />
          <span className="text-red-600">{status.line}행에서 검사 멈춤</span>
        </>
      )
  }
}

/**
 * 에디터 아래 줄: 문법 검사 결과, 줄 / 테이블 수, 판정 기준(PolicySelect).
 * 분석 실행 버튼은 오른쪽 기둥(`SqlSidePanel`)에 있다.
 */
export function EditorFooter({
  status,
  lineCount,
  tableCount,
  policyId,
  onPolicyChange,
}: EditorFooterProps) {
  return (
    <div className="flex h-15 min-w-0 shrink-0 items-center justify-between gap-4 border-t border-line bg-input-panel px-6">
      <div className="flex shrink-0 items-center gap-4.5 text-xs whitespace-nowrap text-result-sub">
        <span className="flex items-center gap-1.5 font-medium" role="status" aria-live="polite">
          <StatusLabel status={status} />
        </span>
        <span className="font-mono">
          {lineCount}줄{tableCount ? ` / ${tableCount}개 테이블` : ''}
        </span>
      </div>

      {/* `min-w-0`이 없으면 판정 기준이 줄을 밀어 오른쪽 기둥을 화면 밖으로 밀어낸다 */}
      <div className="flex min-w-0 items-center">
        <PolicySelect value={policyId} onChange={onPolicyChange} />
      </div>
    </div>
  )
}
