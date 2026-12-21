import { useState } from 'react'
import { useMotionValueEvent, useScroll } from 'motion/react'

/** 페이지를 조금이라도 내렸는지. 머리줄 그림자를 켤 때 쓴다 */
export function useScrolled(threshold = 8) {
  const { scrollY } = useScroll()
  const [scrolled, setScrolled] = useState(false)
  useMotionValueEvent(scrollY, 'change', (y) => setScrolled(y > threshold))
  return scrolled
}
