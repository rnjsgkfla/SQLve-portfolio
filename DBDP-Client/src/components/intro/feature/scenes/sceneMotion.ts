import type { Variants } from 'motion/react'

/** 장면들이 같이 쓰는 곡선 */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const

/** 아래에서 살짝 떠오르며 나타난다. `custom`으로 시작 시각(초)을 받는다 */
export const rise: Variants = {
  hidden: { opacity: 0, y: 8 },
  shown: (delay: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ease: EASE_OUT, delay },
  }),
}
