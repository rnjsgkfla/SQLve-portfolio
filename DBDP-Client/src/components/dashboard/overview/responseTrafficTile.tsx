import { useEffect, useRef, useState } from 'react'

import {
  Area,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  XAxis,
  YAxis,
  type ScatterShapeProps,
} from 'recharts'

import { formatClock, type LiveSeries, niceMax } from '@/api/liveSeries'
import type { DashboardChart, ResponsePoint, ResponsePoints } from '@/api/types'
import { InfoTooltip } from '@/components/common/infoTooltip'
import { INFO_TOOLTIP_CONTENT, INFO_TOOLTIP_ICON } from '@/components/common/infoTooltipStyles'
import { cn } from '@/lib/utils'

import { type BandSlot, toBand } from './responseBand'
import { LiveHead } from './liveHead'
import { HeaderValue } from './headerValue'
import { LiveResponseTraffic } from './liveResponseTraffic'
import { RangeToggle, type TrafficRange } from './rangeToggle'
import { HoverLabel, SelectedSummary } from './responsePointCards'
import { Tile, TileMessage } from './tile'
import { inDrawOrder, QUIET, RESPONSE_DOT, TONE } from './tones'
import { sliceTrafficWindow, type WindowPoint } from './trafficWindow'

/** 가로축 눈금 간격 (ms). 1시간 구간에 여섯 칸이 선다 */
const TICK_MS = 10 * 60_000
/**
 * 분위수 띠(중앙값~p95) 색. 정상 점과 섞이지 않게 띠는 더 옅고 푸른 기를 넣고,
 * 정상 점은 공용 QUIET보다 한 단계 진한 중립 회색으로 둔다
 */
const BAND = 'var(--color-brand-subtle)'

const PLOT_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 }
const HOUR_MS = 60 * 60_000

/**
 * 느린 구간의 기준 배수.
 *
 * 백엔드의 `tone`도 1.5배·2.5배를 쓰지만 **비교 대상이 다르다.** `tone`은 그 쿼리의 평소
 * (직전 30분 평균) 대비이고, 이 상수로 그리는 띠는 전체 쿼리의 1시간 평균 대비다.
 * 배수만 같을 뿐 같은 기준이 아니라, 범례와 띠 라벨에 각각 무엇과 견준 값인지 적는다.
 */
const SLOW = 1.5

interface ResponseTrafficTileProps {
  /** 응답시간 산점도. 수집 전이면 null, 아직 못 받았으면 undefined */
  points: ResponsePoints | null | undefined
  /** 산점도 불러오기 오류 문구. 오류가 없으면 null */
  pointsError: string | null
  /** 트래픽 24시간 추이. 이 중 산점도와 같은 1시간만 잘라 쓴다 */
  traffic: DashboardChart | undefined
  /** 추이의 마지막 점 시각. 추이에 시각이 없어 여기서 되짚는다 */
  measuredAt: string | undefined
  /** 실시간 5분 보기의 지표. 수집하지 않는 DB면 null, 아직 못 받았으면 undefined */
  live: LiveSeries[] | null | undefined
  /** 실시간 지표를 한 번도 못 받고 실패했을 때 문구 */
  liveError: string | null
  className?: string
}

/**
 * 두 보기가 같이 쓰는 카드 틀. 대시보드의 다른 카드(`Tile`)와 같은 테두리, 모서리, 그림자다.
 * 응답 시간과 트래픽 사이는 그래프 안쪽 간격보다 넉넉히 띄워 두 그래프가 한 덩어리로 붙어 보이지 않게 한다
 */
const CARD =
  'relative flex min-h-0 flex-col gap-7 rounded-lg border border-result-line bg-white px-4 py-3 shadow-card short:gap-4 short:py-1.5'

/**
 * 응답 시간과 트래픽 위젯. 처음에는 **실시간 5분**(2초마다 흐르는 선)을 보여 주고, 제목 옆 전환으로
 * **최근 1시간**(쿼리별 점과 분석 버튼)으로 바꾼다. 두 그래프는 어느 보기에서나 같은 기간을 본다.
 */
