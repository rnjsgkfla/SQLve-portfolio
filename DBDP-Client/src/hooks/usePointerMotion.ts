import { useEffect, useState } from 'react'
import { useReducedMotion } from 'motion/react'

const FINE_POINTER = '(pointer: fine)'

/**
 * 마우스를 따라 움직이는 효과(기울기, 시차, 따라오는 빛)를 켜도 되는지.
 * 마우스처럼 정밀한 포인터가 있고, 움직임 줄이기 설정이 꺼져 있을 때만 true다.
 * 터치 기기에서는 따라갈 커서가 없고, 움직임 줄이기를 켠 사람에게는 커서를 따라 흔들리는 화면이 불편하다.
 *
 * `MotionConfig reducedMotion="user"`는 애니메이션만 끄고 `style`에 묶은 값(useTransform)은 끄지 않아서,
 * 마우스 효과는 이 값으로 따로 막는다.
 */
export function usePointerMotion() {
  const reduce = useReducedMotion() ?? false
  const [finePointer, setFinePointer] = useState(
    () => typeof window !== 'undefined' && (window.matchMedia?.(FINE_POINTER).matches ?? false),
  )

  useEffect(() => {
    const query = window.matchMedia?.(FINE_POINTER)
    if (!query) return
    const onChange = (event: MediaQueryListEvent) => setFinePointer(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  return finePointer && !reduce
}
