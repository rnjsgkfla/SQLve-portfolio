import { ChevronUp } from 'lucide-react'
import './reportDecisionBar.css'

import { type ReactNode, useEffect, useId, useState } from 'react'
import { toast } from 'sonner'

import type { ReportDecisionChoice, ReportDetail, ReportScope } from '@/api/report'
import { ACTION_BUTTON, PRIMARY_BUTTON } from '@/components/common/cardStyles'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { fetchAnalysisSource } from '@/api/analysis'
import { useOpenAnalysis } from '@/hooks/useOpenAnalysis'
import { useCancelRequest, useDecideReport, useRequestReport } from '@/hooks/useReports'
import { cn } from '@/lib/utils'

import {
  CHOICE_LABELS,
  formatShortDateTime,
  isWaiting,
  lastDecision,
  originalSql,
  personLabel,
  SYSTEM_EMPLOYEE_NO,
} from './reportFormat'
import { candidateLabelOf, candidateVerified, reportCandidates } from './reportCandidateView'
import { ReportStatus } from './reportStatus'

/**
 * 화면 아래에 붙는 요청·결정 바 (리포트 수정안 "하단 바, 결정 전후 상태").
 *
 * 개발자는 요청 전이면 메모와 요청 버튼, 요청 뒤에는 상태와 DBA 코멘트를 본다. DBA는 요청 메모를 보고
 * 결정한다. 요청·결정은 보고서 단위로 저장한다(후보가 없으면 `approval_target`이 null이라서).
 */

/** 바의 버튼과 입력칸. 공통 `Button`(`size="xl"`)과 `Input`을 쓰고, 높이를 서로 맞춘다 */
const BUTTON = ACTION_BUTTON
const INPUT = 'h-12 flex-1 bg-white px-3.5 text-[13px] md:text-[13px]'

/** 반려는 서비스 위험 색의 아웃라인 버튼으로 표시한다. */
const REJECT_BUTTON =
  'border-result-bad bg-white text-result-bad-text hover:bg-result-bad-bg hover:text-result-bad-text focus-visible:border-result-bad focus-visible:ring-result-bad/20'

function notifyError(error: Error) {
  toast.error(error.message)
}

/** 바의 왼쪽 제목과 안내 */
function BarTitle({ title, hint, invalid }: { title: string; hint: string; invalid?: boolean }) {
  return (
    <div className="shrink-0">
      <p className="text-[13px] font-bold text-result-ink">{title}</p>
      <p
        role={invalid ? 'alert' : undefined}
        className={cn('text-xs', invalid ? 'text-result-bad-text' : 'text-result-label')}
      >
        {hint}
      </p>
    </div>
  )
}

/** 요청 메모 줄. 요청한 뒤에는 결정이 끝나도 계속 보인다 */
function MemoRow({ detail, scope }: { detail: ReportDetail; scope: ReportScope }) {
  const { meta } = detail
  if (!meta.requestedAt) return null
  // 개발자가 메모를 쓰지 않았으면 자기 화면에서는 줄을 비워 두지 않는다
  if (!meta.requestMemo && scope === 'mine') return null
  // 자동 감지 보고서는 사람이 쓴 요청이 아니라 메모가 생길 일이 없다(#138 리뷰)
  if (!meta.requestMemo && meta.requester?.employeeNo === SYSTEM_EMPLOYEE_NO) return null
  return (
    <div className="flex items-center gap-3 border-b border-line pb-2.5 text-[13px]">
      <span className="shrink-0 text-result-label">
        {scope === 'mine' ? '내 요청 메모' : `${personLabel(meta.requester)} 요청 메모`}
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 break-words',
          meta.requestMemo ? 'font-medium text-result-ink' : 'text-result-label',
        )}
      >
        {meta.requestMemo ?? '메모 없음'}
      </span>
      <span className="shrink-0 font-mono text-xs text-result-label">
        {formatShortDateTime(meta.requestedAt)}
      </span>
    </div>
  )
}

