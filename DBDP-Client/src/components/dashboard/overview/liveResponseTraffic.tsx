import { type RefObject, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Area, AreaChart, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts'

import { formatClock, type LiveSeries, minuteTicks, niceMax } from '@/api/liveSeries'
import type { ResponsePoint, ResponsePoints } from '@/api/types'
import { cn } from '@/lib/utils'

import { HeaderValue } from './headerValue'
import { LiveHead } from './liveHead'
import { prefersMotion } from './motionPreference'
import { HoverLabel, type PointWindow, SelectedSummary } from './responsePointCards'
import { Tile, TileMessage } from './tile'
import { inDrawOrder, RESPONSE_DOT, TONE } from './tones'

/** 보여 주는 구간 (ms). 실시간 지표 API가 주는 최근 5분과 같다 */
const RANGE_MS = 5 * 60_000
/** 점 간격을 알 수 없을 때 쓰는 값 (ms). 실시간 지표 API의 간격과 같다 */
const FALLBACK_STEP_MS = 2_000
/** 흐르는 판이 보이는 구간보다 앞뒤로 더 가진 여유 (점 간격 배수). 새 점이 늦게 와도 왼쪽 끝이 비지 않는다 */
const SLACK_STEPS = 3
/**
 * 서버 시각과 브라우저 시각의 차이 추정을 한 번 받을 때마다 낮출 수 있는 최대 폭 (ms).
 * 가장 빨리 도착한 응답을 기준으로 삼되, 기준이 너무 앞서 있으면 조금씩 따라 내려온다
 */
const CLOCK_DRIFT_MS = 200

const RESPONSE_COLOR = 'var(--color-result-body)'
const QPS_COLOR = 'var(--color-brand)'
const TPS_COLOR = 'var(--color-ink-tertiary)'

type Point = LiveSeries['points'][number]

/** 실시간 그래프의 가로 구간. 흐르는 동안 왼쪽 끝이 비지 않게 여유(`slack`)만큼 더 앞에서 시작한다 */
interface FlowWindow {
  from: number
  to: number
  step: number
  slack: number
  /** 이 시각까지는 1분 평균 점이다. 없으면 null */
  minuteUntil: number | null
}

interface LiveResponseTrafficProps {
  /** 실시간 지표(응답 시간, QPS, TPS). 수집하지 않는 DB면 null, 아직 못 받았으면 undefined */
  series: LiveSeries[] | null | undefined
  /** 쿼리별 1분 평균 점(최근 1시간 보기와 같은 값). 이 중 보이는 5분만 그린다 */
  points: ResponsePoints | null | undefined
  /** 한 번도 못 받고 실패했을 때 문구 */
  errorMessage: string | null
  /** 제목 옆 기간 전환 */
  toggle: ReactNode
}

/**
 * 응답 시간과 트래픽의 **실시간 5분** 보기. 위젯의 기본 보기다.
 *
 * `GET /metrics/live`가 2초마다 주는 최근 5분 값을 그린다. 가로축은 받은 값이 아니라 **시계를 따라**
 * 일정하게 왼쪽으로 흐른다. 백엔드의 2초 수집과 화면의 2초 요청은 서로 어긋나서 새 점이 없는 요청도,
 * 두 점이 한꺼번에 오는 요청도 있는데, 시계를 따르면 그래도 멈추거나 튀지 않는다. 오른쪽 끝은 가장
 * 최근 점이 막 들어오는 자리라 한 칸 늦게 둔다. 받은 점만 그리고 사이 값은 지어내지 않는다.
 *
 * 처음 열면 백엔드가 그때 2초 수집을 시작해서, 그 앞은 1분 수집으로 채운 1분 평균 점이 온다.
 * 그 구간은 선을 흐리게 하고 경계에 `1분 평균`을 적는다.
 *
 * 최근 1시간 보기와 마찬가지로 두 그래프가 가로축 하나를 같이 쓴다. 응답이 튄 순간 트래픽도
 * 늘었는지 세로로 한 번에 본다.
 *
 * 2초 평균 선만 있으면 쿼리 하나가 튀어도 평균에 묻힌다. 그래서 최근 1시간 보기의 **쿼리별 1분 평균
 * 점**을 같은 5분만 골라 선 위에 찍는다. 색 기준(쿼리별 평소의 1.5배, 2.5배)과 요약, 분석 버튼도 같다.
 * 점은 1분 간격이고 30초마다 받으므로 선보다 늦게 나타난다. 점을 눌러 요약을 여는 동안에는 그래프를
 * 멈춰 요약이 흘러가지 않게 한다.
 *
 * 화면을 연 뒤 새로 들어온 1.5배, 2.5배 점은 링이 몇 번 퍼져서 눈에 띈다. 머리줄 배지는 보이는 5분 안의
 * 이상치 개수(백엔드 tone 기준)를 보여 주고, 누르면 가장 최근 이상치 요약을 연다.
 */
export function LiveResponseTraffic({
  series: liveSeries,
  points: livePoints,
  errorMessage,
  toggle,
}: LiveResponseTrafficProps) {
  // 고른 점과, 고른 순간의 그래프. 요약을 여는 동안에는 이 그림으로 멈춰 둔다
  const [selected, setSelected] = useState<{
    point: ResponsePoint
    series: LiveSeries[] | null | undefined
    points: ResponsePoints | null | undefined
  } | null>(null)
  const [hovered, setHovered] = useState<ResponsePoint | null>(null)
  const series = selected ? selected.series : liveSeries
  const points = selected ? selected.points : livePoints
  const response = series?.find((item) => item.metric === 'response')
  const qps = series?.find((item) => item.metric === 'qps')
  const tps = series?.find((item) => item.metric === 'tps')
  const base = response ?? qps
  const step = base?.step ?? FALLBACK_STEP_MS
  const window: FlowWindow | null = base
    ? {
        from: base.to - RANGE_MS - step * SLACK_STEPS,
        to: base.to,
        step,
        slack: step * SLACK_STEPS,
        minuteUntil: base.minuteUntil,
      }
    : null

  // 서버 시각 - 브라우저 시각. 가장 최근 점의 시각과 받은 때로 어림한다
  const clock = useRef<number | null>(null)
  const latestAt = base?.to ?? null
  useEffect(() => {
    if (latestAt === null) return
    const lead = latestAt - Date.now()
    clock.current = clock.current === null ? lead : Math.max(lead, clock.current - CLOCK_DRIFT_MS)
  }, [latestAt])

  const empty =
    series === null
      ? '수집한 지표가 아직 없습니다'
      : series === undefined
        ? (errorMessage ?? '불러오는 중…')
        : !series.some((item) => item.points.some((point) => point.value !== null))
          ? '실시간 수집을 시작했어요. 2초마다 값이 쌓여요'
          : null

  // 처음 받은 점들. 이 뒤로 새로 들어온 이상치 점에만 퍼지는 링을 붙여 눈에 띄게 한다
  const [initialKeys, setInitialKeys] = useState<Set<string> | null>(null)
  if (initialKeys === null && livePoints) {
    setInitialKeys(new Set(livePoints.points.map(dotKey)))
  }

  const dots = window ? dotsIn(points, window) : []
  const outliers = window
    ? dots.filter(({ point, at }) => point.tone !== 'normal' && at >= window.to - RANGE_MS)
    : []
  const responseTop = niceMax(
    Math.max(response?.peak?.value ?? 1, ...dots.map((dot) => dot.point.ms)),
  )
  const pointWindow: PointWindow | null = window
    ? {
        from: window.from,
        to: window.to,
        ratio: (at) => (at - window.from) / (window.to - window.from),
      }
    : null
  const trafficTop = niceMax(Math.max(qps?.peak?.value ?? 0, tps?.peak?.value ?? 0, 1))
  const responseParts = splitAt(response?.points, window?.minuteUntil ?? null)
  const qpsParts = splitAt(qps?.points, window?.minuteUntil ?? null)
  const tpsParts = splitAt(tps?.points, window?.minuteUntil ?? null)

  return (
    <>
      <Tile
        title="응답 시간"
        unitLabel="ms"
        tag={toggle}
        className="flex-[21] rounded-none border-0 bg-transparent p-0 shadow-none short:py-0"
        aside={
          <span className="flex items-center gap-3">
            {window && !empty && points && (
              <OutlierBadge
                outliers={outliers}
                onOpen={(point) => setSelected({ point, series, points })}
              />
            )}
            <HeaderValue
              label="현재"
              value={response?.latest == null ? '-' : String(Math.round(response.latest))}
              unit="ms"
            />
          </span>
        }
      >
        {window && !empty ? (
          <LivePane
            grow={21}
            top={responseTop}
            legend={[
              { label: '2초 평균', color: RESPONSE_COLOR },
              { label: '쿼리별 1분 평균', color: RESPONSE_DOT.normal, dot: true },
              { label: '1.5배 이상', color: TONE.warning, dot: true },
              { label: '2.5배 이상', color: TONE.critical, dot: true },
            ]}
            window={window}
            clock={clock}
            paused={selected !== null}
            raised={selected !== null}
            overlay={
              pointWindow && (
                <>
                  {dots.map(({ point, at }) => {
                    const fresh = initialKeys !== null && !initialKeys.has(dotKey(point))
                    return (
                      <button
                        key={dotKey(point)}
                        type="button"
                        aria-label={`${formatClock(at, false)} ${Math.round(point.ms)} ms ${point.user} 쿼리 요약 열기`}
                        className={cn(
                          'absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white transition-[scale] hover:scale-150',
                          fresh && 'animate-point-pop motion-reduce:animate-none',
                        )}
                        style={{
                          left: `${pointWindow.ratio(at) * 100}%`,
                          top: `${(1 - Math.min(point.ms / responseTop, 1)) * 100}%`,
                          backgroundColor: RESPONSE_DOT[point.tone],
                          color: RESPONSE_DOT[point.tone],
                        }}
                        onPointerEnter={() => setHovered(point)}
                        onPointerLeave={() =>
                          setHovered((current) =>
                            current && dotKey(current) === dotKey(point) ? null : current,
                          )
                        }
                        onClick={() => setSelected({ point, series, points })}
                      >
                        {fresh && point.tone !== 'normal' && (
                          <span
                            aria-hidden
                            className="pointer-events-none absolute -inset-px animate-live-ping rounded-full bg-current motion-reduce:hidden"
                            style={{ animationIterationCount: 4 }}
                          />
                        )}
                      </button>
                    )
                  })}
                  {hovered && !selected && (
                    <HoverLabel point={hovered} window={pointWindow} top={responseTop} />
                  )}
                  {selected && (
                    <SelectedSummary
                      point={selected.point}
                      window={pointWindow}
                      top={responseTop}
                      onClose={() => setSelected(null)}
                    />
                  )}
                </>
              )
            }
            line={response?.points}
            headColor={RESPONSE_COLOR}
            labelMinute
          >
            <AreaChart margin={NO_MARGIN} accessibilityLayer={false}>
              <TimeAxis window={window} />
              <YAxis hide type="number" domain={[0, responseTop]} allowDataOverflow />
              {responseParts.map((part) => (
                <Area
                  key={part.key}
                  data={part.points}
                  dataKey="value"
                  type="monotoneX"
                  stroke={RESPONSE_COLOR}
                  strokeOpacity={part.minute ? MINUTE_OPACITY : 1}
                  strokeWidth={1.5}
                  fill="var(--color-brand-subtle)"
                  fillOpacity={part.minute ? 0.35 : 0.7}
                  isAnimationActive={false}
                  activeDot={false}
                />
              ))}
            </AreaChart>
          </LivePane>
        ) : (
          <TileMessage error={Boolean(errorMessage) && series === undefined}>{empty}</TileMessage>
        )}
      </Tile>
      <Tile
        title="트래픽"
        unitLabel="초당 처리량"
        className="flex-[13] rounded-none border-0 bg-transparent p-0 shadow-none short:py-0"
        aside={
          <HeaderValue
            label="현재"
            value={qps?.latest == null ? '-' : qps.latest.toFixed(1)}
            unit="QPS"
          />
        }
      >
        {window && !empty ? (
          <>
            <LivePane
              grow={13}
              top={trafficTop}
              legend={[
                { label: 'QPS (쿼리/s)', color: QPS_COLOR },
                { label: 'TPS (트랜잭션/s)', color: TPS_COLOR, dashed: true },
              ]}
              window={window}
              clock={clock}
              paused={selected !== null}
              line={qps?.points}
              headColor={QPS_COLOR}
            >
              <LineChart margin={NO_MARGIN} accessibilityLayer={false}>
                <TimeAxis window={window} />
                <YAxis hide type="number" domain={[0, trafficTop]} allowDataOverflow />
                {qpsParts.map((part) => (
                  <Line
                    key={`qps-${part.key}`}
                    data={part.points}
                    dataKey="value"
                    stroke={QPS_COLOR}
                    strokeOpacity={part.minute ? MINUTE_OPACITY : 1}
                    strokeWidth={2}
                    dot={false}
                    activeDot={false}
                    isAnimationActive={false}
                  />
                ))}
                {tpsParts.map((part) => (
                  <Line
                    key={`tps-${part.key}`}
                    data={part.points}
                    dataKey="value"
                    stroke={TPS_COLOR}
                    strokeOpacity={part.minute ? MINUTE_OPACITY : 1}
                    strokeDasharray="4 3"
                    strokeWidth={1.5}
                    dot={false}
                    activeDot={false}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </LivePane>
            <LiveAxis window={window} clock={clock} paused={selected !== null} />
          </>
        ) : (
          <TileMessage>{empty}</TileMessage>
        )}
      </Tile>
    </>
  )
}

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 }
/** 1분 평균 구간 선의 진하기. 2초 간격 구간과 구분되게 흐리게 둔다 */
const MINUTE_OPACITY = 0.4

function TimeAxis({ window }: { window: FlowWindow }) {
  return (
    <XAxis hide type="number" dataKey="at" domain={[window.from, window.to]} allowDataOverflow />
  )
}

/**
 * 시계를 따라 왼쪽으로 흐르는 판.
 *
 * 판은 보이는 칸보다 여유(`slack`)만큼 넓고, 오른쪽 끝이 가장 최근 점의 시각이다. 매 프레임
 * "지금 보여야 할 오른쪽 끝 시각"과 가장 최근 점 시각의 차이만큼 옮긴다(React를 다시 그리지 않는다).
 * 새 점이 오래 오지 않으면 여유만큼만 흐르고 멈춘다. 움직임 줄이기 설정에서는 흐르지 않고 값이 올 때마다
 * 바로 바뀐다.
 */
function Flow({
  window,
  clock,
  paused,
  onTick,
  children,
}: {
  window: FlowWindow
  clock: RefObject<number | null>
  /** 점 요약을 여는 동안 멈춘다 */
  paused: boolean
  /** 매 프레임 지금 보이는 오른쪽 끝 시각을 받는다. 끝점을 선 위로 옮길 때 쓴다 */
  onTick?: (end: number) => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const tickRef = useRef(onTick)
  useLayoutEffect(() => {
    tickRef.current = onTick
  })
  const span = window.to - window.from
  // 새 값이 오면 판이 다시 그려진다. 화면에 그려지기 전에 위치를 맞춰야 한 프레임 튀지 않는다
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || paused || !prefersMotion()) return
    let frame = 0
    const tick = () => {
      const lead = clock.current
      if (lead !== null) {
        // 지금 보여야 할 오른쪽 끝 시각. 가장 최근 점이 막 들어오는 자리라 한 칸 늦게 둔다
        const end = Date.now() + lead - window.step
        const offset = Math.min(window.slack, Math.max(-window.slack, end - window.to))
        element.style.transform = `translateX(${(-offset / span) * 100}%)`
        tickRef.current?.(window.to + offset)
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [window.to, window.step, window.slack, span, clock, paused])

  return (
    <div
      ref={ref}
      className="absolute inset-y-0"
      style={{
        left: `${(-window.slack / RANGE_MS) * 100}%`,
        width: `${(span / RANGE_MS) * 100}%`,
      }}
    >
      {children}
    </div>
  )
}

/**
 * 그래프 칸 하나. 최근 1시간 보기의 칸과 같은 자리(범례 줄, 왼쪽 눈금, 격자)를 쓴다.
 * 흐르는 판은 왼쪽 끝에서 자르고, 오른쪽은 막 들어오는 점이 보이게 조금 남긴다.
 */
function LivePane({
  grow,
  top,
  legend,
  window,
  clock,
  paused,
  line,
  headColor,
  labelMinute = false,
  raised = false,
  overlay,
  children,
}: {
  grow: number
  top: number
  /** `dot`이면 선 대신 점으로 그린다 */
  legend: { label: string; color: string; dashed?: boolean; dot?: boolean }[]
  window: FlowWindow
  clock: RefObject<number | null>
  paused: boolean
  /** 그래프와 같이 흐르는 HTML 층(쿼리별 점, 요약) */
  overlay?: ReactNode
  /** 점 요약이 열려 있다. 칸보다 긴 요약이 아래에서 잘리지 않고 아래 칸 위에 뜨게 한다 */
  raised?: boolean
  /** 끝점을 붙일 선의 점들 */
  line: Point[] | undefined
  headColor: string
  /** 1분 평균 구간 경계에 `1분 평균`을 적는다. 위 칸에만 적는다 */
  labelMinute?: boolean
  children: React.ReactElement
}) {
  const span = window.to - window.from
  const xOf = (at: number) => `${((at - window.from) / span) * 100}%`
  const last = lastPoint(line)
  const head = useRef<HTMLSpanElement>(null)
  // 끝점은 판 밖에 두고, 지금 보이는 오른쪽 끝(새 값이 밀려 들어오는 자리)에서 선을 따라 움직인다.
  // 새 값이 와도 끝점이 다음 값으로 순간 이동하지 않고, 선이 오른쪽에서 이어서 들어온다
  const moveHead = (end: number) => {
    const element = head.current
    if (!element || !last) return
    const at = Math.min(end, last.at)
    const value = valueAt(line ?? [], at)
    element.style.display = value === null ? 'none' : ''
    if (value === null) return
    element.style.left = `${100 - ((end - at) / RANGE_MS) * 100}%`
    element.style.top = `${(1 - Math.min(value / top, 1)) * 100}%`
  }
  return (
    <div className="flex min-h-0 flex-col" style={{ flex: `${grow} 1 0%` }}>
      <div className="flex h-4 shrink-0 items-center justify-end gap-3 pr-10 pl-1 text-xs text-result-label">
        <ul className="flex gap-3">
          {legend.map((item) => (
            <li key={item.label} className="flex items-center gap-1 whitespace-nowrap">
              {item.dot ? (
                <span
                  aria-hidden
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
              ) : (
                <span
                  aria-hidden
                  className={cn('inline-block w-3.5 border-t-2', item.dashed && 'border-dashed')}
                  style={{ borderColor: item.color }}
                />
              )}
              {item.label}
            </li>
          ))}
        </ul>
      </div>
      <div className="relative mt-3 mr-10 ml-12 min-h-0 flex-1 short:mt-2">
        {[0, 0.5, 1].map((ratio) => (
          <div
            key={ratio}
            aria-hidden
            className={cn(
              'absolute inset-x-0 border-t',
              ratio === 0 ? 'border-line' : 'border-dashed border-line',
            )}
            style={{ bottom: `${ratio * 100}%` }}
          >
            <span className="absolute -top-2 right-full pr-1.5 text-xs leading-4 text-result-muted">
              {Math.round(top * ratio).toLocaleString('ko-KR')}
            </span>
          </div>
        ))}
        {/* 오른쪽은 딱 잘라 새 구간이 경계 밖에서 밀려 들어오게 한다.
            요약이 열리면 아래는 자르지 않고 아래 칸(트래픽) 위로 올린다 */}
        <div
          className={cn(
            'absolute inset-0',
            raised
              ? 'z-10 [clip-path:inset(-16px_0_-100vh_0)]'
              : '[clip-path:inset(-16px_0_-16px_0)]',
          )}
        >
          <Flow window={window} clock={clock} paused={paused} onTick={moveHead}>
            <div className="absolute inset-0">
              <ResponsiveContainer width="100%" height="100%">
                {children}
              </ResponsiveContainer>
            </div>
            {window.minuteUntil !== null && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 border-l border-dashed border-result-faint"
                style={{ left: xOf(window.minuteUntil) }}
              >
                {labelMinute && (
                  <span className="absolute top-1 right-1.5 text-[11px] whitespace-nowrap text-result-muted">
                    1분 평균
                  </span>
                )}
              </div>
            )}
            {overlay}
          </Flow>
        </div>
        {last && (
          // 움직임을 줄인 설정에서는 판이 흐르지 않으므로 처음 자리(가장 최근 값)에 그대로 둔다
          <span
            ref={head}
            className="absolute size-0"
            style={{
              left: `${100 - ((window.to - last.at) / RANGE_MS) * 100}%`,
              top: `${(1 - Math.min(last.value / top, 1)) * 100}%`,
            }}
          >
            <LiveHead left="0" top="0" color={headColor} />
          </span>
        )}
      </div>
    </div>
  )
}

/** 두 그래프 아래의 시각 눈금. 그래프와 같이 흐른다 */
function LiveAxis({
  window,
  clock,
  paused,
}: {
  window: FlowWindow
  clock: RefObject<number | null>
  paused: boolean
}) {
  const span = window.to - window.from
  return (
    <div className="relative mr-10 ml-12 h-4 shrink-0 overflow-hidden">
      <Flow window={window} clock={clock} paused={paused}>
        {minuteTicks(window.from, window.to).map((at) => (
          <span
            key={at}
            className="absolute top-0.5 -translate-x-1/2 text-xs text-result-muted"
            style={{ left: `${((at - window.from) / span) * 100}%` }}
          >
            {formatClock(at, false)}
          </span>
        ))}
      </Flow>
    </div>
  )
}

/**
 * 1분 평균 구간과 2초 간격 구간으로 나눈다. 경계 점(첫 2초 점)은 양쪽에 다 넣어 선이 끊기지 않게 한다.
 * 1분 평균 구간이 없으면 한 덩어리다
 */
function splitAt(points: Point[] | undefined, minuteUntil: number | null) {
  const all = points ?? []
  if (minuteUntil === null) return [{ key: 'live', minute: false, points: all }]
  return [
    { key: 'minute', minute: true, points: all.filter((point) => point.at <= minuteUntil) },
    { key: 'live', minute: false, points: all.filter((point) => point.at >= minuteUntil) },
  ]
}

/** 점 하나를 가리키는 키. 같은 1분, 같은 쿼리, 같은 사용자면 같은 점이다 */
function dotKey(point: ResponsePoint) {
  return `${point.at}-${point.queryId}-${point.user}`
}

/**
 * 머리줄 배지. 보이는 5분 안에서 백엔드가 warn, critical로 준 점의 개수다. 숫자를 따로 계산하지 않고
 * 받은 tone만 센다. 누르면 가장 최근 이상치의 요약을 연다. 2.5배 이상이 하나라도 있으면 빨강이다.
 */
function OutlierBadge({
  outliers,
  onOpen,
}: {
  outliers: { point: ResponsePoint; at: number }[]
  onOpen: (point: ResponsePoint) => void
}) {
  const latest = outliers.reduce<(typeof outliers)[number] | null>(
    (found, item) => (found === null || item.at > found.at ? item : found),
    null,
  )
  const critical = outliers.some(({ point }) => point.tone === 'critical')
  return (
    <span aria-live="polite" className="flex">
      {latest ? (
        <button
          type="button"
          onClick={() => onOpen(latest.point)}
          className={cn(
            'flex items-center gap-1.5 rounded-xs px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors',
            critical
              ? 'bg-result-bad-bg text-result-bad-text hover:bg-result-bad-bg/70'
              : 'bg-result-warn-bg text-result-warn-text hover:bg-result-warn-bg/70',
          )}
        >
          <span
            aria-hidden
            className="size-1.5 rounded-full"
            style={{ backgroundColor: critical ? TONE.critical : TONE.warning }}
          />
          최근 5분 이상치 {outliers.length}개
        </button>
      ) : (
        <span className="rounded-xs bg-result-chip px-2 py-0.5 text-xs whitespace-nowrap text-result-sub">
          최근 5분 이상치 없음
        </span>
      )}
    </span>
  )
}

/** 흐르는 판 안에 드는 쿼리별 점. 느린 점이 위에 오게 평소 점부터 그린다 */
function dotsIn(points: ResponsePoints | null | undefined, window: FlowWindow) {
  return inDrawOrder(points?.points ?? [])
    .map((point) => ({ point, at: Date.parse(point.at) }))
    .filter(({ at }) => at >= window.from && at <= window.to)
}

/** 시각 `at`에서 선의 높이. 앞뒤 받은 값 사이를 곧게 잇는다. 값이 비어 선이 끊긴 자리면 null */
function valueAt(points: Point[], at: number) {
  const after = points.findIndex((point) => point.at >= at)
  if (after === -1) return null
  const next = points[after]
  if (next.at === at) return next.value
  const previous = points[after - 1]
  if (!previous || previous.value === null || next.value === null) return null
  return (
    previous.value + ((next.value - previous.value) * (at - previous.at)) / (next.at - previous.at)
  )
}

function lastPoint(points: Point[] | undefined) {
  const point = points?.findLast((item) => item.value !== null)
  return point && point.value !== null ? { at: point.at, value: point.value } : null
}
