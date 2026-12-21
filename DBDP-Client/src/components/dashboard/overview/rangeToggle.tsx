import { SegmentedToggle, type SegmentedOption } from '@/components/common/segmentedToggle'

export type TrafficRange = 'live' | 'hour'

const OPTIONS: SegmentedOption<TrafficRange>[] = [
  { value: 'live', label: '실시간 5분' },
  { value: 'hour', label: '최근 1시간' },
]

/**
 * 응답 시간과 트래픽 위젯의 기간 전환. 두 그래프가 늘 같은 기간을 보도록 위젯 전체를 바꾼다.
 * 실시간 5분은 2초마다 흐르는 선, 최근 1시간은 쿼리별 점과 분석 버튼이다.
 */
export function RangeToggle({
  value,
  onChange,
}: {
  value: TrafficRange
  onChange: (value: TrafficRange) => void
}) {
  return (
    <SegmentedToggle
      label="응답 시간과 트래픽 기간"
      options={OPTIONS}
      value={value}
      onChange={onChange}
    />
  )
}
