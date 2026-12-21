import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router'

import { TabMessage } from '@/components/dashboard/tabMessage'
import { resolveCandidateId, withCandidate } from '@/components/report/reportCandidateView'
import { CandidateTabs } from '@/components/report/reportCandidates'
import { ReportDecisionBar } from '@/components/report/reportDecisionBar'
import { isCanonicalScope, reportNumber, resolveScope } from '@/components/report/reportFormat'
import { ReportListLink, ReportNav } from '@/components/report/reportNav'
import { ReportPrint } from '@/components/report/reportPrint'
import { ReportBody } from '@/components/report/reportSections'
import { ReportSummary, ReportTitle } from '@/components/report/reportSummary'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { usePrinting } from '@/hooks/usePrinting'
import { useReport } from '@/hooks/useReports'

/**
 * 보고서 상세 (리포트 수정안 R6 후보 있음, R7 후보 없음).
 *
 * 본문은 Report Builder JSON이고, 요청·결정은 화면 아래에 붙는 바에서 한다. 바는 범위에 따라 바뀐다
 * (`mine`은 요청자 동작, `inbox`는 DBA의 결정). 범위는 목록에서 넘긴 `?scope=`를 따르되 역할이 볼 수 없는
 * 범위면 고친다. 주소에 범위가 없으면(알림 등에서 바로 들어옴) 내가 요청한 보고서는 `mine`, 아니면
 * 역할의 기본 범위다. 그래서 DBA가 직접 만든 보고서에 결정 버튼이 붙지 않는다(#101).
 * 인쇄(PDF 저장)할 때는 이 화면을 숨기고 A4 문서를 찍는다.
 */
export function ReportDetailPage() {
  const { reportId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const { data: user, isPending: userPending } = useCurrentUser()
  const { data: detail, isPending: detailPending, isError, error } = useReport(reportId)
  const isPending = userPending || detailPending
  const mine =
    detail !== undefined && user != null && detail.meta.requester?.employeeNo === user.employeeNo
  const scope = resolveScope(searchParams, user?.roleCode, mine ? 'mine' : undefined)

  // 주소를 실제로 보여 주는 범위로 맞춘다. 범위를 정할 수 있게 된 뒤(사용자·보고서를 받은 뒤)에만
  useEffect(() => {
    if (isPending || isCanonicalScope(searchParams, scope)) return
    const params = new URLSearchParams(searchParams)
    params.delete('view')
    params.set('scope', scope)
    setSearchParams(params, { replace: true })
  }, [isPending, searchParams, scope, setSearchParams])
  // 인쇄 파일 이름(문서 제목)에는 UUID가 아니라 화면에 보이는 번호를 쓴다
  const printedAt = usePrinting(
    detail ? `${reportNumber(detail.meta.displayNo)} ${detail.meta.title}` : null,
  )

  // 후보가 여러 개면 주소의 `?candidate=`로 보고 있는 후보를 남긴다 (새로고침·공유해도 같은 후보).
  // 목록에 없는 값이면 기본 후보로 바꿔, 후보 칸·본문·승인 요청이 같은 후보를 가리키게 한다
  const candidateId = detail ? resolveCandidateId(detail, searchParams.get('candidate')) : null
  function selectCandidate(id: string) {
    const params = new URLSearchParams(searchParams)
    params.set('candidate', id)
    setSearchParams(params, { replace: true })
  }

  if (isPending || isError) {
    return (
      <div className="mx-auto flex max-w-[1440px] flex-col gap-4">
        <div>{!userPending && <ReportListLink scope={scope} />}</div>
        <div className="h-60">
          <TabMessage>{isPending ? '보고서를 불러오는 중…' : error?.message}</TabMessage>
        </div>
      </div>
    )
  }

  const view = withCandidate(detail, candidateId)

  return (
    <>
      {/*
        회색 바탕 위에 흰 카드를 띄운다 (SQL 분석 결과 화면과 같다). 본문(`main`)의 여백(p-6)을 음수 여백으로
        덮어 화면 끝까지 회색으로 채운다. 내용이 짧아도 결정 바가 화면 맨 아래에 오도록 높이를 채운다
      */}
      <div className="-m-6 flex min-h-[calc(100svh-var(--spacing-header))] flex-col bg-result-canvas p-6 print:hidden">
        <ReportNav detail={detail} scope={scope} />
        <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col pt-7 pb-24">
          <ReportTitle detail={view} />
          <div className="mt-5 flex flex-col gap-4">
            <CandidateTabs detail={detail} selectedId={candidateId} onSelect={selectCandidate} />
            <ReportSummary detail={view} />
            <ReportBody detail={view} />
          </div>
        </div>
        {/*
          보고서가 바뀌면(이전·다음) 쓰던 메모·코멘트가 남지 않게 새로 그린다. 후보를 바꿔도 코멘트는 남긴다
          (후보를 비교하며 쓰던 코멘트를 잃지 않게)
        */}
        <ReportDecisionBar key={detail.meta.reportId} detail={view} scope={scope} />
      </div>
      {printedAt && <ReportPrint detail={view} printedAt={printedAt} />}
    </>
  )
}
