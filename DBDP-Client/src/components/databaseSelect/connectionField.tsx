import type { ReactNode } from 'react'

import { Label } from '@/components/ui/label'

interface ConnectionFieldProps {
  /** 입력칸의 id. 라벨, 오류 문구를 이 값으로 잇는다 */
  id: string
  label: string
  /** 필수 항목이면 라벨 옆에 * 를 붙인다 */
  required?: boolean
  /** 입력칸 아래 도움 문구. 오류가 있으면 오류 문구로 바뀐다 */
  hint?: string
  error?: string
  /** 입력칸 (Input, Textarea, Select 등) */
  children: ReactNode
}

/** 연결 등록 다이얼로그의 입력칸 한 칸: 라벨, 입력, 도움 문구 또는 오류 문구 */
export function ConnectionField({
  id,
  label,
  required,
  hint,
  error,
  children,
}: ConnectionFieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="gap-1 text-sm font-medium tracking-[-0.01em] text-[#191f28]">
        {label}
        {required && (
          <span className="text-destructive" aria-hidden>
            *
          </span>
        )}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-[13px] text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="text-[13px] tracking-[-0.01em] text-[#6b7684]">{hint}</p>
      )}
    </div>
  )
}
