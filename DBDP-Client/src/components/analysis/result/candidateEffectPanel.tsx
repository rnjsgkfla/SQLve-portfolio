import { Bar as ChartBar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts'
import { ChartContainer } from '@/components/ui/chart'
import type { AnalysisCandidate, CandidateMetrics } from '@/api/types'
import {
  bestCandidateId,
  formatDelta,
  formatMetricValue,
  METRIC_KEYS,
  METRIC_LABELS,
  type MetricKey,
} from '@/components/analysis/analysisFormat'
import { cn } from '@/lib/utils'

/**
 * 막대 종류. 원본은 진한 회색, 개선 후보 목록에서 고른 후보는 파랑, 나머지 후보는 연한 회색이다
 * (와이어프레임 v7). 후보마다 색을 따로 주면 네 그래프를 오가며 색과 후보를 맞춰 봐야 해서, 고른 후보
 * 하나만 색을 입혀 전체 비교는 그대로 보이면서 지금 보는 후보가 눈에 먼저 들어오게 한다.
 */
type BarKind = 'original' | 'selected' | 'other'
// selected와 PICK_TEXT는 recharts에 값을 넘겨야 해서 토큰을 못 쓴다. --brand, --color-brand-accent를
// 바꿀 때 함께 바꾼다 (index.css)
const BAR_COLORS: Record<BarKind, string> = {
  original: '#333d4b',
  selected: '#336791',
  other: '#c9d0d9',
}

/**
 * 감소율 칩 (Figma 와이어프레임 v7 `Delta · A`). 높이 18 px 알약 모양, 고정폭 12 px(Figma는 Roboto Mono,
 * 프로젝트는 아직 `font-mono` = JetBrains Mono라 그 글꼴을 쓴다).
 * 고른 후보는 파랑 글자에 연한 파랑 바탕, 다른 후보는 회색. 그 지표에서 가장 좋은 후보는 Medium 굵기다.
 */
/** 고른 후보의 값 라벨과 감소율 칩 글자 색 */
const PICK_TEXT = '#3d7bb0'

const CHIP = {
  height: 18,
  /** 칩과 값 라벨 사이, 값 라벨과 막대 사이 간격 */
  gap: 4,
  /** 값 라벨(12 px) 한 줄 높이 */
  labelHeight: 15,
  /** 고정폭 12 px 한 글자 너비 (두 글꼴 모두 약 0.6em) */
  charWidth: 7.2,
  paddingX: 5,
  selected: { bg: '#eef3f8', text: PICK_TEXT },
  other: { bg: '#f2f4f6', text: '#6b7684' },
}
/** 고른 후보의 값 라벨 색. 다른 막대는 `#4e5968` */
const VALUE_COLORS = { selected: PICK_TEXT, default: '#4e5968' }

/**
 * 그래프가 읽는 후보 값: 화면 이름과 실측값만 쓴다. SQL 분석 결과(`AnalysisCandidate`)와 보고서 후보가
 * 같은 그래프를 쓴다
 */
export type ChartCandidate = Pick<AnalysisCandidate, 'id' | 'metrics'>

interface Bar {
  kind: BarKind
  /** 막대 아래 이름. 원본은 `원본`, 후보는 후보 id(`A`) */
  id: string
  /** 측정 전이면 null */
  metrics: CandidateMetrics | null
}

/** 고른 후보. 목록에 없는 id면 1순위 후보 */
function selectedCandidate(candidates: ChartCandidate[], selectedId: string) {
  return candidates.find((item) => item.id === selectedId) ?? candidates[0]
}

function MetricChart({ metricKey, bars }: { metricKey: MetricKey; bars: Bar[] }) {
  const { title, unit } = METRIC_LABELS[metricKey]
  const [original, ...candidates] = bars
  // 원본을 실측하지 않았으면 원본 막대가 비고(null) 감소율도 붙이지 않는다
  const base = original.metrics?.[metricKey] ?? null
  // 이 지표에서 원본보다 작고 가장 작은 후보. 감소율 칩을 Medium 굵기로 둔다
  const bestId = bestCandidateId(candidates, base, metricKey)
  const data = bars.map((bar, index) => {
    const value = bar.metrics?.[metricKey] ?? null
    const delta = bar.kind !== 'original' && value !== null ? formatDelta(value, base) : null
    return {
      index,
      name: bar.id,
      value,
      selected: bar.kind === 'selected',
      best: bar.id === bestId,
      fill: BAR_COLORS[bar.kind],
      // recharts 라벨은 막대 너비에서 공백마다 줄을 바꿔 `179 ms`가 두 줄로 갈라지고 위의 감소율과 겹친다.
      // 줄바꿈하지 않는 공백(U+00A0)으로 바꿔 한 줄로 둔다
      label:
        bar.metrics && value !== null
          ? formatMetricValue(metricKey, bar.metrics).replace(/ /g, '\u00a0')
          : null,
      measured: value !== null,
      delta: delta === '—' ? null : delta,
    }
  })
  return (
    <figure className="m-0 flex min-w-0 flex-col rounded-md bg-result-tint px-3 pt-2.5 pb-3">
      <figcaption className="flex flex-wrap items-baseline gap-1.5 text-[13px] font-medium text-result-ink">
        {title}
        <span className="text-xs font-normal text-ink-tertiary">{unit}</span>
        <span className="sr-only">
          후보 {bars.find((bar) => bar.kind === 'selected')?.id} 선택됨
        </span>
      </figcaption>
      <ChartContainer
        config={{ value: { label: title } }}
        className="mt-2 aspect-auto h-[146px] w-full"
        initialDimension={{ width: 320, height: 146 }}
        aria-label={`${title} 원본과 후보 비교`}
      >
        <BarChart data={data} margin={{ top: 46, right: 0, bottom: 0, left: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="#dce1e7" strokeDasharray="3 3" />
          <XAxis dataKey="name" hide />
          {/*
           * 모든 막대가 0이면 범위가 0~0이 되어 0이 그래프 가운데 높이에 그려진다(막대가 공중에 뜬다).
           * 그때만 위쪽 끝을 1로 두어 0이 바닥에 오게 한다. 1 미만인 값(1ms 안쪽 실행시간)은 그대로 둬야
           * 가장 긴 막대가 위까지 찬다
           */}
          <YAxis
            hide
            tickCount={3}
            domain={[0, (dataMax: number) => (dataMax > 0 ? dataMax : 1)]}
          />
          <ChartBar
            dataKey="value"
            radius={[5, 5, 0, 0]}
            maxBarSize={40}
            isAnimationActive={false}
            // 값이 0이면(예: 디스크에서 읽은 블록 없음) 막대와 라벨이 모두 사라져 실측 없음과 구분되지 않는다.
            // 0은 얇게라도 그려 라벨이 붙게 하고, 실측 없음(null)은 비워 둔다
            minPointSize={(value) => (value == null ? 0 : 2)}
          >
            {/* 값 라벨과 감소율 칩을 한 번에 그린다. 막대 위에 값, 그 위에 칩을 쌓는다 */}
            <LabelList
              dataKey="index"
              content={({ x, y, width, value }) => {
                const entry = data[Number(value)]
                if (!entry?.label) return null
                const cx = Number(x) + Number(width) / 2
                const labelBottom = Number(y) - CHIP.gap
                const chipTop = labelBottom - CHIP.labelHeight - CHIP.gap - CHIP.height
                const chip = entry.selected ? CHIP.selected : CHIP.other
                const chipWidth = (entry.delta?.length ?? 0) * CHIP.charWidth + CHIP.paddingX * 2
                return (
                  <g>
                    <text
                      x={cx}
                      y={labelBottom}
                      textAnchor="middle"
                      fill={entry.selected ? VALUE_COLORS.selected : VALUE_COLORS.default}
                      className="text-xs font-semibold"
                    >
                      {entry.label}
                    </text>
                    {entry.delta && (
                      <g>
                        <rect
                          x={cx - chipWidth / 2}
                          y={chipTop}
                          width={chipWidth}
                          height={CHIP.height}
                          rx={CHIP.height / 2}
                          fill={chip.bg}
                        />
                        <text
                          x={cx}
                          y={chipTop + CHIP.height / 2}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={chip.text}
                          className={cn(
                            'font-mono text-xs',
                            entry.best ? 'font-medium' : 'font-normal',
                          )}
                        >
                          {entry.delta}
                        </text>
                      </g>
                    )}
                  </g>
                )
              }}
            />
          </ChartBar>
        </BarChart>
      </ChartContainer>
      <div
        className="grid gap-1 pt-1 text-center text-xs"
        style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
      >
        {data.map((entry) => (
          <div key={entry.name} className="flex min-w-0 flex-col items-center gap-1">
            <span
              className={cn(
                entry.selected ? 'font-bold text-result-pick-text' : 'font-medium text-result-body',
              )}
            >
              {entry.name}
              {entry.selected && <span className="sr-only"> (고른 후보)</span>}
            </span>
            {!entry.measured && <span className="text-result-sub">실측 없음</span>}
          </div>
        ))}
      </div>
    </figure>
  )
}

/** 범례 한 칸 */
function LegendItem({ kind, label }: { kind: BarKind; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span
        aria-hidden
        className="inline-block size-2.5 rounded-xs"
        style={{ backgroundColor: BAR_COLORS[kind] }}
      />
      {label}
    </li>
  )
}

/**
 * 그래프 범례: `원본 / 선택한 후보 / 다른 후보`. 고른 후보가 실측 없음이면 `선택한 후보 (실측 없음)`.
 * 카드 제목 줄 오른쪽에 둔다.
 */
export function CandidateEffectLegend({
  candidates,
  selectedId,
}: {
  candidates: ChartCandidate[]
  selectedId: string
}) {
  const selected = selectedCandidate(candidates, selectedId)
  if (!selected) return null
  return (
    <ul
      aria-label="그래프 범례"
      className="flex flex-wrap items-center gap-3.5 text-xs text-ink-secondary"
    >
      <LegendItem kind="original" label="원본" />
      <LegendItem
        kind="selected"
        label={selected.metrics ? '선택한 후보' : '선택한 후보 (실측 없음)'}
      />
      {candidates.length > 1 && <LegendItem kind="other" label="다른 후보" />}
    </ul>
  )
}

interface CandidateEffectPanelProps {
  baseline: CandidateMetrics
  candidates: ChartCandidate[]
  /** 고른 후보. 위 개선 후보 목록에서 고른 행이다 */
  selectedId: string
  /** 원본을 실측했는지. 실측을 건너뛰었으면 원본 막대도 비우고 `실측 없음` */
  baselineMeasured?: boolean
}

/**
 * 후보별 개선 효과. 실행시간, DB 디스크 읽기, 버퍼 조회, 최대 추정 오차 네 지표마다 원본과 모든 후보
 * 막대를 나란히 두고, 원본 대비 감소율을 붙인다. 실측하지 않은 후보는 막대를 비우고 `실측 없음`.
 *
 * 후보끼리 견줘 보려면 전체가 한 번에 보여야 한다. 대신 개선 후보 목록에서 고른 후보만 파랑으로 칠하고
 * 나머지는 연하게 둬서, 지금 보는 후보가 어느 막대인지 바로 찾게 한다. 후보는 목록 한 곳에서만 고른다.
 */
export function CandidateEffectPanel({
  baseline,
  candidates,
  selectedId,
  baselineMeasured = true,
}: CandidateEffectPanelProps) {
  const selected = selectedCandidate(candidates, selectedId)
  if (!selected) return null

  const bars: Bar[] = [
    { kind: 'original', id: '원본', metrics: baselineMeasured ? baseline : null },
    ...candidates.map((candidate): Bar => ({
      kind: candidate.id === selected.id ? 'selected' : 'other',
      id: candidate.id,
      metrics: candidate.metrics,
    })),
  ]

  return (
    <section aria-label="후보별 개선 효과" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {METRIC_KEYS.map((key) => (
        <MetricChart key={key} metricKey={key} bars={bars} />
      ))}
    </section>
  )
}
