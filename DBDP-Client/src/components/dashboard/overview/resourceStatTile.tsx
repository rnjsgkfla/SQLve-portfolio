import { useId } from 'react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts'

import { formatClock } from '@/api/liveSeries'
import type { ResourceSample } from '@/api/resourceCards'
import { cn } from '@/lib/utils'

import { LiveHead } from './liveHead'
import { LiveNumber } from './liveNumber'

interface ResourceStatTileProps {
  label: string
  /** 큰 숫자. 값이 없으면 `-` */
  value: string
  /** 숫자 옆 단위 (예: %, / 200, 세션) */
  unit: string
  /** 카드 아래 한 줄. 구간 최대와 주의 기준, 또는 값이 없는 이유 */
  note: string
  /** 주의 기준을 넘었는지. 선 색이 바뀐다 */
  raised?: boolean
  /**
   * 스파크라인 점 (0~1), 오래된 값부터. 수집이 안 된 칸은 null.
   * 시계열이 없는 카드(락 대기, 오류)는 비워 두면 숫자와 설명만 보인다.
   */
  samples?: (ResourceSample | null)[]
  compact?: boolean
  className?: string
}

export function ResourceStatTile({
  label,
  value,
  unit,
  note,
  raised,
  samples,
  compact,
  className,
}: ResourceStatTileProps) {
  return (
    <section
      aria-label={label}
      className={cn(
        'flex min-h-0 min-w-0 flex-col rounded-lg border border-result-line bg-white px-4 py-3 shadow-card short:py-2',
        // 토스 ListRow 구조: 왼쪽에 제목과 설명 두 줄, 오른쪽에 값을 세로 가운데로 둔다.
        // 설명이 왼쪽 빈 공간을 채워서 값만 오른쪽 끝에 떨어져 보이지 않는다
        compact && 'grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_auto] gap-x-3',
        className,
      )}
    >
      <div
        className={cn(
          'flex min-w-0 items-baseline justify-between gap-2',
          compact && 'col-start-1 row-start-1',
        )}
      >
        <h3 className="shrink-0 text-sm leading-5 font-semibold text-result-ink">{label}</h3>
        {!compact && (
          <span
            className="min-w-0 truncate text-right text-xs leading-4 text-result-label"
            title={note}
          >
            {note}
          </span>
        )}
      </div>
      <p
        className={cn(
          'flex items-baseline gap-1',
          compact ? 'col-start-2 row-span-2 row-start-1 self-center justify-self-end' : 'mt-0.5',
        )}
      >
        <LiveNumber
          value={value}
          className="font-mono text-2xl leading-none font-semibold text-result-ink"
        />
        <span className="truncate text-xs leading-4 text-result-label">{unit}</span>
      </p>
      {samples && samples.length > 0 && (
        <Sparkline samples={samples} raised={raised} label={label} />
      )}
      {compact && (
        <p
          className="col-start-1 row-start-2 truncate pt-1 text-xs leading-4 text-result-label"
          title={note}
        >
          {note}
        </p>
      )}
    </section>
  )
}

/**
 * 최근 1시간의 모양만 보여 주는 선. 눈금과 값은 없다.
 *
 * 수집이 안 된 칸에서 선을 끊는다. 이어 버리면 없는 구간을 "쭉 그 값이었다"로 읽게 된다.
 * 세로는 구간 최대를 1로 본 비율이라 카드마다 높이의 뜻이 다르고, 그래서 눈금을 붙이지 않는다.
 */
/** 스파크라인 그림 영역의 사방 여백 (px) */
const SPARK_MARGIN = 2

function Sparkline({
  samples,
  raised,
  label,
}: {
  samples: (ResourceSample | null)[]
  raised?: boolean
  label: string
}) {
  const gradientId = useId()
  // 가장 최근에 받은 칸. 여기에 링이 퍼지는 점을 붙인다
  const lastIndex = samples.findLastIndex((sample) => sample != null)
  const last = samples[lastIndex]
  // 칸은 같은 간격으로 놓이고, 그림 영역은 상자에서 사방 SPARK_MARGIN만큼 안쪽이다
  const head =
    last && samples.length > 1
      ? {
          left: `calc(${SPARK_MARGIN}px + (100% - ${SPARK_MARGIN * 2}px) * ${lastIndex / (samples.length - 1)})`,
          top: `calc(${SPARK_MARGIN}px + (100% - ${SPARK_MARGIN * 2}px) * ${1 - last.ratio})`,
        }
      : null
  const data = samples.map((sample) => ({
    at: sample?.at,
    value: sample?.ratio ?? null,
    displayValue: sample?.displayValue,
  }))

  return (
    <div
      role="img"
      aria-label={`${label} 최근 1시간 추이`}
      className={cn(
        'relative mt-1 min-h-0 w-full flex-1',
        raised ? 'text-result-bad' : 'text-brand',
      )}
    >
      <div className="absolute inset-0">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{
              top: SPARK_MARGIN,
              right: SPARK_MARGIN,
              bottom: SPARK_MARGIN,
              left: SPARK_MARGIN,
            }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="currentColor" stopOpacity={0.24} />
                <stop offset="100%" stopColor="currentColor" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <YAxis hide type="number" domain={[0, 1]} />
            <Tooltip
              // 마우스를 올린 시각에 세로선과 점을 둔다. 값은 아래 상자에 뜬다
              cursor={{ stroke: 'currentColor', strokeOpacity: 0.35, strokeDasharray: '3 3' }}
              isAnimationActive={false}
              offset={8}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload
                if (!active || !point?.displayValue) return null
                // 응답시간 그래프의 점 라벨(responseTrafficTile HoverLabel)과 같은 상자·글자
                return (
                  <p className="rounded-xs border border-result-line bg-white px-1.5 py-0.5 text-xs whitespace-nowrap shadow-popover">
                    {point.at != null && (
                      <>
                        <span className="mr-1 border-r border-ink-tertiary/50 pr-1.5 text-ink-tertiary">
                          {formatClock(point.at, false)}
                        </span>{' '}
                      </>
                    )}
                    <span className="font-mono font-semibold text-ink">{point.displayValue}</span>
                  </p>
                )
              }}
            />
            <Area
              fill={`url(#${gradientId})`}
              fillOpacity={1}
              baseValue={0}
              dataKey="value"
              stroke="currentColor"
              strokeWidth={1.5}
              isAnimationActive={false}
              activeDot={{ r: 3, fill: 'currentColor', stroke: 'white', strokeWidth: 1.5 }}
              dot={({ cx, cy, index }) => {
                const isolated =
                  samples[index] != null && samples[index - 1] == null && samples[index + 1] == null
                return (
                  <circle key={index} cx={cx} cy={cy} r={isolated ? 1.5 : 0} fill="currentColor" />
                )
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {head && <LiveHead left={head.left} top={head.top} />}
    </div>
  )
}
