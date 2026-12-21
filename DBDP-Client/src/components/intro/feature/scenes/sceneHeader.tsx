/** 장면 맨 위: 화면 이름과 `예시값` 표시 */
export function SceneHeader({ title }: { title: string }) {
  return (
    <div className="mb-4 flex items-center justify-between">
      <span className="text-sm font-semibold text-result-ink">{title}</span>
      <span className="rounded-xs bg-result-chip px-1.5 py-0.5 text-xs text-result-label">
        예시값
      </span>
    </div>
  )
}
