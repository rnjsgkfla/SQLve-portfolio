import { useEffect, useRef, useState } from 'react'

import { prefersMotion } from './motionPreference'

/** 값이 바뀔 때 숫자가 이어서 올라가거나 내려가는 시간 (ms). 가장 짧은 갱신 주기(2초)보다 훨씬 짧다 */
const TWEEN_MS = 600

/**
 * 새 값을 받으면 이전 값에서 새 값까지 숫자를 이어서 바꿔 보여 준다. 받은 값만 쓰고 사이 값은 지어내지 않는다:
 * 바뀌는 동안(0.6초)만 중간 숫자가 지나가고 끝나면 받은 값 그대로다.
 * 숫자가 아닌 값(`-` 등)은 그대로 둔다. 소수 자리는 받은 문자열의 자리 수를 따른다.
 */
export function LiveNumber({ value, className }: { value: string; className?: string }) {
  const target = Number(value.replaceAll(',', ''))
  const decimals = value.split('.')[1]?.length ?? 0
  const current = useRef(target)
  const [tween, setTween] = useState<number | null>(null)

  useEffect(() => {
    const from = current.current
    if (!Number.isFinite(target) || !Number.isFinite(from) || from === target || !prefersMotion()) {
      current.current = target
      return
    }
    let frame = 0
    const startedAt = performance.now()
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / TWEEN_MS)
      const eased = 1 - (1 - progress) ** 3
      current.current = from + (target - from) * eased
      setTween(progress < 1 ? current.current : null)
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target])

  if (!Number.isFinite(target)) return <span className={className}>{value}</span>
  const shown = tween ?? target
  const [whole, fraction] = shown
    .toLocaleString('ko-KR', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
    .split('.')
  // 고정폭 글꼴에서는 소수점도 숫자 한 칸을 차지해 `7 . 7`처럼 벌어진다. 소수점 칸만 좁힌다
  return (
    <span className={className}>
      {whole}
      {fraction !== undefined && (
        <>
          <span className="-mx-[0.2em]">.</span>
          {fraction}
        </>
      )}
    </span>
  )
}
