/**
 * 그래프 끝(가장 최근 값)에 붙는 점. 뒤로 링이 천천히 퍼져서 지금도 값을 받고 있다는 걸 보여 준다.
 * 움직임을 줄인 설정에서는 링 없이 점만 둔다. 자원 카드 스파크라인과 트래픽 QPS 선이 쓴다.
 *
 * 그래프(SVG) 안에 그리면 그림 영역 밖으로 나간 반쪽이 잘려서, 그래프 위에 겹친 HTML로 그린다.
 * 위치는 그래프 상자 기준 `left`, `top`(CSS 길이)으로 받고 색은 `color`(기본은 글자색)를 쓴다.
 */
export function LiveHead({
  left,
  top,
  color = 'currentColor',
}: {
  left: string
  top: string
  color?: string
}) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute z-[1] size-2 -translate-x-1/2 -translate-y-1/2"
      style={{ left, top, color }}
    >
      <span className="absolute inset-0 animate-live-ping rounded-full bg-current motion-reduce:hidden" />
      <span className="absolute inset-0 rounded-full bg-current ring-[1.5px] ring-white" />
    </span>
  )
}
