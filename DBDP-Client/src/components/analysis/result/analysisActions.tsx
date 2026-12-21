import { ArrowRightIcon, ChevronLeftIcon } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'

import type { AnalysisResult } from '@/api/types'
import { Button } from '@/components/ui/button'
import { toReportDetail } from '@/constants/routes'
import { useExportReport } from '@/hooks/useReports'
import { cn } from '@/lib/utils'
import { useAnalysisStore } from '@/stores/analysisStore'

import { ExportReportDialog } from './exportReportDialog'
import { RESULT_BUTTON, RESULT_PRIMARY_BUTTON } from './resultStyles'

interface AnalysisActionsProps {
  /** 보고서로 내보낼 분석 (id, 쿼리 이름, SQL) */
  result: Pick<AnalysisResult, 'id' | 'queryName' | 'sql' | 'sqlMasked' | 'verdict'>
  /** SQL 입력 화면으로 돌아간다. 상수를 가린 분석이면 고칠 수 없어 `다시 분석`으로 보인다 */
  onEditSql: () => void
}

/** 버튼 크기는 앱 공통(`size="xl"`)을 쓰고 글자와 바탕은 와이어프레임 v7에 맞춘다. 개선 필요와 정상 화면 모두 같다 */
const BUTTON_CLASS = RESULT_BUTTON
const PRIMARY_CLASS = RESULT_PRIMARY_BUTTON

/**
 * 화면 아래에 고정한 액션 줄. 결과 바탕(`ResultCanvas`)의 여백(p-6)을 음수 여백으로 덮어 가로 끝까지 채우고,
 * 같은 회색 바탕과 위쪽 선으로 아래로 지나가는 카드를 가린다
 */
const ACTION_BAR_CLASS =
  'sticky bottom-0 z-20 -mx-6 -mb-6 mt-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-2 border-t border-result-line bg-result-canvas px-6 py-4'

/**
 * 하단 액션: `SQL 수정`과 `보고서로 내보내기` 두 개.
 *
 * `보고서로 내보내기`는 보고서 제목을 받는 창(`ExportReportDialog`)을 먼저 띄운다(#218). 내보낸 뒤에는
 * 제목을 바꿀 수 없다.
 *
 * `보고서로 내보내기`는 판정과 관계없이 진한 주 버튼이다(와이어프레임 v7 `SQL 분석 - 개선 필요`,
 * `SQL 분석 - 정상`). 모서리는 두 화면 모두 디자인 시스템의 버튼 단계(radius/sm 8px)다. DBA 승인, 직접 튜닝 요청은
 * 보고서 화면에서 하므로 여기에 두지 않는다.
 *
 * 두 화면 모두 화면 아래에 고정해 스크롤 위치와 관계없이 바로 누를 수 있게 한다. 내용이 짧으면 결과 바탕 맨
 * 아래에 붙는다.
 */
export function AnalysisActions({ result, onEditSql }: AnalysisActionsProps) {
  const unnamed = useAnalysisStore((state) => state.unnamed)
  const navigate = useNavigate()
  const exportReport = useExportReport()
  // 이미 내보낸 분석이면 그 보고서 번호. 다시 만들지 않고 그 보고서로 보낸다
  const exportedReportId = useAnalysisStore((state) => state.exportedReports[result.id] ?? null)
  const markExported = useAnalysisStore((state) => state.markExported)

  // 프론트가 붙인 `이름 없는 쿼리 NN`은 제목으로 쓰지 않는다
  const [dialogOpen, setDialogOpen] = useState(false)

  /** 이미 내보낸 분석이면 그 보고서로 가고, 아니면 제목을 받는 창을 연다 */
  function handleExportClick() {
    if (exportedReportId) {
      void navigate(toReportDetail(exportedReportId, 'mine'))
      return
    }
    setDialogOpen(true)
  }

  /**
   * 보고서를 만들고 그 보고서로 간다. DBA 요청은 보고서 화면에서 한다.
   * 제목을 비우면 보내지 않아, 백엔드가 분석 요청 때의 제목이나 SQL 첫 줄을 쓴다.
   */
  function handleExport(title: string) {
    exportReport.mutate(
      { analysisId: result.id, title: title || undefined },
      {
        onSuccess: ({ reportId }) => {
          markExported(result.id, reportId)
          void navigate(toReportDetail(reportId, 'mine'))
        },
        onError: (error) =>
          toast.error('보고서를 만들지 못했습니다.', { description: error.message }),
      },
    )
  }

  return (
    <div className={ACTION_BAR_CLASS}>
      <Button
        variant="outline"
        size="xl"
        className={cn(BUTTON_CLASS, 'rounded-sm border-[#d5dbe3] text-result-body')}
        onClick={onEditSql}
      >
        <ChevronLeftIcon aria-hidden />
        {result.sqlMasked ? '다시 분석' : 'SQL 수정'}
      </Button>
      <Button
        size="xl"
        className={cn(BUTTON_CLASS, 'rounded-sm', PRIMARY_CLASS)}
        disabled={exportReport.isPending}
        onClick={handleExportClick}
      >
        {exportReport.isPending
          ? '보고서 만드는 중'
          : exportedReportId
            ? '보고서 보러 가기'
            : '보고서로 내보내기'}
        <ArrowRightIcon data-icon="inline-end" aria-hidden />
      </Button>
      <ExportReportDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        /*
          화면 이름(`261210_1`)은 이 브라우저가 센 번호라 사람이 다르면 겹친다. 제목으로 보내지
          않고 비워 두면 백엔드가 보고서 번호와 같은 그날 순번으로 `261210_3`처럼 짓는다
          (Server#251). 분석했다가 안 내보낸 건이 있으면 두 번호가 다를 수 있다
        */
        defaultTitle={unnamed ? '' : result.queryName}
        pending={exportReport.isPending}
        onSubmit={handleExport}
      />
    </div>
  )
}
