import { useEffect, useMemo, useState, type Ref } from 'react'

import { fetchAnalysisPlan } from '@/api/analysis'
import type { PlanView } from '@/api/analysisAdapter'
import { spanSqlLinks } from '@/lib/planSqlLinks'
import type { AnalysisCandidate, AnalysisResult, PlanSqlLink } from '@/api/types'
import { formatExecTime } from '@/components/analysis/analysisFormat'
import { NodeDetailPanel } from '@/components/analysis/plan/nodeDetailPanel'
import { primaryNode } from '@/components/analysis/plan/planLayout'
import { PlanTree } from '@/components/analysis/plan/planTree'
import { SqlCodeViewer } from '@/components/analysis/plan/sqlCodeViewer'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import { RESULT_CARD, RESULT_CARD_TITLE, SEGMENTED, SEGMENT_TRIGGER } from './resultStyles'

type PlanTab = 'original' | 'candidate'
const PLAN_TABS: readonly PlanTab[] = ['original', 'candidate']

/**
 * 원본 계획 노드에 SQL 위치가 하나도 없으면(위치 연결 전에 만든 분석) 저장된 계획을 다시 읽어 노드별 위치를
 * 복구한다. SQL 재실행은 하지 않는다. 복구할 것이 없거나 못 읽으면 빈 맵이다.
 * 원본 노드는 이미 같은 SQL로 AST 연결을 해 봤으므로, 다시 받은 계획에 백엔드 위치(`sqlSpans`)가 없으면
 * AST로 다시 찾지 않는다.
 */
