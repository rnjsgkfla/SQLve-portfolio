import { useEffect } from 'react'
import { Bell } from 'lucide-react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'

import { NORMAL_DOT, TONE } from '@/components/dashboard/overview/tones'

import { SceneHeader } from './sceneHeader'
import { rise } from './sceneMotion'

/* 모니터링: 실제 대시보드의 `응답 시간` 그래프를 줄여 그린다. 점 하나는 쿼리 하나의 1분 평균,
   중앙값~p95 띠와 중앙값 선은 실제처럼 부드러운 곡선(monotoneX), 전체 평균 점선, 위쪽 느린 구간.
   왼쪽부터 실시간처럼 그려지다가 끝에서 느린 점이 몰리면, 모니터링 에이전트의 장애 감지 알림과
   장애 진단 보고서 알림이 차례로 들어온다 */

/** 실제 그래프와 같은 점 색. 대시보드 색이 바뀌면 같이 바뀐다 */
const DOT = { normal: NORMAL_DOT, warn: TONE.warning, critical: TONE.critical } as const

/** 전체 평균(ms)과 느린 구간 기준(평균의 1.5배, 실제 그래프와 같은 배수) */
const AVERAGE = 230
const SLOW = AVERAGE * 1.5
const MAX = 560

/** 쿼리 네 개의 평소 응답 시간(ms). 점 색은 실제 그래프처럼 그 쿼리의 평소 대비 배수로 정한다 */
const USUAL = [150, 195, 235, 275]

/**
 * 분마다 쿼리 네 개의 1분 평균(ms). 끝의 여섯 분에 앞의 두 쿼리가 느려진다.
 * 첫 쿼리는 평소의 3배까지(빨강), 둘째 쿼리는 2배 남짓까지(주황) 올라간다
 */
const MINUTES = 30
const SPIKE_FROM = 24
const SPIKE_TO = [3, 2.2, 1, 1]
const COLUMNS = Array.from({ length: MINUTES }, (_, m) => {
  const wobble = (k: number) => Math.abs(Math.sin(m * 12.9898 + k * 78.233)) // 0~1, 늘 같은 값
  const up = m < SPIKE_FROM ? 0 : (m - SPIKE_FROM + 1) / (MINUTES - SPIKE_FROM)
  return USUAL.map((usual, k) => {
    const factor = 1 + (SPIKE_TO[k] - 1) * up
    return { ms: usual * factor * (0.82 + wobble(k + 1) * 0.3), usual }
  })
})

/** 실제 그래프처럼 앞뒤 2분씩 묶어 중앙값과 p95를 구한다 */
const BAND = COLUMNS.map((_, m) => {
  const values = COLUMNS.slice(Math.max(0, m - 2), m + 3)
    .flat()
    .map((dot) => dot.ms)
    .sort((a, b) => a - b)
  const at = (q: number) => values[Math.round(q * (values.length - 1))]
  return { p50: at(0.5), p95: at(0.95) }
})

/** 실제 그래프의 점 색: 그 쿼리의 평소 대비 1.5배 이상 주황, 2.5배 이상 빨강 */
function toneOf(ms: number, usual: number): keyof typeof DOT {
  if (ms >= usual * 2.5) return 'critical'
  if (ms >= usual * 1.5) return 'warn'
  return 'normal'
}

/* 그림 좌표: 왼쪽에 눈금 글자 자리를 두고 그 오른쪽이 그래프 판이다 */
const W = 320
const H = 120
const LEFT = 30
const PLOT_W = W - LEFT
const x = (m: number) => LEFT + 6 + (m / (MINUTES - 1)) * (PLOT_W - 12)
const y = (ms: number) => (1 - ms / MAX) * H
const TICKS = [0, 0.25, 0.5, 0.75, 1]

