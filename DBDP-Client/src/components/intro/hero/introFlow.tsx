import { Fragment } from 'react'
import { Check } from 'lucide-react'
import { motion } from 'motion/react'

import { INTRO_FLOW } from '../introContent'

const EASE_OUT = [0.22, 1, 0.36, 1] as const
/** 칸 하나가 켜지는 간격(초) */
const STEP_S = 0.55
const START_S = 0.6

/**
 * 첫 화면의 흐름 띠: SQL 입력, 병목 진단, 개선안 검증, DBA 결정.
 * 처음 그려질 때 왼쪽부터 한 칸씩 켜지고 칸 사이 선이 차오른다. 마지막 칸(DBA 결정)만 초록으로 끝난다.
 * 좁은 화면(sm 미만)에서는 선을 빼고 두 칸씩 두 줄로 접는다.
 * 꾸밈용이라 스크린리더에는 읽히지 않게 하고, 같은 내용은 아래 기능 구간에서 글로 설명한다.
 */
export function IntroFlow() {
  return (
    <ol
      aria-hidden
      className="grid w-full max-w-[720px] grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-0"
    >
      {INTRO_FLOW.map((label, i) => {
        const last = i === INTRO_FLOW.length - 1
        const at = START_S + STEP_S * i
        return (
          <Fragment key={label}>
            <motion.li
              className="flex items-center justify-center gap-2 rounded-full border bg-white px-3.5 py-2 shadow-xs sm:shrink-0"
              initial={{ opacity: 0, y: 8, borderColor: 'var(--color-result-line)' }}
              animate={{
                opacity: 1,
                y: 0,
                borderColor: last ? 'var(--color-state-good)' : 'var(--color-brand-accent)',
              }}
              transition={{
                opacity: { delay: 0.25 + 0.06 * i, duration: 0.4 },
                y: { delay: 0.25 + 0.06 * i, duration: 0.4, ease: EASE_OUT },
                borderColor: { delay: at, duration: 0.3 },
              }}
            >
              <motion.span
                className="flex size-5 items-center justify-center rounded-full"
                initial={{ backgroundColor: 'var(--color-result-chip)' }}
                animate={{
                  backgroundColor: last ? 'var(--color-state-good)' : 'var(--color-brand)',
                }}
                transition={{ delay: at, duration: 0.3 }}
              >
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: at + 0.1, type: 'spring', stiffness: 500, damping: 22 }}
                >
                  <Check className="size-3 text-white" strokeWidth={3} />
                </motion.span>
              </motion.span>
              <span className="text-sm font-semibold whitespace-nowrap text-result-ink">
                {label}
              </span>
            </motion.li>
            {!last && (
              <li className="mx-2 hidden h-px min-w-6 flex-1 overflow-hidden bg-result-line sm:block">
                <motion.span
                  className="block h-full origin-left bg-brand-accent"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ delay: at + 0.2, duration: STEP_S - 0.2, ease: 'easeInOut' }}
                />
              </li>
            )}
          </Fragment>
        )
      })}
    </ol>
  )
}
