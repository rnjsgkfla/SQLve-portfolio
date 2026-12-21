import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'
import type { ReactNode } from 'react'

import type { ConnectionTestResult as TestResult } from '@/api/types'

interface NoticeProps {
  icon: ReactNode
  children: ReactNode
}

function Notice({ icon, children }: NoticeProps) {
  return (
    <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground">
      {icon}
      <span>{children}</span>
    </p>
  )
}

interface ConnectionTestResultProps {
  result: TestResult
}

/**
 * 연결 테스트 결과: 성공 여부, 서버 버전, 읽기 전용 계정 경고, pg_stat_statements 안내.
 * 실패하면 오류 메시지만 보여 주고, 저장은 다이얼로그에서 막는다.
 */
export function ConnectionTestResult({ result }: ConnectionTestResultProps) {
  if (!result.success) {
    return (
      <div className="rounded-md bg-[#fef3f2] px-3.5 py-3" role="alert">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-state-bad">
          <XCircle className="size-4 shrink-0" aria-hidden />
          연결 실패
        </p>
        {result.message && (
          <p className="mt-1 pl-6 text-[13px] text-muted-foreground">{result.message}</p>
        )}
      </div>
    )
  }

  return (
    <div className="rounded-md bg-state-good-bg px-3.5 py-3" role="status">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-state-good-text">
        <CheckCircle2 className="size-4 shrink-0" aria-hidden />
        연결 성공
        {/* 응답은 숫자만 온다(예: 18.6). 이 화면은 PostgreSQL 전용이라 엔진 이름을 붙여 보여 준다 */}
        {result.serverVersion && (
          <span className="font-mono text-[13px] font-normal text-muted-foreground">
            PostgreSQL {result.serverVersion}
          </span>
        )}
      </p>
      {(result.readOnly === false || result.pgStatStatements === false) && (
        <div className="mt-1.5 flex flex-col gap-1 pl-6">
          {/* 분석에 쓰기 권한은 필요하지 않다 */}
          {result.readOnly === false && (
            <Notice
              icon={
                <AlertTriangle className="mt-px size-3.5 shrink-0 text-amber-600" aria-hidden />
              }
            >
              쓰기 권한이 있는 계정입니다. 읽기 전용 계정 사용을 권장합니다.
            </Notice>
          )}
          {result.pgStatStatements === false && (
            <Notice
              icon={<Info className="mt-px size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
            >
              pg_stat_statements를 쓰지 않아 모니터링 기능 일부가 제한됩니다.
            </Notice>
          )}
        </div>
      )}
    </div>
  )
}
