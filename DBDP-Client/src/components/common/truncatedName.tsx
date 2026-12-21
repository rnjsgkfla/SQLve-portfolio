import { useEffect, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/utils'

/** 화면 가장자리와 펼친 이름 사이 여백 (px) */
const EDGE_GAP = 4
/** 펼친 이름 상자의 위아래 여백 (px). 늘린 만큼 위로 올려 글자는 원래 줄에 그대로 둔다 */
const PAD_Y = 2
/** 이름을 둘러싼 칸이 이보다 흐리면 펼치지 않는다 (맵 컬럼이 확대 배율에 따라 떠오르는 중) */
const MIN_OPACITY = 0.5

/** 이 이름이 실제로 보이는 진하기. 맵 컬럼 목록은 배율을 CSS 변수로 받아 `opacity`로 떠오른다 */
function shownOpacity(element: HTMLElement) {
  let opacity = 1
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const value = parseFloat(getComputedStyle(node).opacity)
    // 값을 못 읽으면(계산 안 된 변수 등) 흐리게 보지 않는다
    if (!Number.isNaN(value)) opacity *= value
  }
  return opacity
}

/**
 * 말줄임된 이름에 마우스를 올리거나 누르면 원래 글자 위치에서 전체 이름을 펼친다. 잘리지 않았으면 펼치지 않는다.
 * ERD 맵(맵의 컬럼, 선택한 테이블 패널)과 대시보드 DB 지도의 DB 이름이 쓴다.
 * 맵의 확대 배율과 스크롤 영역의 잘림을 고려하고, 맵 안에서 눌러도 테이블 선택이나 맵 이동이 일어나지 않게 막는다.
 *
 * 이름은 한 줄로 펼친다. 오른쪽 패널처럼 화면 오른쪽 끝에 붙은 칸은 오른쪽으로 펼칠 자리가 모자라
 * 줄이 바뀌므로, 모자란 만큼 왼쪽으로 옮겨 펼친다. 화면 폭보다 긴 이름일 때만 줄을 바꾼다.
 */
export function TruncatedName({
  name,
  className,
  pointerOnly = false,
}: {
  name: string
  className?: string
  /**
   * 마우스로만 펼친다 (Tab으로 들어가지 않는다). 맵의 컬럼에 쓴다. 3차에서는 테이블마다 컬럼이
   * 펼쳐져 Tab 순서가 컬럼 수만큼 길어지고, 같은 이름은 오른쪽 패널 테이블 구조에서 키보드로 볼 수 있다
   */
  pointerOnly?: boolean
}) {
  const [style, setStyle] = useState<CSSProperties | null>(null)

  function reveal(element: HTMLButtonElement) {
    if (element.scrollWidth <= element.clientWidth) return
    // 거의 안 보이는 컬럼에 마우스가 닿았을 때 이름만 진하게 떠오르지 않게 한다
    if (shownOpacity(element) < MIN_OPACITY) return
    const rect = element.getBoundingClientRect()
    const scale = rect.width / element.offsetWidth
    const font = getComputedStyle(element)
    const viewport = document.documentElement.clientWidth
    // 모서리를 둥글게 해서 글자가 모서리에 붙지 않게 왼쪽 여백을 EDGE_GAP 이상 둔다. 늘린 만큼 상자를
    // 왼쪽으로 내어 글자는 원래 자리에 그대로 보이게 한다
    const padding = parseFloat(font.paddingLeft) * scale
    const extra = Math.max(0, EDGE_GAP - padding)
    // 펼친 이름의 화면 너비: 왼쪽 여백을 포함한 글자 너비 + 오른쪽 여백
    const fullWidth = element.scrollWidth * scale + extra + EDGE_GAP
    const room = viewport - EDGE_GAP * 2
    const fits = fullWidth <= room
    // 오른쪽으로 넘치면 넘치는 만큼 왼쪽으로 옮긴다
    const left = fits ? Math.min(rect.left - extra, viewport - EDGE_GAP - fullWidth) : EDGE_GAP
    setStyle({
      left,
      top: rect.top - PAD_Y,
      minWidth: rect.width + extra,
      maxWidth: room,
      whiteSpace: fits ? 'nowrap' : 'normal',
      minHeight: rect.height + PAD_Y * 2,
      paddingTop: PAD_Y,
      paddingBottom: PAD_Y,
      paddingLeft: padding + extra,
      paddingRight: EDGE_GAP,
      fontFamily: font.fontFamily,
      fontWeight: font.fontWeight,
      fontSize: parseFloat(font.fontSize) * scale,
      lineHeight: rect.height + 'px',
      color: font.color,
    })
  }

  useEffect(() => {
    if (!style) return
    const close = () => setStyle(null)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [style])

  return (
    <>
      {/* 버튼이지만 눌러서 이동하는 곳이 없어 손가락 커서를 쓰지 않는다. 감싼 칸의 커서를 따른다
          (ERD 맵 테이블 노드 안에서는 노드 커서 그대로) */}
      <button
        type="button"
        tabIndex={pointerOnly ? -1 : undefined}
        className={cn(
          'nodrag nopan pointer-events-auto min-w-0 cursor-[inherit] truncate text-left',
          className,
        )}
        onPointerEnter={(event) => reveal(event.currentTarget)}
        onPointerLeave={() => setStyle(null)}
        onFocus={(event) => reveal(event.currentTarget)}
        onBlur={() => setStyle(null)}
        onClick={(event) => {
          event.stopPropagation()
          reveal(event.currentTarget)
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setStyle(null)
        }}
      >
        {name}
      </button>
      {style &&
        createPortal(
          <span
            aria-hidden="true"
            style={style}
            className="pointer-events-none fixed z-50 w-max rounded-xs bg-white text-left break-all shadow-sm"
          >
            {name}
          </span>,
          document.body,
        )}
    </>
  )
}
