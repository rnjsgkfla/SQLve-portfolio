import { NavLink } from 'react-router'

import sqlAnalysisIcon from '@/assets/icons/sqlAnalysis.svg'
import { ROUTES } from '@/constants/routes'
import { cn } from '@/lib/utils'

const NAV_ITEMS = [
  { to: ROUTES.DASHBOARD, label: '대시보드' },
  { to: ROUTES.ERD_MAP, label: 'ERD 맵' },
  { to: ROUTES.ANALYSIS, label: 'SQL 분석', emphasis: true },
  { to: ROUTES.REPORTS, label: '보고서' },
] as const

/**
 * 메뉴 하나의 크기와 글자.
 *
 * 글자는 15px. 다른 메뉴는 gray/600 SemiBold, 지금 화면은 gray/900 Bold다.
 * 바탕은 두 단계로 나눈다: 마우스를 올리면 gray/100, 지금 화면은 한 단계 진한 gray/200을 깐다.
 * SQL 분석은 같은 방식으로 primary-surface(마우스) / primary-subtle(지금 화면)을 쓴다.
 * 지금 화면은 굵기와 바탕 진하기가 둘 다 달라 마우스를 올린 메뉴와 겹쳐 보이지 않는다.
 */
const ITEM_CLASS =
  'flex h-9 shrink-0 items-center gap-1.5 rounded-sm px-3 text-[15px] whitespace-nowrap transition-colors'

/**
 * 상단 메뉴. 지금 화면 메뉴는 글자를 진하고 굵게 하고 바탕을 깐다.
 * SQL 분석은 핵심 기능이라 아이콘과 포인트 컬러(`--brand`)로 항상 강조한다.
 */
export function MainNav() {
  return (
    <nav className="flex shrink-0 items-center gap-1">
      {NAV_ITEMS.map((item) => {
        const emphasis = 'emphasis' in item && item.emphasis

        return (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              cn(
                ITEM_CLASS,
                emphasis
                  ? 'text-brand hover:bg-brand-surface'
                  : 'text-result-sub hover:bg-result-chip hover:text-result-ink',
                isActive ? 'font-bold' : 'font-semibold',
                isActive &&
                  (emphasis
                    ? 'bg-brand-subtle hover:bg-brand-subtle'
                    : 'bg-result-line text-result-ink hover:bg-result-line'),
              )
            }
          >
            {emphasis && (
              <img src={sqlAnalysisIcon} alt="" width={16} height={16} className="size-4" />
            )}
            {item.label}
          </NavLink>
        )
      })}
    </nav>
  )
}
