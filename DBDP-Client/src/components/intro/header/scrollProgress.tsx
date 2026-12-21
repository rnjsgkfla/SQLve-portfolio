import { motion, useReducedMotion, useScroll, useSpring } from 'motion/react'

/** 머리줄 아래에 붙는 읽은 만큼의 진행 막대 */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll()
  const scaleX = useSpring(scrollYProgress, { stiffness: 200, damping: 30, mass: 0.3 })
  const reduce = useReducedMotion()

  return (
    <motion.div
      aria-hidden
      className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-brand"
      style={{ scaleX: reduce ? scrollYProgress : scaleX }}
    />
  )
}