function useRecoveredSqlLinks(result: AnalysisResult) {
  const missingLinks =
    result.plan.length > 0 && result.plan.every((item) => item.sqlLinks.length === 0)
  const [source, setSource] = useState<{ id: string; plan: PlanView | null } | null>(null)
  useEffect(() => {
    if (!missingLinks) return
    let cancelled = false
    void fetchAnalysisPlan(result.id)
      .then((saved) => {
        if (!cancelled) setSource({ id: result.id, plan: saved })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [result.id, missingLinks])
  return useMemo(
    () =>
      source?.id === result.id && source.plan?.root
        ? (spanSqlLinks(source.plan.root, result.sql) ?? new Map<number, PlanSqlLink[]>())
        : new Map<number, PlanSqlLink[]>(),
    [source, result.id, result.sql],
  )
}

interface PlanComparisonProps {
  result: AnalysisResult
  /** 고른 후보. 후보가 없으면 null */
  candidate: AnalysisCandidate | null
  /** 실행계획에서 고른 노드 id. 고르기 전이면 null */
  pickedNodeId: string | null
  onSelectNode: (nodeId: string) => void
  /** 노드를 고르면 이 카드 위쪽으로 스크롤한다 */
  ref?: Ref<HTMLElement>
}

/**
 * 실행계획 및 SQL 비교 (와이어프레임 v7 `03 · 실행계획과 SQL 상세 비교`).
 *
 * 위에 실행계획, 아래 왼쪽에 고른 노드, 오른쪽에 원본과 후보의 SQL 비교를 둔다. 노드를 고르면 SQL 비교에서
 * 그 노드가 나온 줄을 두른다. 고르기 전에는 우선 확인 1번 노드를 보여 준다.
 *
 * 후보가 있으면 `원본 / 후보 A` 탭을 둔다. 후보 탭은 백엔드가 그 후보의 실측 계획을 줬을 때
 * (`planAvailable`)만 연다. 원본 노드는 원본 SQL 줄(왼쪽), 후보 노드는 개선 SQL 줄(오른쪽)에 두른다.
 */
export function PlanComparison({
  result,
  candidate,
  pickedNodeId,
  onSelectNode,
  ref,
}: PlanComparisonProps) {
  const candidatePlan = candidate?.plan?.length ? candidate.plan : null
  const [pickedTab, setTab] = useState<PlanTab>('original')
  const tab = candidatePlan ? pickedTab : 'original'
  const plan = tab === 'candidate' && candidatePlan ? candidatePlan : result.plan
  const estimated = tab === 'original' && result.planKind === 'estimated'
  const recoveredLinks = useRecoveredSqlLinks(result)
  // 고르기 전에는 백엔드가 고른 병목 노드(`slowestNodeId`), 없으면 우선 확인 1번 노드를 보여 준다
  const selectedNode =
    plan.find((item) => item.id === pickedNodeId) ??
    (tab === 'original' ? plan.find((item) => item.id === result.slowestNodeId) : undefined) ??
    primaryNode(plan)
  const node =
    selectedNode && tab === 'original' && recoveredLinks.has(Number(selectedNode.id))
      ? { ...selectedNode, sqlLinks: recoveredLinks.get(Number(selectedNode.id))! }
      : selectedNode
  // 선택한 노드 카드에서 누른 SQL 위치. 같은 위치를 다시 눌러도 옮겨 가도록 순번을 함께 둔다
  const [focus, setFocus] = useState<{ nodeId: string; line: number; seq: number } | null>(null)

  if (!node) return null

  // 탭이 바뀌면 같은 id라도 다른 노드라 탭과 함께 묶는다
  const focusKey = `${tab}:${node.id}`
  function focusLink(link: PlanSqlLink) {
    setFocus((prev) => ({ nodeId: focusKey, line: link.startLine, seq: (prev?.seq ?? 0) + 1 }))
  }

  return (
    <section
      ref={ref}
      aria-label="실행계획 및 SQL 비교"
      className={cn(RESULT_CARD, 'flex flex-col gap-6 p-7 md:mt-10')}
    >
      <h2 className={RESULT_CARD_TITLE}>실행계획 및 SQL 비교</h2>

      <Tabs value={tab} onValueChange={(value) => setTab(value as PlanTab)} className="gap-5">
        {candidate && (
          <TabsList aria-label="실행계획 고르기" className={SEGMENTED}>
            {PLAN_TABS.map((item) => {
              const selected = item === tab
              const time =
                item === 'original'
                  ? formatExecTime(result.baseline.execMs)
                  : candidate.metrics
                    ? formatExecTime(candidate.metrics.execMs)
                    : null
              return (
                <TabsTrigger
                  key={item}
                  value={item}
                  disabled={item === 'candidate' && !candidatePlan}
                  title={item === 'candidate' && !candidatePlan ? '후보 실행계획 없음' : undefined}
                  className={cn(
                    'flex items-center gap-1.5 px-4 py-[7px] text-sm leading-5',
                    SEGMENT_TRIGGER,
                    selected ? 'font-bold' : 'font-medium',
                  )}
                >
                  {item === 'original' ? '원본' : `후보 ${candidate.id}`}
                  {time && (
                    <span
                      className={cn(
                        'font-mono text-xs font-normal',
                        selected ? 'text-result-sub' : 'text-result-muted',
                      )}
                    >
                      {time}
                    </span>
                  )}
                </TabsTrigger>
              )
            })}
          </TabsList>
        )}
        <TabsContent value={tab}>
          <PlanTree
            plan={plan}
            selectedNodeId={node.id}
            onSelectNode={onSelectNode}
            estimated={estimated}
          />
        </TabsContent>
      </Tabs>

      <div className="grid items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <NodeDetailPanel
          node={node}
          estimated={estimated}
          candidate={tab === 'original' ? candidate : null}
          onSelectLink={focusLink}
        />
        <SqlCodeViewer
          sql={result.sql}
          masked={result.sqlMasked}
          candidate={candidate}
          links={node.sqlLinks}
          linkSide={tab === 'candidate' ? 'new' : 'old'}
          focus={focus?.nodeId === focusKey ? focus : null}
        />
      </div>
    </section>
  )
}
