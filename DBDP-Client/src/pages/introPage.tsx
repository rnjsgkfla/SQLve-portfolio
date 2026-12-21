import { MotionConfig } from 'motion/react'

import { ClosingSection } from '@/components/intro/closing/closingSection'
import { FeatureList } from '@/components/intro/feature/featureList'
import { IntroFooter } from '@/components/intro/footer/introFooter'
import { IntroHeader } from '@/components/intro/header/introHeader'
import { IntroHero } from '@/components/intro/hero/introHero'
import { useIntroPaging } from '@/components/intro/introPaging'
import type { IntroStart } from '@/components/intro/introStyles'
import { RoleSection } from '@/components/intro/roles/roleSection'
import { ROUTES } from '@/constants/routes'
import { useCurrentUser } from '@/hooks/useCurrentUser'

/**
 * 서비스 소개 페이지(`/`). 서비스를 쓰기 전의 사람(도입 검토자, 처음 안내받은 팀원)이 언제든 열어 보는 곳이다.
 * 로그인 없이 열린다. 이미 로그인한 사람에게는 로그인 버튼 대신 `서비스로 가기`(서비스 선택)를 보여 준다.
 * 로그인했다고 소개를 건너뛰게 하지 않는다: 언제든 열어 보는 곳이고, 목 모드는 늘 로그인된 상태라
 * 건너뛰면 소개를 볼 수 없다.
 *
 * 위에서 아래로: 머리줄 / 첫 화면 / 기능 네 구간 / 역할 / 마무리 / 맨 아래(팀원).
 * 구간마다 `components/intro/` 아래 폴더가 하나씩 있다.
 * 넓은 화면에서는 조금만 내려도 다음 구간에 멈춘다(`useIntroPaging`, 브라우저 스크롤 스냅).
 */
export function IntroPage() {
  // 로그인 여부를 몰라도(묻는 중, 오류) 소개는 그대로 보여 주고 버튼만 로그인으로 둔다
  const { data: user } = useCurrentUser()
  useIntroPaging()
  const start: IntroStart = user
    ? { to: ROUTES.DATABASE_SELECT, header: '서비스로 가기', hero: '서비스로 가기' }
    : { to: ROUTES.LOGIN, header: '로그인', hero: '로그인하고 시작하기' }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-svh bg-white">
        <IntroHeader start={start} />
        <main>
          <IntroHero start={start} />
          <FeatureList />
          <RoleSection />
          <ClosingSection start={start} />
        </main>
        <IntroFooter />
      </div>
    </MotionConfig>
  )
}
