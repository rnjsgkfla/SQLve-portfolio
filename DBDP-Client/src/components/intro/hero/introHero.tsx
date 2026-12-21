import { ArrowRight } from 'lucide-react'
import { motion } from 'motion/react'
import { Link } from 'react-router'
import { cn } from 'cn'

import { buttonVariants } from '@/components/ui/button'

import { rise } from '../introMotion'
import { scrollToIntroStep } from '../introPaging'
import { PRIMARY_LINK, type IntroStart } from '../introStyles'
import { HeroStage } from './heroStage'
import { IntroFlow } from './introFlow'

/**
 * 첫 화면: 한 줄 소개, 시작 버튼, 흐름 띠. 화면 높이에서 조금 모자라게 잡아(`--intro-peek`)
 * 아래 기능 구간의 장면 판 윗부분이 걸쳐 보이게 한다. 글자가 경계에 잘리지 않는 높이로 맞췄다.
 */
export function IntroHero({ start }: { start: IntroStart }) {
  return (
    <HeroStage className="bg-linear-to-b from-brand-surface to-white">
      <motion.div
        className="mx-auto flex min-h-[calc(100svh-var(--intro-header-height)-var(--intro-peek))] max-w-[1120px] flex-col items-center justify-center px-6 py-12 text-center break-keep [--intro-peek:200px] lg:px-10"
        initial="hidden"
        animate="shown"
      >
        <motion.p className="mb-5 text-sm font-semibold text-brand" variants={rise} custom={0}>
          당신의 쿼리를 SOLve하다
        </motion.p>
        <motion.h1
          className="text-[32px] leading-[1.25] font-bold tracking-[-0.03em] text-result-ink sm:text-[52px]"
          variants={rise}
          custom={1}
        >
          느린 SQL의 원인을 찾고
          <br />
          근거를 담아 DBA에게
        </motion.h1>
        <motion.p
          className="mt-6 max-w-[560px] text-lg leading-8 text-result-sub"
          variants={rise}
          custom={2}
        >
          개발자는 SQL 쿼리의 병목을 빠르게 진단하고
          <br />
          DBA는 보고서로 바로 확인해요.
        </motion.p>
        <motion.div
          className="mt-10 flex flex-wrap justify-center gap-3"
          variants={rise}
          custom={3}
        >
          <Link to={start.to} className={PRIMARY_LINK}>
            {start.hero}
            <ArrowRight data-icon="inline-end" aria-hidden />
          </Link>
          <a
            href="#features"
            onClick={(event) => {
              // 첫 기능 구간으로 바로 뛰지 않고 구간 단위 스크롤과 같은 움직임으로 내려간다
              const first = document.querySelector<HTMLElement>('#features [data-intro-step]')
              if (!first) return
              event.preventDefault()
              scrollToIntroStep(first)
            }}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'xl' }),
              'border-result-line bg-white font-semibold text-result-body',
            )}
          >
            기능 살펴보기
          </a>
        </motion.div>
        <div className="mt-16 flex w-full justify-center">
          <IntroFlow />
        </div>
      </motion.div>
    </HeroStage>
  )
}
