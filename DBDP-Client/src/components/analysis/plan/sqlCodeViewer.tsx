import 'react-diff-view/style/index.css'

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Decoration, Diff, Hunk, getChangeKey, type HunkData } from 'react-diff-view'

import type { AnalysisCandidate, PlanSqlLink } from '@/api/types'
import { MaskedBadge } from '@/components/common/maskedBadge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SEGMENTED, SEGMENT_TRIGGER } from '@/components/analysis/result/resultStyles'
import { formatSqlForDisplay } from '@/lib/sqlDisplay'
import { cn } from '@/lib/utils'

import { improvedLine, originalLine, sqlHunk, sqlTokens } from './sqlDiff'

type Tab = 'diff' | 'original' | 'improved'
const TAB_LABELS: Record<Tab, string> = {
  diff: '통합 diff',
  original: '원본 SQL',
  improved: '개선 SQL',
}
/** 스키마를 바꾸는 후보(인덱스 생성 등). 이런 후보는 원본 SQL과 줄 비교하지 않는다 */
const DDL_START = /^\s*(create|drop|alter|reindex|analyze|vacuum)\b/i

interface SqlCodeViewerProps {
  sql: string
  masked?: boolean
  candidate?: AnalysisCandidate | null
  links: PlanSqlLink[]
  /**
   * `links`의 줄 번호가 어느 SQL 기준인지. 원본 계획 노드는 원본 SQL(`old`), 후보 계획 노드는
   * 화면에 보이는 개선 SQL(`new`) 기준이다
   */
  linkSide?: 'old' | 'new'
  focus?: { line: number; seq: number } | null
}

/** SQL 위치가 별도 항목으로 와도 맞닿은 원본 줄은 한 범위로 표시한다. */
function mergeAdjacentLinks(links: PlanSqlLink[]) {
  const groups: { startLine: number; endLine: number }[] = []
  for (const link of [...links].sort((a, b) => a.startLine - b.startLine)) {
    const previous = groups.at(-1)
    if (previous && link.startLine <= previous.endLine + 1) {
      previous.endLine = Math.max(previous.endLine, link.endLine)
    } else {
      groups.push({ startLine: link.startLine, endLine: link.endLine })
    }
  }
  return groups
}

