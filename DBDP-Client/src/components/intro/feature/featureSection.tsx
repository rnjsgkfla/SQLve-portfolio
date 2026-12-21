import { useRef } from 'react'
import { Check } from 'lucide-react'
import { motion, useInView, type Variants } from 'motion/react'
import { cn } from 'cn'

import type { IntroFeature } from '../introContent'
import { ScenePanel } from './scenePanel'
import { IntroScene } from './scenes/introScene'

const EASE_OUT = [0.22, 1, 0.36, 1] as const

/** 글은 제목, 설명, 요점 순서로 조금씩 늦게 떠오른다 */
const rise: Variants = {
  hidden: { opacity: 0, y: 14 },
  shown: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, ease: EASE_OUT, delay: 0.06 * i },
  }),
}

/**
 * 소개 페이지의 기능 구간 하나: 한쪽은 글, 다른 쪽은 장면.
 * 구간마다 글과 장면의 좌우를 바꿔(`reverse`) 읽는 흐름이 지그재그로 이어지게 한다.
 * 장면은 구간이 화면에 들어온 뒤에 그려서, 스크롤해 내려왔을 때 처음부터 재생된다.
 * 장면 판은 스크롤에 살짝 늦게 따라오고 마우스 쪽으로 조금 기운다(ScenePanel).
 */
export function FeatureSection({
  feature,
  index,
  reverse = false,
}: {
  feature: IntroFeature
  index: number
  reverse?: boolean
}) {
  const sceneRef = useRef<HTMLDivElement>(null)
  const sceneInView = useInView(sceneRef, { once: true, amount: 0.35 })

  return (
    <section
      aria-labelledby={`feature-${feature.id}`}
      data-intro-step
      // 넓은 화면에서는 구간 하나가 한 화면(머리줄 아래)을 채워, 구간 단위로 넘길 때 한 구간만 보인다
      className="mx-auto grid w-full max-w-[1120px] grid-cols-1 items-center gap-12 px-6 py-20 lg:min-h-[calc(100svh-var(--intro-header-height))] lg:grid-cols-2 lg:content-center lg:gap-16 lg:px-10 lg:py-8"
    >
      <motion.div
        className={cn('min-w-0 break-keep', reverse && 'lg:order-2')}
        initial="hidden"
        whileInView="shown"
        viewport={{ once: true, amount: 0.4 }}
      >
        <motion.p className="mb-4 text-sm font-semibold text-brand" variants={rise} custom={0}>
          <span className="font-mono">{String(index + 1).padStart(2, '0')}</span>
          <span className="mx-2 text-result-faint">/</span>
          {feature.label}
        </motion.p>
        <motion.h2
          id={`feature-${feature.id}`}
          className="text-[32px] leading-[1.3] font-bold tracking-[-0.02em] whitespace-pre-line text-result-ink"
          variants={rise}
          custom={1}
        >
          {feature.title}
        </motion.h2>
        {/* 문장이 끝날 때마다 줄을 바꾼다(문구의 \n) */}
        <motion.p
          className="mt-4 text-base leading-7 whitespace-pre-line text-result-sub"
          variants={rise}
          custom={2}
        >
          {feature.description}
        </motion.p>
        <ul className="mt-6 flex flex-col gap-2.5">
          {feature.points.map((point, i) => (
            <motion.li
              key={point}
              className="flex items-start gap-2.5 text-[15px] leading-6 text-result-body"
              variants={rise}
              custom={3 + i}
            >
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-subtle">
                <Check className="size-3 text-brand-strong" strokeWidth={3} aria-hidden />
              </span>
              {point}
            </motion.li>
          ))}
        </ul>
      </motion.div>

      <ScenePanel panelRef={sceneRef} className={cn('min-w-0', reverse && 'lg:order-1')}>
        {sceneInView && <IntroScene id={feature.id} />}
      </ScenePanel>
    </section>
  )
}