export function ResponseTrafficTile({
  live,
  liveError,
  className,
  ...hour
}: ResponseTrafficTileProps) {
  const [range, setRange] = useState<TrafficRange>('live')
  const toggle = <RangeToggle value={range} onChange={setRange} />
  if (range === 'live') {
    return (
      <div className={cn(CARD, className)}>
        <LiveResponseTraffic
          series={live}
          points={hour.points}
          errorMessage={liveError}
          toggle={toggle}
        />
      </div>
    )
  }
  return <HourResponseTraffic {...hour} className={className} toggle={toggle} />
}

/**
 * 응답 시간과 트래픽의 **최근 1시간** 보기. 두 그래프를 **가로축 하나에 위아래로 겹쳐** 보여 준다.
 *
 * 위는 산점도(점 하나 = 한 쿼리의 1분 평균), 아래는 같은 시간대의 QPS·TPS다. 둘을 따로 된
 * 위젯으로 두면 "응답시간이 튄 그 시각에 트래픽도 늘었나"를 두 그림을 번갈아 보며 맞춰야
 * 한다. 축을 붙여 놓으면 세로로 한 번만 내려다보면 된다.
 *
 * 평균 선 하나 대신 점을 뿌리는 이유도 같다. 평균만 보면 "전체가 느려진 것"과 "느린 쿼리
 * 몇 개가 평균을 끌어올린 것"이 똑같이 보이는데, 할 일은 정반대다.
 *
 * 점을 누르면 그 쿼리 요약이 뜨고, 누른 시각이 아래 트래픽까지 세로선으로 이어진다.
 */
