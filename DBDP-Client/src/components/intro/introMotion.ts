import type { Variants } from 'motion/react'

export const EASE_OUT = [0.22, 1, 0.36, 1] as const

/** 아래에서 떠오르며 나타난다. `custom`으로 받은 순번만큼 조금씩 늦게 시작한다 */
export const rise: Variants = {
  hidden: { opacity: 0, y: 14 },
  shown: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.55, ease: EASE_OUT, delay: 0.07 * i },
  }),
}