/** react-diff-view로 세 가지 보기와 노드에 연결된 원본 줄 강조를 렌더링한다. */
export function SqlCodeViewer({
  sql,
  masked = false,
  candidate = null,
  links,
  linkSide = 'old',
  focus = null,
}: SqlCodeViewerProps) {
  const tabs: Tab[] = candidate ? ['diff', 'original', 'improved'] : ['original']
  const [pickedTab, setTab] = useState<Tab>('diff')
  const [seenFocus, setSeenFocus] = useState(focus?.seq)
  const [seenLinks, setSeenLinks] = useState(links)
  // 연결된 줄이 없는 쪽 단독 보기. 원본 노드면 개선 SQL, 후보 노드면 원본 SQL 탭에서 위치를 못 보여 준다
  const hiddenTab: Tab = linkSide === 'old' ? 'improved' : 'original'
  const lineOf = linkSide === 'old' ? originalLine : improvedLine
  if (links !== seenLinks) {
    setSeenLinks(links)
    if (links.length && pickedTab === hiddenTab) setTab('diff')
  }
  if (focus && focus.seq !== seenFocus) {
    setSeenFocus(focus.seq)
    if (pickedTab === hiddenTab) setTab('diff')
  }
  const tab = tabs.includes(pickedTab) ? pickedTab : tabs[0]
  const improved = useMemo(
    () => (candidate ? formatSqlForDisplay(candidate.sql) : sql),
    [candidate, sql],
  )
  const ddl = candidate !== null && DDL_START.test(candidate.sql)
  const showLinks = tab !== hiddenTab && !(linkSide === 'new' && ddl)
  const codeRef = useRef<HTMLDivElement>(null)
  const view = useMemo(() => {
    if (tab === 'improved')
      return { original: improved, next: improved, hunk: sqlHunk(improved, improved) }
    if (tab === 'original' || !candidate || ddl)
      return { original: sql, next: sql, hunk: sqlHunk(sql, sql) }
    return { original: sql, next: improved, hunk: sqlHunk(sql, improved) }
  }, [tab, candidate, ddl, sql, improved])
  const tokens = useMemo(
    () => ({ old: sqlTokens(view.original), new: sqlTokens(view.next) }),
    [view],
  )
  const ddlHunk = useMemo((): HunkData => {
    const lines = improved.split('\n')
    return {
      content: `@@ 후보 ${candidate?.id}: 스키마 변경 @@`,
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: lines.length,
      changes: lines.map((content, index) => ({
        type: 'insert',
        isInsert: true,
        lineNumber: index + 1,
        content,
      })),
    }
  }, [candidate?.id, improved])
  const groups = useMemo(() => mergeAdjacentLinks(links), [links])
  const marked = view.hunk.changes.map((change) => {
    const line = lineOf(change)
    return showLinks && line !== null
      ? groups.find((group) => line >= group.startLine && line <= group.endLine)
      : undefined
  })
  const ranges = new Map(
    view.hunk.changes.flatMap((change, index) => {
      const link = marked[index]
      if (!link) return []
      return [
        [
          getChangeKey(change),
          {
            link,
            rangeStart: marked[index - 1] !== link,
            rangeEnd: marked[index + 1] !== link,
            // Diff에서 추가 행이 범위를 나누더라도 선택 라벨은 원래 범위 첫 줄에만 붙인다.
            showLabel: lineOf(change) === link.startLine,
          },
        ] as const,
      ]
    }),
  )
  const target = focus?.line ?? links[0]?.startLine ?? null
  useEffect(() => {
    const container = codeRef.current
    if (!container || target === null || !showLinks) return
    const row = container.querySelector<HTMLElement>(`[data-link-line="${target}"]`)
    if (row) {
      const top = row.getBoundingClientRect().top - container.getBoundingClientRect().top
      container.scrollTop = Math.max(0, container.scrollTop + top - container.clientHeight / 3)
    }
  }, [view, target, focus?.seq, showLinks, lineOf])

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as Tab)}
      className="min-w-0 gap-2.5 rounded-md bg-result-subtle p-4"
    >
      <section aria-label="SQL 비교" className="flex min-w-0 flex-col gap-2.5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-[15px] font-semibold text-result-ink">SQL 비교</h3>
            {masked && <MaskedBadge />}
          </div>
          {tabs.length > 1 && (
            <TabsList aria-label="SQL 보기" className={SEGMENTED}>
              {tabs.map((item) => (
                <TabsTrigger
                  key={item}
                  value={item}
                  className={cn(SEGMENT_TRIGGER, 'px-3 py-[5px] text-[11.5px]')}
                >
                  {TAB_LABELS[item]}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
        </header>
        {(!links.length || !showLinks) && (
          <p className="text-xs text-result-sub" aria-live="polite">
            {links.length
              ? linkSide === 'old'
                ? '선택한 노드의 SQL 위치는 원본 SQL 또는 통합 diff에서 확인해요.'
                : '선택한 노드의 SQL 위치는 개선 SQL 또는 통합 diff에서 확인해요.'
              : '선택한 노드에 연결된 SQL 위치가 없어요.'}
          </p>
        )}
        <TabsContent value={tab} className="min-w-0">
          <div
            ref={codeRef}
            role="region"
            aria-label={TAB_LABELS[tab]}
            className={cn(
              'result-sql-diff relative max-h-[722px] overflow-auto rounded-md border border-result-line bg-white py-3',
              tab !== 'diff' && 'result-sql-single',
            )}
          >
            {tab === 'diff' && ddl && (
              <Diff
                viewType="unified"
                diffType="modify"
                hunks={[ddlHunk]}
                tokens={{ old: [], new: sqlTokens(improved) }}
              >
                {(hunks) =>
                  hunks.map((hunk) => (
                    <Fragment key="ddl">
                      <Decoration>{hunk.content}</Decoration>
                      <Hunk hunk={hunk} />
                    </Fragment>
                  ))
                }
              </Diff>
            )}
            <Diff
              viewType="unified"
              diffType="modify"
              hunks={[view.hunk]}
              tokens={tokens}
              generateLineClassName={({ changes, defaultGenerate }) => {
                const range = ranges.get(getChangeKey(changes[0]))
                return cn(
                  defaultGenerate(),
                  range && 'result-sql-linked',
                  range?.rangeStart && 'result-sql-range-start',
                  range?.rangeEnd && 'result-sql-range-end',
                )
              }}
              renderGutter={({ change, side, renderDefault }) => {
                const isOriginal = side === 'old'
                const range = ranges.get(getChangeKey(change))
                return (
                  <>
                    <span data-link-line={isOriginal ? (lineOf(change) ?? undefined) : undefined}>
                      {renderDefault()}
                    </span>
                    {isOriginal && range?.showLabel && (
                      <span className="result-sql-selection-label">선택됨</span>
                    )}
                  </>
                )
              }}
            >
              {(hunks) =>
                hunks.map((hunk) => (
                  <Fragment key={hunk.content}>
                    {tab === 'diff' && (
                      <Decoration>{`${hunk.content} SQL 본문${ddl ? ': 바뀌지 않음' : ''}`}</Decoration>
                    )}
                    <Hunk hunk={hunk} />
                  </Fragment>
                ))
              }
            </Diff>
          </div>
        </TabsContent>
      </section>
    </Tabs>
  )
}