/** 개발자, 요청 전: 메모(선택)와 요청 버튼 */
function RequestForm({ detail }: { detail: ReportDetail }) {
  const { meta, report } = detail
  const hasCandidate = report.rewrite.candidate !== null
  // 후보를 고르지 않고 보고서째 보내고 DBA가 고른다(DBDP-Server #260). 대표 후보가 검증을 통과하지
  // 못했어도 검증된 다른 후보가 있으면 서버가 승인 대기로 받는다
  const candidates = detail.candidates ?? []
  const many = candidates.length > 1
  const verified = (report.approval_target?.verified ?? false) || candidates.some(candidateVerified)
  const approvalRequest = hasCandidate && verified
  const [memo, setMemo] = useState('')
  const request = useRequestReport(meta.reportId)

  return (
    <div className="flex flex-wrap items-center gap-3">
      <BarTitle
        title={approvalRequest ? 'DBA 승인 요청' : 'DBA 튜닝 요청'}
        hint={
          approvalRequest
            ? many
              ? `후보 ${candidates.length}개를 함께 보내고 DBA가 고름`
              : '검증을 통과한 후보만 요청 가능'
            : hasCandidate
              ? '후보 검증이 끝나지 않아 튜닝 대기로 올라감'
              : 'DBA 보고서에 튜닝 대기로 올라감'
        }
      />
      <Input
        value={memo}
        onChange={(event) => setMemo(event.target.value)}
        aria-label="요청 메모 (선택)"
        placeholder={`요청 메모 (선택)  예: ${
          approvalRequest ? '배치 시간대 피해서 적용 부탁드립니다' : '월말 정산 배치 전에 봐 주세요'
        }`}
        className={INPUT}
      />
      <Button
        size="xl"
        className={cn(BUTTON, PRIMARY_BUTTON)}
        disabled={request.isPending}
        onClick={() =>
          request.mutate(
            { memo },
            { onSuccess: () => toast.success('DBA에게 요청했습니다.'), onError: notifyError },
          )
        }
      >
        {request.isPending ? '요청 중' : approvalRequest ? '승인 요청' : '튜닝 요청'}
      </Button>
    </div>
  )
}

const CHOICES: Record<'candidate' | 'none', ReportDecisionChoice[]> = {
  candidate: ['HOLD', 'REJECT', 'APPROVE'],
  none: ['HOLD', 'NO_ACTION', 'START_TUNING'],
}
/** 코멘트가 꼭 있어야 하는 결정. 왜 안 하는지 개발자가 알아야 한다 */
const COMMENT_REQUIRED: ReportDecisionChoice[] = ['HOLD', 'REJECT', 'NO_ACTION']

/**
 * 결정을 누르면 무슨 일이 생기는지. 승인은 "DBA가 채택했다"는 기록이고 운영 DB에는 적용하지 않는다
 * (백엔드 결정 API 명세). 결정은 되돌릴 수 없어서 확정 전에 이 문장을 보여 준다.
 */
const CONSEQUENCE: Record<ReportDecisionChoice, string> = {
  APPROVE: '채택으로 기록합니다. 운영 DB에는 적용되지 않습니다',
  REJECT: '반려로 기록하고 코멘트를 요청자에게 보여 줍니다',
  HOLD: '보류로 기록하고 코멘트를 요청자에게 보여 줍니다',
  NO_ACTION: '조치 불필요로 기록하고 코멘트를 요청자에게 보여 줍니다',
  START_TUNING: '튜닝 시작으로 기록합니다. SQL은 DBA가 직접 고칩니다',
}
const DONE: Record<ReportDecisionChoice, string> = {
  APPROVE: '승인했습니다.',
  REJECT: '반려했습니다.',
  HOLD: '보류했습니다.',
  NO_ACTION: '조치 불필요로 결정했습니다.',
  START_TUNING: '튜닝 시작으로 결정했습니다.',
}

/**
 * DBA, 결정 전: 코멘트와 보류 / 반려 / 승인 (후보 없으면 보류 / 조치 불필요 / 튜닝 시작).
 * 결정 버튼을 누르면 바로 저장하지 않고, 결과 안내와 함께 확정을 한 번 더 받는다.
 */
