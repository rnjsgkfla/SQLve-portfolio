import { useEffect } from 'react'

/**
 * 소개 페이지의 구간 단위 스크롤.
 *
 * 첫 화면, 기능 네 구간, 역할, 마무리에 `data-intro-step`을 달고, 넓은 화면에서는 브라우저의
 * 스크롤 스냅(`scroll-snap-type: y mandatory`)으로 조금만 내려도 다음 구간 맨 위에 멈추게 한다.
 * 규칙은 `index.css`의 `html.intro-snap`에 있다.
 *
 * 휠 신호를 직접 가로채지 않는다. 트랙패드는 손을 뗀 뒤에도 관성 신호가 기기마다 다르게 이어져서
 * 직접 다루면 뻑뻑해진다. 스냅은 브라우저가 관성까지 계산해 멈출 구간을 정하므로 마우스와
 * 트랙패드 모두 자연스럽다. 화면보다 긴 구간은 그 안에서 평소처럼 스크롤된다(스냅 규칙).
 *
 * 켜지는 조건(CSS): 화면 폭 1024px(lg) 이상, 움직임 줄이기를 끄고 있음.
 */

const SNAP_CLASS = 'intro-snap'

/**
 * 구간 하나로 부드럽게 옮긴다. `기능 살펴보기`처럼 버튼으로 내려갈 때 쓴다.
 * 머리줄만큼 덜 내리는 건 `html.intro-snap`의 `scroll-padding-top`이 맡는다
 */
export function scrollToIntroStep(element: HTMLElement) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  element.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'start' })
}

/** 구간 단위 스크롤을 켠다. 소개 페이지에서 한 번 부른다. 다른 페이지로 가면 끈다 */
export function useIntroPaging() {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add(SNAP_CLASS)
    return () => root.classList.remove(SNAP_CLASS)
  }, [])
}
