import { Check } from 'lucide-react'
import { motion } from 'motion/react'

import { INTRO_ROLES } from '../introContent'
import { EASE_OUT, rise } from '../introMotion'

/** 역할 구간: 개발자는 분석하고 DBA는 판단한다. 카드에 마우스를 올리면 살짝 뜬다 */
export function RoleSection() {
  return (
    <section
      aria-labelledby="intro-roles"
      data-intro-step
      className="bg-result-canvas lg:flex lg:min-h-[calc(100svh-var(--intro-header-height))] lg:items-center"
    >
      <div className="mx-auto w-full max-w-[1120px] px-6 py-24 break-keep lg:px-10 lg:py-12">
        <motion.h2
          id="intro-roles"
          className="text-center text-[32px] leading-[1.3] font-bold tracking-[-0.02em] text-result-ink"
          initial="hidden"
          whileInView="shown"
          viewport={{ once: true, amount: 0.6 }}
          variants={rise}
        >
          개발자는 분석하고, DBA는 판단해요
        </motion.h2>
        <div className="mt-12 grid gap-5 md:grid-cols-2">
          {INTRO_ROLES.map((r, i) => (
            <motion.article
              key={r.role}
              className="rounded-lg bg-white p-8 shadow-card"
              initial="hidden"
              whileInView="shown"
              viewport={{ once: true, amount: 0.4 }}
              variants={rise}
              custom={i}
              whileHover={{ y: -4, transition: { duration: 0.2, ease: EASE_OUT } }}
            >
              <span className="rounded-xs bg-brand-subtle px-2 py-1 text-sm font-semibold text-brand-strong">
                {r.role}
              </span>
              <p className="mt-4 text-xl font-bold text-result-ink">{r.summary}</p>
              <ul className="mt-5 flex flex-col gap-3">
                {r.items.map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2.5 text-[15px] leading-6 text-result-body"
                  >
                    <Check
                      className="mt-1 size-4 shrink-0 text-brand"
                      strokeWidth={2.5}
                      aria-hidden
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </motion.article>
          ))}
        </div>
        <p className="mt-8 text-center text-sm text-result-label">
          SQLve는 운영 DB를 바꾸지 않고 제안만 해요. 운영에 반영할지는 DBA가 정해요.
        </p>
      </div>
    </section>
  )
}
