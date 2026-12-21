import { LiveNumber } from './liveNumber'

/** 그래프 제목 줄 오른쪽의 큰 값 하나 (예: 현재 68 ms) */
export function HeaderValue({
  label,
  value,
  unit,
}: {
  label: string
  value: string
  unit: string
}) {
  return (
    <span className="flex items-baseline gap-1">
      <span className="mr-1 max-lg:hidden">{label}</span>
      <LiveNumber
        value={value}
        className="font-mono text-xl leading-none font-semibold text-result-ink short:text-lg"
      />
      <span>{unit}</span>
    </span>
  )
}