function DecisionForm({
  detail,
  onLockChange,
}: {
  detail: ReportDetail
  onLockChange: (locked: boolean) => void
}) {
  const { meta, report } = detail
  const commentId = useId()
  const approvalRequest = meta.status === 'PENDING'
  const [comment, setComment] = useState('')
  const [missingComment, setMissingComment] = useState(false)
  /** 확정을 기다리는 결정 */
  const [confirming, setConfirming] = useState<ReportDecisionChoice | null>(null)
  useEffect(() => {
    onLockChange(missingComment || confirming !== null)
  }, [missingComment, confirming, onLockChange])
  const decide = useDecideReport(meta.reportId)
  const choices = CHOICES[approvalRequest ? 'candidate' : 'none']
  const required = approvalRequest
    ? '보류하거나 반려할 때는'
    : '보류하거나 조치 불필요로 결정할 때는'
  /** 보고 있는 후보. 후보가 여러 개인 보고서에서만 있다 */
  const viewing = detail.viewing
  const candidateName = viewing?.label ?? '후보 A'
  // 검증을 통과하지 못한 후보는 승인할 수 없다. 후보가 하나뿐인 보고서는 요청 때 이미 걸렀다
  const approvable = !viewing || (report.approval_target?.verified ?? false)

  function choose(choice: ReportDecisionChoice) {
    if (COMMENT_REQUIRED.includes(choice) && !comment.trim()) {
      setMissingComment(true)
      return
    }
    // 코멘트 없이 반려를 눌렀다가 승인으로 바꾼 경우, 앞의 안내가 남지 않게 지운다
    setMissingComment(false)
    setConfirming(choice)
  }

  function submit(choice: ReportDecisionChoice) {
    decide.mutate(
      {
        choice,
        comment,
        reportVersion: meta.reportVersion,
        targetHash: report.approval_target?.target_hash ?? null,
        ...(viewing ? { candidateId: viewing.candidateId } : {}),
      },
      {
        onSuccess: () =>
          toast.success(
            choice === 'APPROVE' && viewing ? `${candidateName}를 승인했습니다.` : DONE[choice],
          ),
        onError: (error) => {
          setConfirming(null)
          notifyError(error)
        },
      },
    )
  }

  if (confirming) {
    const label = CHOICE_LABELS[confirming]
    return (
      <div
        role="group"
        aria-label={`${label} 확정`}
        className="flex flex-wrap items-center gap-x-4 gap-y-2"
        onKeyDown={(event) => {
          if (event.key === 'Escape') setConfirming(null)
        }}
      >
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-result-ink">
            {confirming === 'APPROVE' && viewing
              ? `${candidateName}를 승인할까요?`
              : `${label}할까요?`}
          </p>
          <p className="text-[13px] text-result-label">
            {CONSEQUENCE[confirming]}. 되돌릴 수 없습니다.
            {comment.trim() && (
              <span className="ml-2 text-result-ink">코멘트: {comment.trim()}</span>
            )}
          </p>
        </div>
        <div className="flex gap-3">
          <Button
            size="xl"
            variant="outline"
            className={BUTTON}
            disabled={decide.isPending}
            onClick={() => setConfirming(null)}
          >
            돌아가기
          </Button>
          <Button
            size="xl"
            autoFocus
            className={cn(BUTTON, confirming === 'REJECT' ? REJECT_BUTTON : PRIMARY_BUTTON)}
            disabled={decide.isPending}
            onClick={() => submit(confirming)}
          >
            {decide.isPending ? '저장 중' : `${label} 확정`}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {approvalRequest && !approvable && (
        <p className="text-xs text-result-label">결과 동일이 확인되지 않아 승인할 수 없어요</p>
      )}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <label htmlFor={commentId} className="text-[13px] font-medium text-result-body">
            검토 코멘트
          </label>
          <p id={`${commentId}-hint`} className="text-xs text-result-label">
            {required} 코멘트를 남겨 주세요
          </p>
        </div>
        <Textarea
          id={commentId}
          value={comment}
          onChange={(event) => {
            setComment(event.target.value)
            setMissingComment(false)
          }}
          aria-invalid={missingComment}
          aria-describedby={`${commentId}-hint${missingComment ? ` ${commentId}-error` : ''}`}
          rows={3}
          placeholder={
            meta.requester?.employeeNo === SYSTEM_EMPLOYEE_NO
              ? '결정 사유를 입력해 주세요'
              : '검토 결과와 결정 사유를 요청자에게 남겨 주세요'
          }
          className="max-h-40 min-h-20 resize-y bg-white px-3.5 py-2.5 text-base leading-5 md:text-[13px]"
        />
        {missingComment && (
          <p id={`${commentId}-error`} role="alert" className="text-xs text-result-bad-text">
            {required} 이유를 남겨 주세요
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        {choices.map((choice, index) => (
          <Button
            size="xl"
            key={choice}
            variant={index === choices.length - 1 ? 'default' : 'outline'}
            className={cn(
              BUTTON,
              index === choices.length - 1 && PRIMARY_BUTTON,
              choice === 'REJECT' && REJECT_BUTTON,
            )}
            disabled={decide.isPending || (choice === 'APPROVE' && !approvable)}
            onClick={() => choose(choice)}
          >
            {choice === 'APPROVE' && viewing ? `${candidateName} 승인` : CHOICE_LABELS[choice]}
          </Button>
        ))}
      </div>
    </div>
  )
}

/**
 * 결정을 기다리거나 끝난 상태 한 줄.
 * 상태 이름은 제목 옆에 이미 있다. 덧붙일 내용이 따로 있는 줄은 `hideStatus`로 상태를 되풀이하지 않는다.
 */
function StatusRow({
  detail,
  text,
  hideStatus = false,
  children,
}: {
  detail: ReportDetail
  text: ReactNode
  hideStatus?: boolean
  children?: ReactNode
}) {
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
      {!hideStatus && <ReportStatus status={detail.meta.status} />}
      <div className="flex min-w-0 flex-1 flex-wrap gap-x-4">{text}</div>
      {children}
    </div>
  )
}

/**
 * 개발자, 결정 대기 중: 내가 쓴 요청 메모와 요청 취소를 한 줄에 둔다.
 * 상태(승인 대기)는 제목 옆 상태 바에 있어 여기서 되풀이하지 않는다. 메모가 없을 때만 상태 문구를 적는다.
 */
function WaitingRow({ detail }: { detail: ReportDetail }) {
  const { meta, report } = detail
  const cancel = useCancelRequest(meta.reportId)
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
      {meta.requestMemo ? (
        <>
          <span className="shrink-0 text-result-label">내 요청 메모</span>
          <span className="min-w-0 flex-1 font-medium break-words text-result-ink">
            {meta.requestMemo}
          </span>
        </>
      ) : (
        <span className="min-w-0 flex-1 font-medium text-result-ink">
          {report.rewrite.candidate ? 'DBA가 검토 중' : 'DBA가 확인 중'}
        </span>
      )}
      {meta.requestedAt && (
        <span className="shrink-0 font-mono text-xs text-result-label">
          {formatShortDateTime(meta.requestedAt)}
        </span>
      )}
      <Button
        variant="outline"
        className="h-9 px-4 text-[13px]"
        disabled={cancel.isPending}
        onClick={() =>
          cancel.mutate(
            {},
            { onSuccess: () => toast.success('요청을 취소했습니다.'), onError: notifyError },
          )
        }
      >
        {cancel.isPending ? '취소 중' : '요청 취소'}
      </Button>
    </div>
  )
}

/**
 * 이력 줄의 결정 이름. 후보가 여러 개인 보고서에서 승인한 줄은 어느 후보인지 붙인다 (`후보 B 승인`).
 * 승인한 후보 ID는 DBDP-Server #260 뒤의 이력에만 있다
 */
function approvedCandidate(detail: ReportDetail, item: ReportDetail['decisions'][number]) {
  return item.choice === 'APPROVE' && reportCandidates(detail).length > 0
    ? candidateLabelOf(detail, item.candidateId)
    : null
}

function approvedLabel(detail: ReportDetail, item: ReportDetail['decisions'][number]) {
  const name = approvedCandidate(detail, item)
  return name ? `${name} ${CHOICE_LABELS[item.choice]}` : CHOICE_LABELS[item.choice]
}

/** 요청부터 결정까지 지난 기록 */
function History({ detail }: { detail: ReportDetail }) {
  return (
    <ol
      aria-label="결정 이력"
      className="flex max-h-48 flex-col overflow-y-auto border-b border-line pb-2 text-[13px]"
    >
      {detail.decisions.map((item) => (
        <li key={`${item.decidedAt}-${item.choice}`} className="flex gap-4 py-1.5">
          <span className="w-24 shrink-0 font-medium text-result-ink">
            {approvedLabel(detail, item)}
          </span>
          <span className="w-28 shrink-0 text-result-label">{personLabel(item.actor)}</span>
          <span className="min-w-0 flex-1 break-words text-result-ink">
            {item.comment ??
              (item.choice === 'REQUEST'
                ? '메모 없음'
                : item.choice === 'CANCEL'
                  ? ''
                  : '코멘트 없음')}
          </span>
          <span className="shrink-0 font-mono text-xs text-result-label">
            {formatShortDateTime(item.decidedAt)}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** 결정이 끝난 뒤: 결정, 코멘트, 시각, 결정 이력. 개발자에게는 다음 할 일 버튼 */
function DecidedRow({
  detail,
  scope,
  historyOpen,
  onToggleHistory,
}: {
  detail: ReportDetail
  scope: ReportScope
  historyOpen: boolean
  onToggleHistory: () => void
}) {
  const { meta, report, decisions } = detail
  const openAnalysis = useOpenAnalysis()
  const [opening, setOpening] = useState(false)
  const decided = lastDecision(decisions)

  /**
   * 보고서의 SQL은 상수를 가렸을 수 있어 그대로 다시 분석할 수 없다. 원래 분석에서 원문이나 참조를
   * 가져온다. 분석 번호가 없으면 보고서의 SQL을 쓴다
   */
  async function handleAgain() {
    const sql = originalSql(report)
    if (!meta.analysisId) {
      openAnalysis({ sql, sqlRef: null }, meta.title)
      return
    }
    setOpening(true)
    const source = await fetchAnalysisSource(meta.analysisId, sql)
    if (source.databaseId === undefined) {
      // 어느 DB의 분석인지 모르면 열지 않는다. 고른 DB로 열면 화면에 보이는 DB와 참조가 가리키는
      // DB가 달라져, 보이는 것과 다른 DB에서 분석하거나 참조를 찾지 못한다
      setOpening(false)
      toast.error('원래 분석을 불러오지 못했습니다.', {
        description: '어느 DB에서 실행한 분석인지 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
      })
      return
    }
    if (source.databaseId === null) {
      if (source.sqlRef !== null) {
        setOpening(false)
        toast.error('다시 분석할 수 없습니다.', {
          description: '이 분석을 실행한 DB 연결을 찾을 수 없습니다. 연결이 지워졌을 수 있습니다.',
        })
        return
      }
      // 내가 쓴 원문. 연결이 없으면 지금 고른 DB로 열고, 실행할지는 입력 화면에서 정한다
      openAnalysis(source, meta.title)
      return
    }
    // 그 분석의 DB를 골라 연다. 참조는 그 DB에서만 찾을 수 있고, 화면에도 그 DB가 보인다
    openAnalysis(source, meta.title, source.databaseId)
  }

  // 다시 재거나 다른 후보를 찾는 일은 SQL 분석에서 한다. SQL과 이름을 채워서 연다
  const again =
    scope !== 'mine'
      ? null
      : meta.status === 'HOLD'
        ? { label: '재측정 후 다시 요청', primary: true }
        : meta.status === 'REJECTED' || meta.status === 'NO_ACTION'
          ? { label: '다시 분석', primary: false }
          : null

  return (
    <StatusRow
      detail={detail}
      text={
        decided && (
          <>
            {approvedCandidate(detail, decided) && (
              <span className="font-medium text-result-ink">{approvedLabel(detail, decided)}</span>
            )}
            <span className="text-result-label">{personLabel(decided.actor)}</span>
            <span className="min-w-0 font-medium break-words text-result-ink">
              {decided.comment ?? '코멘트 없음'}
            </span>
          </>
        )
      }
    >
      {decided && (
        <span className="font-mono text-xs text-result-label">
          {formatShortDateTime(decided.decidedAt)}
        </span>
      )}
      <button
        type="button"
        aria-expanded={historyOpen}
        onClick={onToggleHistory}
        className="text-result-label hover:text-result-ink hover:underline"
      >
        결정 이력
      </button>
      {again && (
        <Button
          size="xl"
          variant={again.primary ? 'default' : 'outline'}
          className={cn(BUTTON, again.primary && PRIMARY_BUTTON)}
          disabled={opening}
          onClick={() => void handleAgain()}
        >
          {again.label}
        </Button>
      )}
    </StatusRow>
  )
}

/** 입력 상태를 유지한 채 결정 영역만 접는다. 오류와 최종 확인 중에는 펼침을 유지한다. */
function DecisionPanel({ detail }: { detail: ReportDetail }) {
  const [expanded, setExpanded] = useState(true)
  const [locked, setLocked] = useState(false)
  const panelId = useId()
  const title =
    detail.meta.status === 'PENDING'
      ? `${detail.viewing?.label ?? '후보 A'} 결정`
      : '튜닝 요청 결정'
  const open = expanded || locked
  return (
    <div>
      <button
        type="button"
        aria-label={open ? '결정 영역 접기' : '검토 및 결정 펼치기'}
        aria-expanded={open}
        aria-controls={panelId}
        disabled={locked}
        onClick={() => setExpanded(!open)}
        className="group absolute -top-5 left-1/2 flex h-5 w-16 -translate-x-1/2 items-center justify-center rounded-t-lg border border-b-0 border-result-line bg-white transition-colors after:absolute after:-inset-x-2 after:-inset-y-1 hover:bg-result-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-default"
      >
        <span
          aria-hidden
          className="h-[3px] w-6 rounded-full bg-result-faint transition-colors group-hover:bg-result-label group-disabled:bg-result-line"
        />
      </button>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <p className="text-[13px] font-bold text-result-ink">{title}</p>
          {!open && (
            <p className="text-xs text-result-label">
              {detail.meta.status === 'PENDING'
                ? '보류 / 반려 / 승인'
                : '보류 / 조치 불필요 / 튜닝 시작'}
            </p>
          )}
        </div>
        {!open && (
          <Button
            variant="outline"
            size="sm"
            aria-controls={panelId}
            aria-expanded={false}
            onClick={() => setExpanded(true)}
            className="border-result-line bg-white text-result-body"
          >
            검토 및 결정
            <ChevronUp aria-hidden className="size-3.5" />
          </Button>
        )}
      </div>
      <div
        id={panelId}
        className="report-decision-disclosure"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="report-decision-disclosure-inner">
          <div className="space-y-3 pt-3">
            <MemoRow detail={detail} scope="inbox" />
            <DecisionForm detail={detail} onLockChange={setLocked} />
          </div>
        </div>
      </div>
    </div>
  )
}

export function ReportDecisionBar({ detail, scope }: { detail: ReportDetail; scope: ReportScope }) {
  const [historyOpen, setHistoryOpen] = useState(false)
  const { status } = detail.meta

  let content: ReactNode
  // 개발자의 대기 줄은 요청 메모를 그 줄 안에 적는다
  let waitingMine = false
  if (status === 'DRAFT') {
    content =
      scope === 'mine' ? (
        <RequestForm detail={detail} />
      ) : (
        <StatusRow
          detail={detail}
          text={<span className="text-result-label">개발자가 아직 요청하지 않음</span>}
        />
      )
  } else if (isWaiting(status)) {
    waitingMine = scope === 'mine'
    content = scope === 'mine' ? <WaitingRow detail={detail} /> : <DecisionPanel detail={detail} />
  } else {
    content = (
      <DecidedRow
        detail={detail}
        scope={scope}
        historyOpen={historyOpen}
        onToggleHistory={() => setHistoryOpen((open) => !open)}
      />
    )
  }

  return (
    // 본문을 끝까지 내리지 않아도 결정할 수 있게 화면 아래에 붙인다. PDF에는 넣지 않는다
    <section
      aria-label={scope === 'inbox' ? 'DBA 결정' : 'DBA 요청'}
      className={cn(
        'sticky bottom-0 z-20 -mx-6 -mb-6 border-t border-result-line bg-white px-6 print:hidden',
        waitingMine ? 'py-2.5' : 'py-3.5',
      )}
    >
      <div className="mx-auto flex max-w-[1440px] flex-col gap-3">
        {historyOpen && <History detail={detail} />}
        {!waitingMine && !(scope === 'inbox' && isWaiting(status)) && (
          <MemoRow detail={detail} scope={scope} />
        )}
        {content}
      </div>
    </section>
  )
}
