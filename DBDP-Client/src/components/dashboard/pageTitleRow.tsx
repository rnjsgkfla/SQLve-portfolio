import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { useNavigate } from 'react-router'

import { RESULT_BUTTON, RESULT_PRIMARY_BUTTON } from '@/components/analysis/result/resultStyles'
import { InfoTooltip } from '@/components/common/infoTooltip'
import { Button } from '@/components/ui/button'
import { ROUTES } from '@/constants/routes'
import { cn } from '@/lib/utils'
import { useSqlDraftStore } from '@/stores/sqlDraftStore'

interface PageTitleRowProps {
  /** 화면 제목 (예: 대시보드, ERD 맵) */
  title: string
  /** 제목 옆 ⓘ에 마우스를 올리면 보이는 설명 (예: tpcds / PostgreSQL 18 / 최근 24시간 …) */
  meta?: string
  /** 제목 옆에 붙는 실시간 상태 */
  status?: ReactNode
  /** 바탕색. 페이지 바탕이 회색이면(ERD 맵) 같은 색을 줘서 붙어 있는 제목 줄이 떠 보이지 않게 한다 */
  className?: string
  /** 제목 옆 ⓘ 아이콘과 설명 상자 모양 (ERD 맵은 SQL 입력 화면과 같은 v7 툴팁) */
  info?: { align?: 'start' | 'center' | 'end'; iconClassName?: string; contentClassName?: string }
  /**
   * `SQL 분석하기` 버튼 모양. `result`면 SQL 분석 결과 화면의 `보고서로 내보내기`와 같은 버튼이다
   * (앱 공통 `size="xl"`, 진한 회색 바탕, 모서리 10px). ERD 맵이 쓴다
   */
  buttonTone?: 'default' | 'result'
}

/**
 * 대시보드와 ERD 맵의 제목 줄: 제목과 ⓘ 설명, `SQL 분석하기` 버튼.
 *
 * 화면이 낮아 페이지가 스크롤될 때도 `SQL 분석하기`는 늘 손에 닿아야 해서, 헤더 바로 아래에
 * 붙여 둔다(`sticky`). 헤더가 이미 위에 붙어 있으므로 그 높이(`--spacing-header`)만큼 내려서 멈춘다.
 * 뒤로 본문이 비쳐 보이지 않게 배경을 칠하고, main의 위쪽 여백(py-6)만큼 위아래로 늘려 덮는다.
 */
export function PageTitleRow({
  title,
  meta,
  status,
  className,
  info,
  buttonTone = 'default',
}: PageTitleRowProps) {
  const navigate = useNavigate()
  const clearDraft = useSqlDraftStore((state) => state.clear)

  function handleAnalyze() {
    // 제목 줄의 SQL 분석하기는 빈 입력으로 연다
    clearDraft()
    void navigate(ROUTES.ANALYSIS)
  }

  return (
    <div
      className={cn(
        'sticky top-header z-20 -mx-6 -mt-6 flex flex-wrap items-center justify-between gap-3 bg-background px-6 py-2',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{title}</h1>
        {/* 기간·측정 기준 설명은 늘 읽을 내용이 아니라 ⓘ 안에 둔다 */}
        {meta && (
          <InfoTooltip
            label={`${title} 설명`}
            align={info?.align}
            className={info?.iconClassName}
            contentClassName={info?.contentClassName}
          >
            {meta}
          </InfoTooltip>
        )}
        {status}
      </div>
      <Button
        onClick={handleAnalyze}
        size={buttonTone === 'result' ? 'xl' : 'default'}
        className={
          buttonTone === 'result'
            ? cn(RESULT_BUTTON, RESULT_PRIMARY_BUTTON, 'rounded-sm')
            : 'h-9 rounded-sm px-4 text-[19px]'
        }
      >
        SQL 분석하기
        <ArrowRight data-icon="inline-end" aria-hidden />
      </Button>
    </div>
  )
}
