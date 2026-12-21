import { Fragment } from 'react'
import { motion } from 'motion/react'
import { cn } from 'cn'

import { formatNodeTime, formatPercent } from '@/components/analysis/analysisFormat'
import { PlanNodeCard, type PlanNodeTone } from '@/components/analysis/plan/planNodeCard'

import { SceneHeader } from './sceneHeader'
import { rise } from './sceneMotion'

/* SQL 분석: 줄이 하나씩 들어오고, 훑는 선이 지나간 뒤 병목 줄이 빨갛게 표시된다.
   이어서 실행계획 노드가 분석 화면처럼 왼쪽(루트)부터 놓이고, 진단이 나온다 */

/** 개선안 검증, 보고서 장면과 같은 쿼리. 날짜를 함수로 감싼 WHERE 줄이 병목이다 */
const SQL_LINES = [
  'SELECT ss_customer_sk, SUM(ss_net_paid)',
  '  FROM store_sales ss',
  '  JOIN date_dim d',
  '    ON d.d_date_sk = ss.ss_sold_date_sk',
  ' WHERE EXTRACT(YEAR FROM d.d_date) = 2002',
  ' GROUP BY ss_customer_sk',
  ' ORDER BY 2 DESC;',
]
const HOT_LINE = 4
const LINE_H = 24
const SCAN_AT = 0.7
const SCAN_FOR = 0.9
const MARK_AT = SCAN_AT + SCAN_FOR
const PLAN_AT = MARK_AT + 0.2
/** 훑는 선이 멈추는 높이: 마지막 줄 */
const LAST_Y = 12 + LINE_H * (SQL_LINES.length - 1)

/**
 * 실행계획에서 시간을 가장 많이 쓴 경로(루트부터). 자체 시간 합(나머지 노드 포함)이
 * 개선안 검증, 보고서 장면의 원본 실행 시간(1,840 ms)과 같다. 비중은 그 합에 대한 몫
 */
const PLAN_PATH: { type: string; target?: string; ms: number; share: number; grow: number }[] = [
  { type: 'Sort', ms: 55, share: 3, grow: 0.9 },
  { type: 'Hash Join', ms: 387, share: 21, grow: 1 },
  { type: 'Seq Scan', target: 'store_sales', ms: 1141, share: 62, grow: 1.2 },
]

function toneOf(share: number): PlanNodeTone {
  if (share >= 50) return 'bad'
  if (share >= 20) return 'warn'
  return 'base'
}

export function AnalyzeScene() {
  return (
    <div>
      <SceneHeader title="SQL 분석" />
      {/* 좁은 화면에서는 줄을 자르지 않고 안에서 가로로 스크롤한다 */}
      <div className="overflow-x-auto rounded-md border border-result-line bg-result-tint">
        <div className="relative min-w-max py-3">
          <motion.div
            className="pointer-events-none absolute inset-x-0 h-6 bg-brand-subtle/70"
            initial={{ opacity: 0, y: 0 }}
            animate={{ opacity: [0, 1, 1, 0], y: [12, 12, LAST_Y, LAST_Y] }}
            transition={{ delay: SCAN_AT, duration: SCAN_FOR, times: [0, 0.1, 0.9, 1] }}
          />
          <motion.div
            className="absolute inset-x-0 h-6 border-l-2 border-result-bad bg-result-bad-bg"
            style={{ top: 12 + LINE_H * HOT_LINE }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: MARK_AT, duration: 0.3 }}
          />
          {/* lg 두 단에서 가장 좁은 1024px에도 가장 긴 줄이 스크롤 없이 들어가게 글자를 줄인다 */}
          <ol className="relative font-mono text-[12.5px] lg:text-[11px] xl:text-[12.5px]">
            {SQL_LINES.map((line, i) => (
              <motion.li
                key={i}
                className="flex h-6 items-center gap-3 pr-3 pl-2.5 whitespace-pre"
                variants={rise}
                initial="hidden"
                animate="shown"
                custom={0.07 * i}
              >
                <span className="w-4 text-right text-result-muted">{i + 1}</span>
                <span
                  className={cn(
                    'whitespace-pre text-result-body',
                    i === HOT_LINE && 'font-medium text-result-bad-text',
                  )}
                >
                  {line}
                </span>
              </motion.li>
            ))}
          </ol>
        </div>
      </div>

      <motion.div
        className="mt-4 mb-2 text-xs text-result-label"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={PLAN_AT}
      >
        실행계획, 노드마다 자체 시간 / 비중
      </motion.div>
      {/* 좁은 화면에서는 노드를 자르지 않고 안에서 가로로 스크롤한다 */}
      <div className="overflow-x-auto">
        <div className="flex min-w-[330px] items-center">
          {PLAN_PATH.map((node, i) => (
            <Fragment key={node.type + i}>
              {i > 0 && (
                <motion.span
                  className="h-px w-3 shrink-0 origin-left bg-[#c3cad3]"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ delay: PLAN_AT + 0.12 * i, duration: 0.25 }}
                />
              )}
              <motion.div
                className="min-w-0"
                // 테이블 이름이 붙는 노드가 잘리지 않게 폭을 더 준다
                style={{ flex: `${node.grow} 1 0%` }}
                variants={rise}
                initial="hidden"
                animate="shown"
                custom={PLAN_AT + 0.12 * i}
              >
                <PlanNodeCard
                  type={node.type}
                  target={node.target}
                  tone={toneOf(node.share)}
                  metric={`${formatNodeTime(node.ms)} / ${formatPercent(node.share)}`}
                />
              </motion.div>
            </Fragment>
          ))}
        </div>
      </div>

      <motion.div
        className="mt-4 flex items-start gap-3 rounded-md border border-result-line p-4"
        variants={rise}
        initial="hidden"
        animate="shown"
        custom={PLAN_AT + 0.55}
      >
        <motion.span
          className="shrink-0 rounded-xs bg-result-bad-bg px-2 py-0.5 text-xs font-semibold text-result-bad-text"
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 18, delay: PLAN_AT + 0.75 }}
        >
          개선 필요
        </motion.span>
        <p className="text-sm leading-6 text-result-body">
          <span className="font-mono text-[13px] font-medium text-result-ink">d_date</span>를 함수로
          감싸서 걸러지는 행 수를 잘못 추정하고,{' '}
          <span className="font-mono text-[13px] font-medium text-result-ink">store_sales</span>를
          처음부터 끝까지 읽어요.
        </p>
      </motion.div>
    </div>
  )
}
