import { motion } from 'motion/react'
import { cn } from 'cn'

import { SceneHeader } from './sceneHeader'
import { rise } from './sceneMotion'

/* 개선안 검증: 분석 화면의 `개선 후보 및 성능 비교`처럼 후보가 한 줄씩 나오고, 실행 시간 막대가
   원본 대비 길이로 차오른다. 검증 표시가 붙은 뒤 1위 후보가 골라지고, 바뀐 줄이 나온다 */

/** SQL 분석, 보고서 장면과 같은 쿼리의 원본 실행 시간 */
const BASELINE_MS = 1840

const CANDIDATES = [
  { id: '1', name: '날짜 범위 조건', ms: 210, verified: true },
  { id: '2', name: '날짜 먼저 필터', ms: 640, verified: true },
  { id: '3', name: 'CTE로 나누기', ms: 1720, verified: false },
]
const ROW_EVERY = 0.15
const BAR_AT = 0.5
const BADGE_AT = 1.3
const PICK_AT = 1.8
const DIFF_AT = 2.1

const COLUMNS = 'grid grid-cols-[20px_minmax(0,1fr)_64px_58px_48px] items-center gap-2'

function reduction(ms: number) {
  return Math.round((1 - ms / BASELINE_MS) * 100)
}

function speedup(ms: number) {
  return (BASELINE_MS / ms).toFixed(1)
}

export function VerifyScene() {
  return (
    <div>
      <SceneHeader title="개선 후보 및 성능 비교" />
      <motion.div
        className="mb-2 flex items-baseline gap-2 text-xs text-result-label"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={0}
      >
        원본 실행시간
        <span className="font-mono text-sm font-medium text-result-ink">1,840 ms</span>
      </motion.div>

      {/* 분석 화면의 후보 표처럼, 자리가 모자라면 이 표 안에서만 가로로 스크롤한다 */}
      <div className="overflow-x-auto">
        <div className="min-w-[330px]">
          <div
            className={cn(
              COLUMNS,
              'h-8 border-b border-result-line px-2.5 text-xs font-medium whitespace-nowrap text-result-muted',
            )}
          >
            <span>순위</span>
            <span>후보</span>
            <span>실행시간</span>
            <span>단축</span>
            <span>상태</span>
          </div>

          <ol className="mt-2 flex flex-col gap-2">
            {CANDIDATES.map((candidate, i) => {
              const first = i === 0
              return (
                <motion.li
                  key={candidate.id}
                  className="relative overflow-hidden rounded-sm border border-result-line bg-white"
                  variants={rise}
                  initial="hidden"
                  animate="shown"
                  custom={0.15 + ROW_EVERY * i}
                >
                  {first && (
                    <motion.span
                      className="absolute inset-0 rounded-sm border-[1.5px] border-result-pick bg-result-pick-bg"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: PICK_AT, duration: 0.35 }}
                    />
                  )}
                  <div
                    className={cn(COLUMNS, 'relative h-11 px-2.5 text-[13px] whitespace-nowrap')}
                  >
                    <span
                      className={cn(
                        'font-mono font-medium',
                        first ? 'text-result-pick' : 'text-result-muted',
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className="truncate font-medium text-result-body">
                      {candidate.id} {candidate.name}
                    </span>
                    <span className="font-mono text-result-ink">
                      {candidate.ms.toLocaleString('en-US')} ms
                    </span>
                    <span className="flex flex-col leading-tight">
                      <span className="font-mono font-medium text-result-ink">
                        {reduction(candidate.ms)}%
                      </span>
                      <span className="text-[10.5px] text-result-muted">
                        {speedup(candidate.ms)}배 빠름
                      </span>
                    </span>
                    <motion.span
                      className={cn(
                        'justify-self-start rounded-xs px-1.5 py-[3px] text-[11px] leading-4 font-bold',
                        candidate.verified
                          ? 'bg-result-good-bg text-result-good'
                          : 'bg-result-chip text-result-label',
                      )}
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{
                        type: 'spring',
                        stiffness: 420,
                        damping: 18,
                        delay: BADGE_AT + 0.1 * i,
                      }}
                    >
                      {candidate.verified ? '검증됨' : '미검증'}
                    </motion.span>
                  </div>
                  {/* 원본 대비 실행 시간: 짧을수록 좋다 */}
                  <div className="relative mx-2.5 mb-2 h-1 overflow-hidden rounded-full bg-result-chip">
                    <motion.div
                      className={cn(
                        'h-full origin-left rounded-full',
                        first ? 'bg-result-pick' : 'bg-result-faint',
                      )}
                      style={{ width: `${(candidate.ms / BASELINE_MS) * 100}%` }}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ delay: BAR_AT + ROW_EVERY * i, duration: 0.6, ease: 'easeOut' }}
                    />
                  </div>
                </motion.li>
              )
            })}
          </ol>
        </div>
      </div>

      <motion.div
        className="mt-4 overflow-x-auto rounded-md border border-result-line font-mono text-[12px]"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={DIFF_AT}
      >
        <div className="min-w-max">
          <div className="flex gap-2 bg-result-bad-bg px-3 py-1.5 pr-4 text-result-bad-text">
            <span>-</span>
            <span className="whitespace-pre">WHERE EXTRACT(YEAR FROM d.d_date) = 2002</span>
          </div>
          <div className="flex gap-2 bg-state-good-bg px-3 py-1.5 pr-4 text-state-good-text">
            <span>+</span>
            <span className="whitespace-pre">WHERE d.d_date &gt;= &apos;2002-01-01&apos;</span>
          </div>
          <div className="flex gap-2 bg-state-good-bg px-3 py-1.5 pr-4 text-state-good-text">
            <span>+</span>
            <span className="whitespace-pre">{'    '}AND d.d_date &lt; &apos;2003-01-01&apos;</span>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