function HourResponseTraffic({
  points,
  pointsError,
  traffic,
  measuredAt,
  className,
  toggle,
}: Omit<ResponseTrafficTileProps, 'live' | 'liveError'> & { toggle: React.ReactNode }) {
  // 고른 점. 고르기 전에는 요약이 닫혀 있다
  const [selected, setSelected] = useState<ResponsePoint | null>(null)
  // 마우스를 올린 점. 값만 짧게 보여 준다
  const [hovered, setHovered] = useState<ResponsePoint | null>(null)

  const [trafficAt, setTrafficAt] = useState<number | null>(null)
  const guide = useRef<HTMLDivElement>(null)
  const window = toWindow(points, measuredAt)
  const dots = points?.points ?? []
  const current = currentMs(dots)
  const band = toBand(dots)
  const qps = toTrafficSeries(traffic, measuredAt, 'qps', window)
  const tps = toTrafficSeries(traffic, measuredAt, 'tps', window)
  const latestQps = lastValue(qps)

  // 점을 눌러 세로선을 고정했는지. 고정 중에는 마우스를 따라가지 않는다
  const pinned = useRef(false)

  function unpin() {
    if (!pinned.current) return
    pinned.current = false
    setTrafficAt(null)
    if (guide.current) guide.current.hidden = true
  }

  // 카드 밖을 눌러도 고정을 푼다
  useEffect(() => {
    function onDocumentClick(event: MouseEvent) {
      const line = guide.current
      if (!line || !(event.target instanceof Node)) return
      if (!line.parentElement?.contains(event.target)) unpin()
    }
    // 캡처 단계에서 본다. 점을 누르면 Recharts가 점을 다시 그려 원래 노드가 문서에서 빠지므로,
    // 버블 단계에서는 카드 안 클릭도 "밖"으로 읽힌다
    document.addEventListener('click', onDocumentClick, true)
    return () => document.removeEventListener('click', onDocumentClick, true)
  })

  /**
   * 마우스 위치(점이면 점 시각, 트래픽이면 가장 가까운 표본)에 세로선을 둔다.
   * 그래프 밖이면 선을 숨기고 false
   */
  function placeGuide(
    event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
  ) {
    const line = guide.current
    if (!line) return false
    const card = event.currentTarget as HTMLElement
    const plots = card.querySelectorAll<HTMLElement>('[data-time-plot]')
    const target = event.target instanceof Element ? event.target.closest('[data-time-plot]') : null
    if (
      !target ||
      plots.length !== 2 ||
      ('pointerType' in event && event.pointerType === 'touch')
    ) {
      setTrafficAt(null)
      line.hidden = true
      return false
    }
    const first = plots[0].getBoundingClientRect()
    const last = plots[1].getBoundingClientRect()
    const bounds = card.getBoundingClientRect()
    const dot = event.target instanceof Element ? event.target.closest('[data-point-time]') : null
    const ratio = dot && window ? window.ratio(Number(dot.getAttribute('data-point-time'))) : null
    const series = target === plots[1] ? [...qps, ...tps] : []
    let nextTrafficAt: number | null = null
    let x = event.clientX
    if (ratio !== null) x = first.left + ratio * first.width
    else if (target === plots[1] && window && series.length && first.width > 0) {
      const at = window.from + ((x - first.left) / first.width) * (window.to - window.from)
      const nearest = series.reduce((best, point) =>
        Math.abs(point.at - at) < Math.abs(best.at - at) ? point : best,
      )
      nextTrafficAt = nearest.at
      x = first.left + window.ratio(nearest.at) * first.width
    }
    setTrafficAt(nextTrafficAt)
    line.style.left = `${Math.min(first.right, Math.max(first.left, x)) - bounds.left}px`
    line.style.top = `${first.top - bounds.top}px`
    line.style.height = `${last.bottom - first.top}px`
    line.hidden = false
    return true
  }

  const emptyMessage =
    points === null
      ? '수집한 지표가 아직 없습니다'
      : points
        ? '끝난 쿼리가 없습니다'
        : (pointsError ?? '불러오는 중…')

  return (
    <div
      className={cn(
        CARD,
        '[&:has([data-hover-guide]:not([hidden]))_[data-selection-line]]:invisible',
        className,
      )}
      onPointerMove={(event) => {
        // 점을 눌러 고정한 동안은 세로선을 움직이지 않는다
        if (pinned.current) return
        placeGuide(event)
      }}
      onPointerLeave={() => {
        if (pinned.current) return
        setTrafficAt(null)
        if (guide.current) guide.current.hidden = true
      }}
      onClickCapture={(event) => {
        // 그래프 안 점(또는 트래픽 선)을 누르면 그 자리에 세로선을 고정하고, 다른 곳을 누르면 푼다
        const onDot =
          event.target instanceof Element &&
          (event.target.closest('[data-point-time]') !== null ||
            event.target.closest('[data-time-plot]') ===
              event.currentTarget.querySelectorAll('[data-time-plot]')[1])
        if (onDot) {
          pinned.current = false
          pinned.current = placeGuide(event)
          return
        }
        unpin()
      }}
    >
      <div
        ref={guide}
        hidden
        aria-hidden
        data-hover-guide
        className="pointer-events-none absolute z-[1] w-px bg-ink/25"
      />
      <Tile
        title="응답 시간"
        unitLabel="ms"
        tag={toggle}
        className="flex-[21] rounded-none border-0 bg-transparent p-0 shadow-none short:py-0"
        info={
          // ERD 맵의 ⓘ와 같은 진한 회색 상자, 12px 글자
          <InfoTooltip
            label="응답 시간 설명"
            size="sm"
            className={INFO_TOOLTIP_ICON}
            contentClassName={cn(INFO_TOOLTIP_CONTENT, 'max-w-sm')}
          >
            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
              <InfoRow symbol={<Dot color={RESPONSE_DOT.normal} />} term="점 하나">
                쿼리 한 개의 1분 평균 응답 시간
              </InfoRow>
              <InfoRow
                symbol={
                  <span className="flex gap-0.5">
                    <Dot color={RESPONSE_DOT.normal} />
                    <Dot color={TONE.warning} />
                    <Dot color={TONE.critical} />
                  </span>
                }
                term="점 색"
              >
                해당 쿼리의 직전 30분 평균 대비 배수
              </InfoRow>
              <InfoRow
                symbol={<span className="w-4 border-t-2 border-ink-secondary" />}
                term="중앙값"
              >
                그 시각 쿼리들의 응답 시간 중앙값
              </InfoRow>
              <InfoRow
                symbol={
                  <span
                    className="h-2.5 w-4 rounded-[1px] ring-1 ring-brand/20 ring-inset"
                    style={{ backgroundColor: BAND }}
                  />
                }
                term="중앙값~p95"
              >
                쿼리 대부분이 들어가는 정상 범위 (앞뒤 2분씩 묶어 계산)
              </InfoRow>
              <InfoRow
                symbol={<span className="w-4 border-t border-dashed border-ink-tertiary" />}
                term="전체 평균"
              >
                전체 쿼리의 최근 1시간 평균
                {points?.averageMs != null && ` (${Math.round(points.averageMs)} ms)`}
              </InfoRow>
              <InfoRow
                symbol={
                  <span className="h-2.5 w-4 rounded-[1px] bg-destructive/10 ring-1 ring-destructive/20 ring-inset" />
                }
                term="느린 구간"
              >
                전체 평균의 {SLOW}배 이상
                {points?.averageMs != null && ` (${Math.round(points.averageMs * SLOW)} ms 이상)`}
              </InfoRow>
            </dl>
            <p className="mt-2 border-t border-current/20 pt-2">
              점을 누르면 쿼리 요약과 분석 버튼이 열려요.
            </p>
          </InfoTooltip>
        }
        aside={
          <HeaderValue label="현재" value={current === null ? '-' : String(current)} unit="ms" />
        }
      >
        {points && window ? (
          <ResponsePane
            dots={dots}
            band={band}
            average={points.averageMs}
            max={points.maxMs}
            window={window}
            selected={selected}
            onSelect={setSelected}
            hovered={hovered}
            onHover={setHovered}
          />
        ) : (
          <TileMessage error={Boolean(pointsError) && points === undefined}>
            {emptyMessage}
          </TileMessage>
        )}
      </Tile>
      <Tile
        title="트래픽"
        unitLabel="초당 처리량"
        className="flex-[13] rounded-none border-0 bg-transparent p-0 shadow-none short:py-0"
        aside={
          <HeaderValue
            label="현재"
            value={latestQps === null ? '-' : latestQps.toFixed(1)}
            unit="QPS"
          />
        }
      >
        {window ? (
          <>
            <TrafficPane at={trafficAt} qps={qps} tps={tps} window={window} selected={selected} />
            <AxisRow window={window} />
          </>
        ) : (
          <TileMessage>{emptyMessage}</TileMessage>
        )}
      </Tile>
    </div>
  )
}

