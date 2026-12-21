import type { ReactNode } from 'react'

import { InfoTooltip } from '@/components/common/infoTooltip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ANALYSIS_POLICIES } from '@/constants/analysisPolicies'
import { cn } from '@/lib/utils'

import { INPUT_BOX } from './inputStyles'

interface PolicySelectProps {
  value: string
  onChange: (policyId: string) => void
}

function Criterion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4">
      <dt className="w-21 shrink-0 text-[#c9d0d9]">{label}</dt>
      <dd className="font-medium whitespace-nowrap text-white">{children}</dd>
    </div>
  )
}

/**
 * 판정 기준: 정책 선택과 정보 버튼. 기준 값(슬로우 기준, 허용 추정 오차, 측정 방식)은
 * 정보 버튼에 마우스를 올리거나 포커스하면 툴팁으로 보인다.
 */
export function PolicySelect({ value, onChange }: PolicySelectProps) {
  const policy = ANALYSIS_POLICIES.find((p) => p.id === value) ?? ANALYSIS_POLICIES[0]

  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-xs whitespace-nowrap text-result-sub">판정 기준</span>
      <Select value={policy.id} onValueChange={onChange}>
        <SelectTrigger
          aria-label="적용할 운영 정책"
          className={cn(INPUT_BOX, 'h-8! w-47.5 min-w-0 px-3.5 text-sm text-ink')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {ANALYSIS_POLICIES.map((p) => (
            <SelectItem key={p.id} value={p.id} className="text-sm">
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <InfoTooltip
        label="판정 기준 보기"
        className="text-result-sub"
        // v7 툴팁: 진한 회색 상자에 기준 이름과 값을 두 칸으로 맞춘다. 화살표도 같은 색으로 칠한다
        contentClassName="max-w-none rounded-xs bg-result-body px-3 py-2.5 text-xs leading-4 shadow-popover [&_svg]:bg-result-body [&_svg]:fill-result-body"
      >
        <dl className="flex flex-col gap-1.5">
          <Criterion label="슬로우 기준">실행시간 {policy.slowThresholdSec} s 이상</Criterion>
          <Criterion label="허용 추정 오차">{policy.maxEstimateErrorRatio}배 이내</Criterion>
          <Criterion label="측정 방식">
            워밍업 {policy.warmupRuns}회 후 {policy.measureRuns}회 측정
          </Criterion>
        </dl>
      </InfoTooltip>
    </div>
  )
}
