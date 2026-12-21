import sqlveWordmark from '@/assets/sqlveWordmark.png'

import { INTRO_COMPONENTS } from '../introContent'

/** 맨 아래: 로고와 팀 이름, 시스템 구성 */
export function IntroFooter() {
  return (
    <footer className="border-t border-result-line">
      <div className="mx-auto flex max-w-[1120px] flex-col gap-6 px-6 py-10 sm:flex-row sm:items-start sm:justify-between lg:px-10">
        <div className="flex flex-col gap-2">
          <img
            src={sqlveWordmark}
            alt="SQLve"
            width={84}
            height={22}
            className="h-[22px] w-[84px] object-contain object-left opacity-80"
          />
          <span className="text-xs text-result-muted">Team DBDBDEEP</span>
        </div>
        <div className="flex flex-col gap-3 sm:items-end">
          <span className="text-[11px] font-semibold tracking-[0.14em] text-result-muted">
            COMPONENTS
          </span>
          <ul aria-label="구성 요소" className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            {INTRO_COMPONENTS.map((m) => (
              <li key={m.name} className="flex items-baseline gap-1.5">
                <span className="font-semibold text-result-body">{m.name}</span>
                <span className="text-[13px] text-result-muted">{m.role}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  )
}
