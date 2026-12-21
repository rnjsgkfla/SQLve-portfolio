import { useRef, type ReactNode } from 'react'
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { cn } from 'cn'

/** 첫 화면. 스크롤하면 내용이 조금 늦게 올라가며 옅어진다 */
export function HeroStage({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const reduce = useReducedMotion() ?? false

  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const y = useTransform(scrollYProgress, [0, 1], [0, 90])
  const opacity = useTransform(scrollYProgress, [0, 0.8], [1, 0.25])

  return (
    <section ref={ref} data-intro-step className={cn('relative overflow-hidden', className)}>
      <motion.div className="relative" style={reduce ? undefined : { y, opacity }}>
        {children}
      </motion.div>
    </section>
  )
}
