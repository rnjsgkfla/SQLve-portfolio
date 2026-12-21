import { Link } from 'react-router'
import { cn } from 'cn'

import sqlveWordmark from '@/assets/sqlveWordmark.png'
import { PRIMARY_BUTTON } from '@/components/common/cardStyles'
import { buttonVariants } from '@/components/ui/button'
import { useScrolled } from '@/hooks/useScrolled'

import type { IntroStart } from '../introStyles'
import { ScrollProgress } from './scrollProgress'

/** 위에 붙는 머리줄: 로고와 시작 버튼. 내리면 그림자가 생기고 아래 테두리에 읽은 만큼 막대가 찬다 */
export function IntroHeader({ start }: { start: IntroStart }) {
  const scrolled = useScrolled()

  return (
    <header
      className={cn(
        'sticky top-0 z-20 border-b border-result-line bg-white/90 backdrop-blur transition-shadow duration-300',
        scrolled && 'shadow-card',
      )}
    >
      <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-6 lg:px-10">
        <img
          src={sqlveWordmark}
          alt="SQLve"
          width={105}
          height={28}
          className="h-7 w-[105px] object-contain object-left"
        />
        <Link
          to={start.to}
          className={cn(buttonVariants({ size: 'lg' }), PRIMARY_BUTTON, 'px-4 font-semibold')}
        >
          {start.header}
        </Link>
      </div>
      <ScrollProgress />
    </header>
  )
}
