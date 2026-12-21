import { useRef, type PointerEvent, type ReactNode, type Ref } from 'react'
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react'
import { cn } from 'cn'

import { usePointerMotion } from '@/hooks/usePointerMotion'

/**
 * 기능 장면 판. 스크롤하면 글보다 살짝 느리게 지나가고(시차), 마우스를 올리면 커서 쪽으로 조금 기운다.
 */
export function ScenePanel({
  className,
  children,
  panelRef,
}: {
  className?: string
  children: ReactNode
  panelRef?: Ref<HTMLDivElement>
}) {
  const ref = useRef<HTMLDivElement>(null)
  const pointer = usePointerMotion()
  const reduce = useReducedMotion() ?? false

  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] })
  const drift = useTransform(scrollYProgress, [0, 1], [36, -36])

  const px = useMotionValue(0)
  const py = useMotionValue(0)
  const spring = { stiffness: 140, damping: 18, mass: 0.5 }
  const rotateY = useSpring(
    useTransform(px, (v) => v * 7),
    spring,
  )
  const rotateX = useSpring(
    useTransform(py, (v) => v * -5),
    spring,
  )

  function handleMove(event: PointerEvent<HTMLDivElement>) {
    if (!pointer) return
    const rect = event.currentTarget.getBoundingClientRect()
    px.set((event.clientX - rect.left) / rect.width - 0.5)
    py.set((event.clientY - rect.top) / rect.height - 0.5)
  }

  function handleLeave() {
    px.set(0)
    py.set(0)
  }

  return (
    <div ref={ref} className={cn('[perspective:1200px]', className)}>
      <motion.div
        ref={panelRef}
        className="flex min-h-[460px] items-center justify-center rounded-lg bg-brand-surface p-4 sm:p-6"
        style={reduce ? undefined : { y: drift }}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
      >
        <motion.div
          className="flex w-full justify-center [transform-style:preserve-3d]"
          style={pointer ? { rotateX, rotateY } : undefined}
        >
          {children}
        </motion.div>
      </motion.div>
    </div>
  )
}