/**
 * ⓘ 설명 한 줄: 그래프 속 모양 · 이름 · 뜻. 설명 상자가 어두워서, 모양은 흰 칸 위에 그래프와 같은 색으로 그린다
 */
function InfoRow({
  symbol,
  term,
  children,
}: {
  symbol: React.ReactNode
  term: string
  children: React.ReactNode
}) {
  return (
    <>
      <dt className="flex items-center gap-2 font-semibold whitespace-nowrap">
        <span
          aria-hidden
          className="flex h-5 w-9 items-center justify-center rounded-[2px] bg-white"
        >
          {symbol}
        </span>
        {term}
      </dt>
      <dd>{children}</dd>
    </>
  )
}

function Dot({ color }: { color: string }) {
  return <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
}

/** 위 칸: 응답시간 — 분위수 띠(중앙값~p95)와 중앙값 선 위에 쿼리별 점 */
function ResponsePane({
  dots,
  band,
  average,
  max,
  window,
  selected,
  onSelect,
  hovered,
  onHover,
}: {
  dots: ResponsePoint[]
  band: BandSlot[]
  average: number | null
  max: number | null
  window: TimeWindow
  selected: ResponsePoint | null
  onSelect: (point: ResponsePoint | null) => void
  hovered: ResponsePoint | null
  onHover: (point: ResponsePoint | null) => void
}) {
  const top = niceMax(Math.max(max ?? 0, (average ?? 0) * 2, 1))
  const slowAt = average === null ? null : average * SLOW

  /*
   * 이번 갱신에서 새로 들어온 점. 한 번 튀어 오르듯 나타나 방금 받은 값이 어디인지 보이게 한다.
   * 처음 그릴 때는 모든 점이 새 점이라 표시하지 않는다. 이전 점 목록과 견주는 것은 렌더 중에 한다
   * (React 문서의 "이전 props 기억하기")
   */
  const keys = dots.map(pointKey)
  // 배열이 새로 만들어져도 점이 같으면 같은 목록으로 본다
  const signature = keys.join('\n')
  const [shownSignature, setShownSignature] = useState(signature)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  if (signature !== shownSignature) {
    const before = new Set(shownSignature.split('\n'))
    setFresh(new Set(keys.filter((key) => !before.has(key))))
    setShownSignature(signature)
  }

  return (
    <Pane
      grow={21}
      ticks={[0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
        ratio,
        label: Math.round(top * ratio).toLocaleString('ko-KR'),
      }))}
      legend={[
        // 범례는 점 색만 설명한다. 중앙값 선·p95 띠의 뜻은 ⓘ 설명에 둔다
        // 점 색의 기준은 **그 쿼리의 평소**(직전 30분 평균)다. 아래 띠의 기준(전체 평균)과
        // 다르므로, 범례에 `쿼리별`을 붙여 두 기준을 섞어 읽지 않게 한다
        { label: `쿼리별 평소 ${SLOW}배 미만`, color: RESPONSE_DOT.normal },
        { label: `${SLOW}배 이상`, color: TONE.warning },
        { label: '2.5배 이상', color: TONE.critical },
      ]}
      window={window}
      selected={selected}
    >
      {/*
        느린 구간을 띠로 깔아, 점 하나하나를 재지 않아도 어디쯤이 느린지 보이게 한다.

        **띠의 기준은 점 색의 기준과 다르다.** 띠는 전체 쿼리의 1시간 평균 × 1.5이고, 점 색은
        그 쿼리의 평소(직전 30분 평균) 대비다. 그래서 평소보다 크게 느려진 빨간 점이 띠 아래에
        있을 수 있다 — 원래 빠른 쿼리가 느려진 경우다. 라벨에 `전체 평균`을 적어 두 기준이
        같다는 인상을 주지 않게 한다 (리뷰 #103)
      */}
      {slowAt !== null && slowAt < top && (
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 bg-destructive/4"
          style={{ height: `${(1 - slowAt / top) * 100}%` }}
        />
      )}
      {average !== null && average < top && (
        <div
          aria-hidden
          className="absolute inset-x-0 border-t border-dashed border-ink-tertiary/60"
          style={{ bottom: `${(average / top) * 100}%` }}
        />
      )}
      <div
        className="absolute inset-0"
        role="img"
        aria-label={`최근 1시간 쿼리별 1분 평균 응답시간 ${dots.length}개`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart margin={PLOT_MARGIN} accessibilityLayer={false}>
            <XAxis
              hide
              type="number"
              // 점은 ISO 문자열, 띠 칸은 이미 숫자(ms)다
              dataKey={(item: { at: string | number }) =>
                typeof item.at === 'number' ? item.at : Date.parse(item.at)
              }
              domain={[window.from, window.to]}
              allowDataOverflow
            />
            <YAxis hide type="number" dataKey="ms" domain={[0, top]} allowDataOverflow />
            {band.length > 0 && (
              <>
                {/* 1분마다 쿼리들의 중앙값~p95. 이 띠가 "지금 정상 범위"다 */}
                <Area
                  data={band}
                  dataKey={(slot: { p50: number; p95: number }) => [slot.p50, slot.p95]}
                  type="monotoneX"
                  fill={BAND}
                  fillOpacity={1}
                  stroke="none"
                  isAnimationActive={false}
                  activeDot={false}
                />
                <Line
                  data={band}
                  dataKey="p50"
                  type="monotoneX"
                  stroke="var(--color-ink-secondary)"
                  strokeWidth={1.5}
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
              </>
            )}
            {/* 점은 띠·선 뒤에 그려 언제나 맨 앞에 보이게 한다 */}
            <Scatter
              data={inDrawOrder(dots)}
              isAnimationActive={false}
              shape={({ cx, cy, payload }: ScatterShapeProps) => {
                const dot: ResponsePoint = payload
                const chosen = selected !== null && isSame(selected, dot)
                const lifted = chosen || (hovered !== null && isSame(hovered, dot))
                // 가장 느린 점(빨강)은 눌러서 볼 거리가 있는 점이라, 옅은 테를 둘러 눈에 띄게 한다
                const urgent = dot.tone === 'critical'
                return (
                  <g
                    data-point-time={Date.parse(dot.at)}
                    transform={`translate(${cx},${cy})`}
                    onMouseEnter={() => onHover(dot)}
                    onMouseLeave={() => onHover(null)}
                    onClick={() => onSelect(chosen ? null : dot)}
                  >
                    {/* 마우스가 작은 점을 정확히 짚지 않아도 잡히도록 투명한 과녁을 깔아 둔다 */}
                    <circle cx={0} cy={0} r={9} fill="transparent" />
                    <g
                      className={cn(
                        fresh.has(pointKey(dot)) &&
                          'origin-center animate-point-pop [transform-box:fill-box] motion-reduce:animate-none',
                      )}
                    >
                      {urgent && (
                        <circle
                          cx={0}
                          cy={0}
                          r={lifted ? 10 : 8}
                          fill={RESPONSE_DOT.critical}
                          fillOpacity={lifted ? 0.3 : 0.18}
                        />
                      )}
                      <circle
                        cx={0}
                        cy={0}
                        r={lifted ? 5.5 : urgent ? 4.5 : 3.5}
                        fill={RESPONSE_DOT[dot.tone] ?? QUIET}
                        stroke={chosen ? 'var(--color-ink)' : urgent ? 'white' : 'none'}
                        strokeWidth={chosen ? 2 : urgent ? 1 : 0}
                      />
                    </g>
                  </g>
                )
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {hovered && !(selected && isSame(selected, hovered)) && (
        <HoverLabel point={hovered} window={window} top={top} />
      )}
      {selected && (
        <SelectedSummary
          point={selected}
          window={window}
          top={top}
          onClose={() => onSelect(null)}
        />
      )}
    </Pane>
  )
}

/** 아래 칸: 같은 시간대의 QPS·TPS */
function TrafficPane({
  at,
  qps,
  tps,
  window,
  selected,
}: {
  at: number | null
  qps: WindowPoint[]
  tps: WindowPoint[]
  window: TimeWindow
  selected: ResponsePoint | null
}) {
  const top = niceMax(Math.max(...[...qps, ...tps].map((point) => point.value ?? 0), 1))
  // 가장 최근에 받은 QPS. 선 끝에 링이 퍼지는 점을 붙인다
  const latestQps = qps.findLast((point) => point.value != null)

  const values = [
    {
      name: 'QPS',
      value: qps.find((point) => point.at === at)?.value,
      color: 'var(--color-brand)',
    },
    {
      name: 'TPS',
      value: tps.find((point) => point.at === at)?.value,
      color: 'var(--color-ink-tertiary)',
    },
  ].filter((entry) => entry.value != null)
  const fraction = at === null ? 0 : window.ratio(at)

  return (
    <Pane
      grow={13}
      ticks={[0, 0.5, 1].map((ratio) => ({
        ratio,
        label: Math.round(top * ratio).toLocaleString('ko-KR'),
      }))}
      legend={[
        { label: 'QPS (쿼리/s)', color: 'var(--color-brand)', line: 'solid' },
        { label: 'TPS (트랜잭션/s)', color: 'var(--color-ink-tertiary)', line: 'dashed' },
      ]}
      window={window}
      selected={selected}
    >
      <div
        role="img"
        aria-label={`최근 1시간 트래픽. 최대 ${Math.round(top)} QPS`}
        className="absolute inset-0"
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart margin={PLOT_MARGIN} accessibilityLayer={false}>
            <XAxis
              hide
              type="number"
              dataKey="at"
              domain={[window.from, window.to]}
              allowDataOverflow
            />
            <YAxis hide type="number" domain={[0, top]} allowDataOverflow />
            <Line
              data={qps}
              dataKey="value"
              name="QPS"
              stroke={'var(--color-brand)'}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
            <Line
              data={tps}
              dataKey="value"
              name="TPS"
              stroke="var(--color-ink-tertiary)"
              strokeDasharray="4 3"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
        {latestQps && latestQps.value != null && (
          <LiveHead
            left={`${window.ratio(latestQps.at) * 100}%`}
            top={`${(1 - latestQps.value / top) * 100}%`}
            color="var(--color-brand)"
          />
        )}
        {at !== null && values.length > 0 && (
          <>
            {values.map(({ name, value, color }) => (
              <span
                key={name}
                aria-hidden
                className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-white"
                style={{
                  left: `${fraction * 100}%`,
                  top: `${(1 - value! / top) * 100}%`,
                  backgroundColor: color,
                }}
              />
            ))}
            <div
              className="pointer-events-none absolute top-1 z-10 rounded-xs border border-result-line bg-white px-1.5 py-0.5 text-xs whitespace-nowrap shadow-popover"
              style={
                fraction > 0.5
                  ? { right: `calc(${(1 - fraction) * 100}% + 6px)` }
                  : { left: `calc(${fraction * 100}% + 6px)` }
              }
            >
              <span className="mr-1.5 border-r border-ink-tertiary/50 pr-1.5 text-ink-tertiary">
                {formatClock(at, false)}
              </span>
              {values.map(({ name, value, color }) => (
                <span
                  key={name}
                  className={cn(
                    'mr-3 inline-flex items-center gap-1.5 font-mono tabular-nums last:mr-0',
                    name === 'QPS' ? 'text-brand-strong' : 'text-ink-secondary',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn('w-3 border-t-2', name === 'TPS' && 'border-dashed')}
                    style={{ borderColor: color }}
                  />
                  <span>
                    <strong>{value?.toFixed(1)}</strong> {name}
                  </span>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </Pane>
  )
}

/**
 * 두 차트가 같은 모습으로 쓰는 칸: 위에 축 이름과 범례 한 줄, 아래에 왼쪽 눈금·격자·그림.
 *
 * 범례를 그림 위에 겹쳐 놓으면 제목 줄의 큰 값과 부딪히므로, 자리를 따로 한 줄 내준다.
 */
function Pane({
  grow,
  ticks,
  legend,
  window,
  selected,
  children,
}: {
  /** 두 칸의 높이 비율 (와이어프레임의 210 : 135) */
  grow: number
  ticks: { ratio: number; label: string }[]
  legend: {
    label: string
    color: string
    line?: 'solid' | 'dashed'
    area?: boolean
  }[]
  window: TimeWindow
  selected: ResponsePoint | null
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-col" style={{ flex: `${grow} 1 0%` }}>
      <div className="flex h-4 shrink-0 items-center justify-end gap-3 pr-10 pl-1 text-xs text-result-label">
        <ul className="flex gap-3 text-result-label">
          {legend.map((item) => (
            <li key={item.label} className="flex items-center gap-1 whitespace-nowrap">
              <span
                aria-hidden
                className={cn(
                  'inline-block',
                  item.line
                    ? 'w-3.5 border-t-2'
                    : item.area
                      ? 'h-2 w-3 rounded-[1px]'
                      : 'size-1.5 rounded-full',
                  item.line === 'dashed' && 'border-dashed',
                )}
                style={item.line ? { borderColor: item.color } : { backgroundColor: item.color }}
              />
              {item.label}
            </li>
          ))}
        </ul>
      </div>
      {/*
        맨 위 눈금 글자가 위 줄로 반쯤 올라오므로, 축 이름과 겹치지 않게 한 칸 띄운다.
        점을 누르면 Recharts가 그래프 레이어(g[tabindex])에 포커스를 줘서 브라우저 포커스 테두리가 잠깐
        가로선처럼 비친다. 점 선택은 버튼이 따로 있어 그래프 자체의 포커스 표시는 끈다
      */}
      <div
        data-time-plot
        className="relative mt-3 mr-10 ml-12 min-h-0 flex-1 cursor-crosshair short:mt-2 [&_.recharts-surface]:cursor-crosshair [&_.recharts-wrapper]:outline-none [&_.recharts-wrapper_*]:outline-none"
      >
        {ticks.map((tick) => (
          <div
            key={tick.ratio}
            aria-hidden
            className={cn(
              'absolute inset-x-0 border-t',
              tick.ratio === 0 ? 'border-line' : 'border-dashed border-line',
            )}
            style={{ bottom: `${tick.ratio * 100}%` }}
          >
            <span className="absolute -top-2 right-full pr-1.5 text-xs leading-4 text-result-muted">
              {tick.label}
            </span>
          </div>
        ))}
        {children}
        {selected && (
          <div
            aria-hidden
            data-selection-line
            className="pointer-events-none absolute inset-y-0 border-l border-dashed border-ink/50"
            style={{ left: `${window.ratio(Date.parse(selected.at)) * 100}%` }}
          />
        )}
      </div>
    </div>
  )
}

/** 두 차트 아래에 한 번만 두는 가로축 눈금 */
function AxisRow({ window }: { window: TimeWindow }) {
  return (
    <div className="relative mr-10 ml-12 h-4 shrink-0">
      {window.ticks.map((at) => (
        <span
          key={at}
          className="absolute top-0.5 -translate-x-1/2 text-xs text-result-muted"
          style={{ left: `${window.ratio(at) * 100}%` }}
        >
          {formatClock(at, false)}
        </span>
      ))}
    </div>
  )
}

/** 두 차트가 함께 쓰는 가로축 */
interface TimeWindow {
  from: number
  to: number
  /** 시각을 0~1 가로 위치로 */
  ratio: (at: number) => number
  /** 10분마다 서는 눈금 */
  ticks: number[]
}

function toWindow(
  points: ResponsePoints | null | undefined,
  measuredAt: string | undefined,
): TimeWindow | null {
  // 산점도가 구간을 정한다. 산점도가 없으면 추이의 마지막 1시간으로 맞춘다
  const to = Date.parse(points?.to ?? measuredAt ?? '')
  const from = Date.parse(points?.from ?? '') || to - HOUR_MS
  if (!Number.isFinite(to) || !Number.isFinite(from) || to <= from) return null

  const ticks: number[] = []
  // 양 끝 눈금은 라벨이 잘리므로 2분 안쪽만 쓴다
  for (
    let at = Math.ceil((from + 120_000) / TICK_MS) * TICK_MS;
    at <= to - 120_000;
    at += TICK_MS
  ) {
    ticks.push(at)
  }
  return { from, to, ratio: (at) => (at - from) / (to - from), ticks }
}

function toTrafficSeries(
  traffic: DashboardChart | undefined,
  measuredAt: string | undefined,
  seriesId: string,
  window: TimeWindow | null,
): WindowPoint[] {
  if (!traffic || !measuredAt || window === null) return []
  return sliceTrafficWindow(traffic, measuredAt, seriesId, window.from, window.to)
}

function lastValue(points: WindowPoint[]) {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const value = points[index].value
    if (value !== null) return value
  }
  return null
}

/**
 * 제목 줄의 `응답시간 현재`.
 *
 * 마지막 1분에 든 점들의 평균이고, 호출 수로 무게를 준다. 그냥 평균을 내면 한 번만 돈 느린
 * 쿼리가 수천 번 돈 빠른 쿼리와 같은 무게가 된다.
 */
function currentMs(dots: ResponsePoint[]) {
  if (dots.length === 0) return null
  const last = Math.max(...dots.map((dot) => Date.parse(dot.at)))
  const latest = dots.filter((dot) => Date.parse(dot.at) === last)
  const calls = latest.reduce((sum, dot) => sum + Math.max(dot.calls, 1), 0)
  const total = latest.reduce((sum, dot) => sum + dot.ms * Math.max(dot.calls, 1), 0)
  return calls === 0 ? null : Math.round(total / calls)
}

/** 점 하나를 가리키는 값. 같은 시각, 쿼리, 사용자면 같은 점이다 (`isSame`과 같은 기준) */
function pointKey(point: ResponsePoint) {
  return `${point.at}|${point.queryId}|${point.user}`
}

function isSame(a: ResponsePoint, b: ResponsePoint) {
  return a.at === b.at && a.queryId === b.queryId && a.user === b.user
}
