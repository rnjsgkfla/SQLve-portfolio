import type { ComponentProps, ReactNode } from 'react'

import { cn } from '@/lib/utils'

interface LoginFieldProps extends ComponentProps<'input'> {
  id: string
  label: string
  /** 입력칸 앞쪽 아이콘 (17px) */
  icon: string
  /** 입력칸 뒤쪽 요소 (예: 비밀번호 표시 버튼) */
  trailing?: ReactNode
  error?: string
}

/** 로그인 입력칸: 라벨, 앞쪽 아이콘, 입력, 뒤쪽 요소, 오류 문구 */
export function LoginField({
  id,
  label,
  icon,
  trailing,
  error,
  className,
  ...props
}: LoginFieldProps) {
  const errorId = `${id}-error`
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-bold text-ink">
        {label}
      </label>
      <div
        className={cn(
          'flex h-[46px] items-center gap-[11px] rounded-sm border bg-white px-3.5 shadow-input transition-colors focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/15',
          error ? 'border-destructive' : 'border-line',
        )}
      >
        <img src={icon} alt="" width={17} height={17} className="shrink-0" />
        <input
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            'min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-tertiary',
            className,
          )}
          {...props}
        />
        {trailing}
      </div>
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
