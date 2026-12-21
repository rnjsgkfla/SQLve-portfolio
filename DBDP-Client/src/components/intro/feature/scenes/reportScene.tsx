import { Check } from 'lucide-react'
import { motion } from 'motion/react'
import { cn } from 'cn'

import { SceneHeader } from './sceneHeader'
import { rise } from './sceneMotion'

/* 보고서: 보고서 화면처럼 병목 진단, 실행시간, 검증 결과가 나온 뒤 승인 상태가 한 칸씩 넘어간다.
   SQL 분석, 개선안 검증 장면과 같은 쿼리다(원본 1,840 ms, 후보 1 210 ms) */

const TIMES = [
  { label: '현재', ms: 1840 },
  { label: '후보 1', ms: 210 },
]
const CHECKS = [
  { label: '결과 동일', value: '통과', good: true },
  { label: '운영 실행계획', value: '스테이징과 같음', good: true },
  { label: 'DDL', value: '해당 없음', good: false },
]

const REPORT_STATES = ['요청 전', '승인 대기', '승인'] as const
const STATE_AT = 1.4
const STATE_EVERY = 0.7

export function ReportScene() {
  return (
    <div>
      <SceneHeader title="튜닝 보고서" />
      <motion.div
        className="rounded-md border border-result-line p-4"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={0}
      >
        <div className="text-xs text-result-label">병목 진단</div>
        <p className="mt-1 text-[15px] leading-6 font-semibold text-result-ink">
          날짜를 함수로 감싸 store_sales를 처음부터 끝까지 읽는다.
        </p>
      </motion.div>

      <motion.div
        className="mt-3 rounded-md border border-result-line p-4"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={0.2}
      >
        <div className="mb-2.5 text-xs text-result-label">실행시간</div>
        <dl className="flex flex-col gap-2 text-[13px]">
          {TIMES.map((row, i) => (
            <div key={row.label} className="grid grid-cols-[44px_1fr_auto] items-center gap-3">
              <dt className="text-result-label">{row.label}</dt>
              <dd className="h-2.5 overflow-hidden rounded-xs bg-result-chip">
                <motion.div
                  className={cn(
                    'h-full origin-left',
                    i === 0 ? 'bg-result-faint' : 'bg-result-pick',
                  )}
                  style={{ width: `${(row.ms / TIMES[0].ms) * 100}%` }}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ delay: 0.45 + 0.15 * i, duration: 0.6, ease: 'easeOut' }}
                />
              </dd>
              <dd className="w-[104px] font-mono font-medium text-result-ink">
                {row.ms.toLocaleString('en-US')} ms
                {i > 0 && <span className="ml-1.5 text-state-good-text">−89%</span>}
              </dd>
            </div>
          ))}
        </dl>
      </motion.div>

      <motion.div
        className="mt-3 grid grid-cols-3 gap-2"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={0.45}
      >
        {CHECKS.map((check) => (
          <div
            key={check.label}
            className="min-w-0 rounded-md border border-result-line px-2.5 py-3"
          >
            <div className="text-xs text-result-label">{check.label}</div>
            <div
              className={cn(
                'mt-1 flex items-center gap-1 text-[12.5px] font-semibold whitespace-nowrap',
                check.good ? 'text-state-good-text' : 'text-result-body',
              )}
            >
              {check.good && <Check className="size-3.5 text-state-good" strokeWidth={2.5} />}
              {check.value}
            </div>
          </div>
        ))}
      </motion.div>

      <motion.div
        className="mt-3 rounded-md border border-result-line p-4"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={0.7}
      >
        <div className="mb-3 text-xs text-result-label">승인 상태</div>
        <ol className="flex items-center">
          {REPORT_STATES.map((state, i) => {
            const last = i === REPORT_STATES.length - 1
            const at = STATE_AT + STATE_EVERY * i
            return (
              <li key={state} className={cn('flex items-center', !last && 'flex-1')}>
                <div className="flex items-center gap-2">
                  <motion.span
                    className="flex size-5 items-center justify-center rounded-full border"
                    initial={{
                      backgroundColor: '#ffffff',
                      borderColor: 'var(--color-result-faint)',
                    }}
                    animate={{
                      backgroundColor: last
                        ? 'var(--color-state-good)'
                        : 'var(--color-result-body)',
                      borderColor: last ? 'var(--color-state-good)' : 'var(--color-result-body)',
                    }}
                    transition={{ delay: at, duration: 0.3 }}
                  >
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ delay: at + 0.1, type: 'spring', stiffness: 500, damping: 20 }}
                    >
                      <Check className="size-3 text-white" strokeWidth={3} />
                    </motion.span>
                  </motion.span>
                  <motion.span
                    className="text-[13px] font-medium whitespace-nowrap"
                    initial={{ color: 'var(--color-result-muted)' }}
                    animate={{
                      color: last ? 'var(--color-state-good-text)' : 'var(--color-result-ink)',
                    }}
                    transition={{ delay: at, duration: 0.3 }}
                  >
                    {state}
                  </motion.span>
                </div>
                {!last && (
                  <div className="mx-3 h-px flex-1 overflow-hidden bg-result-line">
                    <motion.div
                      className="h-full origin-left bg-result-body"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{
                        delay: at + 0.2,
                        duration: STATE_EVERY - 0.2,
                        ease: 'easeInOut',
                      }}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </motion.div>
    </div>
  )
}