/** d3 curveMonotoneX와 같은 곡선: 점 사이를 넘치지 않게 부드럽게 잇는다 */
function monotone(points: [number, number][], move = true) {
  const n = points.length
  const slope = (i: number) => (points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0])
  const tangent = points.map((_, i) => {
    if (i === 0) return slope(0)
    if (i === n - 1) return slope(n - 2)
    const s0 = slope(i - 1)
    const s1 = slope(i)
    if (s0 * s1 <= 0) return 0
    const h0 = points[i][0] - points[i - 1][0]
    const h1 = points[i + 1][0] - points[i][0]
    const p = (s0 * h1 + s1 * h0) / (h0 + h1)
    return Math.sign(s0) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) * 2
  })
  let d = `${move ? 'M' : 'L'}${points[0][0]},${points[0][1]}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[i + 1]
    const h = (x1 - x0) / 3
    d += ` C${x0 + h},${y0 + tangent[i] * h} ${x1 - h},${y1 - tangent[i + 1] * h} ${x1},${y1}`
  }
  return d
}

/** 현재 값으로 보여 줄 분마다의 중앙값 */
const MEDIANS = BAND.map((b) => b.p50)

const P50 = BAND.map((b, m) => [x(m), y(b.p50)] as [number, number])
const P95 = BAND.map((b, m) => [x(m), y(b.p95)] as [number, number])
const MEDIAN_PATH = monotone(P50)
const BAND_PATH = `${monotone(P95)} ${monotone([...P50].reverse(), false)} Z`

const DRAW_AT = 0.3
const DRAW_FOR = 2.6
const SPIKE_AT = DRAW_AT + (DRAW_FOR * SPIKE_FROM) / (MINUTES - 1)
const LAST_AT = DRAW_AT + DRAW_FOR
const ALERT_AT = LAST_AT + 0.3
const REPORT_AT = ALERT_AT + 1.1

const LEGEND = [
  { label: '쿼리별 평소 1.5배 미만', color: DOT.normal },
  { label: '1.5배 이상', color: DOT.warn },
  { label: '2.5배 이상', color: DOT.critical },
]

/** 그래프 오른쪽 위의 현재 값(중앙값). 선이 그려지는 동안 함께 바뀐다 */
function CurrentValue() {
  const reduce = useReducedMotion()
  const value = useMotionValue(reduce ? MEDIANS[MINUTES - 1] : MEDIANS[0])
  const text = useTransform(value, (v) => `${Math.round(v)}`)
  useEffect(() => {
    if (reduce) return
    const controls = animate(value, MEDIANS, { duration: DRAW_FOR, delay: DRAW_AT, ease: 'linear' })
    return () => controls.stop()
  }, [reduce, value])
  return <motion.span>{text}</motion.span>
}

export function MonitorScene() {
  const reduce = useReducedMotion()
  const last = COLUMNS[MINUTES - 1]
  const lastMs = Math.max(...last.map((dot) => dot.ms))
  return (
    <div>
      <SceneHeader title="대시보드" />
      <motion.section
        className="rounded-md border border-result-line p-4"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={0}
      >
        <div className="mb-2 flex items-center gap-2">
          <span className="text-[13px] font-semibold text-result-ink">응답 시간</span>
          <span className="text-[11px] text-result-muted">ms</span>
          <span className="rounded-xs bg-result-chip px-1.5 py-0.5 text-[10.5px] text-result-label">
            최근 30분
          </span>
          <span className="flex items-center gap-1 text-[10.5px] font-semibold text-result-label">
            <motion.span
              className="size-1.5 rounded-full bg-state-good"
              animate={reduce ? undefined : { opacity: [1, 0.25, 1] }}
              transition={{ duration: 1.2, repeat: Infinity }}
            />
            LIVE
          </span>
          <span className="ml-auto flex items-baseline gap-1 text-[11px] text-result-muted">
            현재
            <motion.span
              className="font-mono text-sm font-semibold"
              initial={{ color: 'var(--color-result-ink)' }}
              animate={{ color: 'var(--color-result-bad-text)' }}
              transition={{ delay: SPIKE_AT + 0.6, duration: 0.3 }}
            >
              <CurrentValue />
            </motion.span>
            ms
          </span>
        </div>
        <ul className="mb-2 flex flex-wrap justify-end gap-x-3 gap-y-1 text-[10.5px] text-result-label">
          {LEGEND.map((item) => (
            <li key={item.label} className="flex items-center gap-1 whitespace-nowrap">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: item.color }} />
              {item.label}
            </li>
          ))}
        </ul>
        <svg viewBox={`-2 -6 ${W + 4} ${H + 12}`} className="h-32 w-full overflow-visible">
          <defs>
            <clipPath id="intro-live-clip">
              <motion.rect
                x={LEFT}
                y={-8}
                height={H + 16}
                initial={{ width: 0 }}
                animate={{ width: PLOT_W }}
                transition={{ delay: DRAW_AT, duration: DRAW_FOR, ease: 'linear' }}
              />
            </clipPath>
          </defs>
          {/* 느린 구간: 전체 평균의 1.5배 이상 */}
          <rect
            x={LEFT}
            y={0}
            width={PLOT_W}
            height={y(SLOW)}
            fill="var(--color-destructive)"
            fillOpacity={0.05}
          />
          {TICKS.map((ratio) => (
            <g key={ratio}>
              <line
                x1={LEFT}
                x2={W}
                y1={y(MAX * ratio)}
                y2={y(MAX * ratio)}
                stroke="var(--color-result-line)"
                strokeDasharray={ratio === 0 || ratio === 1 ? undefined : '3 3'}
              />
              <text
                x={LEFT - 5}
                y={y(MAX * ratio) + 3}
                textAnchor="end"
                className="fill-result-muted text-[9px]"
              >
                {Math.round(MAX * ratio)}
              </text>
            </g>
          ))}
          <line x1={LEFT} x2={LEFT} y1={0} y2={H} stroke="var(--color-result-line)" />
          <line x1={W} x2={W} y1={0} y2={H} stroke="var(--color-result-line)" />
          {/* 전체 평균 */}
          <line
            x1={LEFT}
            x2={W}
            y1={y(AVERAGE)}
            y2={y(AVERAGE)}
            stroke="var(--color-result-muted)"
            strokeOpacity={0.7}
            strokeDasharray="4 3"
          />
          <g clipPath="url(#intro-live-clip)">
            <path d={BAND_PATH} fill="var(--color-brand-subtle)" />
            <path d={MEDIAN_PATH} fill="none" stroke="var(--color-result-body)" strokeWidth={1.5} />
            {COLUMNS.flatMap((column, m) =>
              column.map(({ ms, usual }, k) => {
                const tone = toneOf(ms, usual)
                const urgent = tone === 'critical'
                return (
                  <g key={`${m}-${k}`} transform={`translate(${x(m)},${y(ms)})`}>
                    {urgent && <circle r={5.6} fill={DOT.critical} fillOpacity={0.18} />}
                    <circle
                      r={urgent ? 3.2 : 2.5}
                      fill={DOT[tone]}
                      stroke={urgent ? 'white' : 'none'}
                      strokeWidth={urgent ? 0.8 : 0}
                    />
                  </g>
                )
              }),
            )}
          </g>
          {/* 가장 느린 지금 점: 맥박처럼 번진다 */}
          {!reduce && (
            <motion.circle
              cx={x(MINUTES - 1)}
              cy={y(lastMs)}
              r={3.2}
              fill={DOT.critical}
              initial={{ opacity: 0, scale: 1 }}
              animate={{ opacity: [0.5, 0], scale: [1, 3.2] }}
              style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
              transition={{ delay: LAST_AT, duration: 1.2, repeat: Infinity }}
            />
          )}
        </svg>
        <div className="mt-1 flex justify-between pl-[9%] text-[10.5px] text-result-muted">
          <span>30분 전</span>
          <span>지금</span>
        </div>
      </motion.section>

      <div className="mt-3 rounded-md border border-result-line">
        <div className="flex items-center gap-2 border-b border-result-line px-4 py-2.5">
          <motion.span
            className="relative"
            initial={{ rotate: 0 }}
            animate={reduce ? undefined : { rotate: [0, -14, 12, -8, 0] }}
            transition={{ delay: ALERT_AT, duration: 0.6 }}
          >
            <Bell className="size-4 text-result-body" strokeWidth={2} />
          </motion.span>
          <span className="text-[13px] font-semibold text-result-ink">알림</span>
          <motion.span
            className="text-xs font-medium text-brand"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: ALERT_AT }}
          >
            안 읽음 <UnreadCount />
          </motion.span>
        </div>
        <ul className="flex flex-col">
          <Notice at={REPORT_AT} verb="장애 진단 보고서" after="가 도착했어요" />
          <Notice
            at={ALERT_AT}
            before="모니터링 에이전트가 "
            verb="장애를 감지"
            after="했어요"
            detail="tpcds에서 store_sales 집계 쿼리가 평소보다 크게 느려졌어요."
          />
        </ul>
      </div>
    </div>
  )
}

/** 안 읽은 알림 수: 감지 알림에 1, 보고서 알림에 2 */
function UnreadCount() {
  const reduce = useReducedMotion()
  const value = useMotionValue(reduce ? 2 : 1)
  const text = useTransform(value, (v) => `${Math.round(v)}`)
  useEffect(() => {
    if (reduce) return
    const controls = animate(value, 2, { delay: REPORT_AT, duration: 0.01 })
    return () => controls.stop()
  }, [reduce, value])
  return <motion.span>{text}</motion.span>
}

/** 알림 패널의 한 줄. 새 알림이 위에 오도록 늦게 오는 알림을 먼저 둔다 */
function Notice({
  at,
  before = '',
  verb,
  after,
  detail,
}: {
  at: number
  before?: string
  verb: string
  after: string
  detail?: string
}) {
  return (
    <motion.li
      className="overflow-hidden border-b border-result-line last:border-b-0"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      transition={{ delay: at, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="flex gap-2.5 px-4 py-3">
        <span className="flex h-[19px] w-1.5 shrink-0 items-center">
          <span className="size-1.5 rounded-full bg-brand" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex items-start gap-3">
            <span className="flex-1 text-[13px] leading-[19px] text-result-body">
              {before}
              <b className="font-bold text-result-bad">{verb}</b>
              {after}
            </span>
            <span className="shrink-0 text-[11px] leading-[19px] text-result-muted">방금</span>
          </span>
          {detail && (
            <span className="border-l-2 border-[#d5dbe3] pl-2.5 text-xs leading-[18px] text-result-body">
              {detail}
            </span>
          )}
        </span>
      </div>
    </motion.li>
  )
}
