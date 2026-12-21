import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from 'cn'

import { PRIMARY_LINK, type IntroStart } from '../introStyles'

/** 마무리: 로그인 안내와 시작 버튼 */
export function ClosingSection({ start }: { start: IntroStart }) {
  return (
    <section
      data-intro-step
      className="mx-auto flex max-w-[1120px] flex-col items-center px-6 py-24 text-center break-keep lg:px-10"
    >
      <h2 className="text-[32px] leading-[1.3] font-bold tracking-[-0.02em] text-result-ink">
        그룹사 계정으로 바로 시작해요
      </h2>
      <p className="mt-4 text-base text-result-sub">별도 가입 없이 사번과 비밀번호로 로그인해요.</p>
      <Link to={start.to} className={cn(PRIMARY_LINK, 'mt-8')}>
        {start.header}
        <ArrowRight data-icon="inline-end" aria-hidden />
      </Link>
    </section>
  )
}
