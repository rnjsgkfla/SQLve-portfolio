import { FileCodeIcon, FolderOpenIcon, RotateCcwIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface EditorToolbarProps {
  /** 불러온 쿼리의 이름. 직접 쓴 SQL이면 빈 값이고 백엔드가 이름을 지어 준다 */
  name: string
  onOpenLibrary: () => void
  /** `PostgreSQL 18`처럼 분석 대상 DB의 엔진과 버전. 모르면 null (표시하지 않음) */
  engineLabel: string | null
  onClear: () => void
  /** 지울 게 없으면 막는다 */
  clearDisabled?: boolean
  /** 분석이 도는 동안은 불러오기와 초기화를 막는다 */
  disabled?: boolean
}

/**
 * 에디터 위 줄: 쿼리 이름, SQL 불러오기, DB 엔진, 초기화.
 *
 * 이름은 사용자가 적지 않는다. 대시보드나 SQL 불러오기로 가져온 쿼리는 그 이름이 보이고,
 * 직접 쓴 SQL은 백엔드가 이름을 지어 준다.
 * 와이어프레임에는 `PostgreSQL 18 / UTF-8`로 인코딩까지 있지만, 인코딩은 받을 수 있는 값이 없어 뺐다.
 */
export function EditorToolbar({
  name,
  onOpenLibrary,
  engineLabel,
  onClear,
  clearDisabled = false,
  disabled = false,
}: EditorToolbarProps) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-input-panel px-4">
      {/*
       * 입력 칸이 아니라 표시만 한다(#202). 테두리와 흰 바탕이 있으면 적을 수 있는 칸으로 보여서,
       * 상자 없이 아이콘과 글자만 둔다. 긴 이름은 말줄임표로 줄이고 마우스를 올리면 전체를 보여 준다
       */}
      <div
        role="group"
        aria-label="쿼리 이름"
        title={name || undefined}
        className="flex min-w-0 shrink items-center gap-2 pr-2 text-sm leading-5"
      >
        <FileCodeIcon
          className={cn('size-4 shrink-0', name ? 'text-result-sub' : 'text-ink-tertiary')}
          aria-hidden
        />
        {name ? (
          <span className="min-w-0 truncate font-medium text-ink">{name}</span>
        ) : (
          <span className="min-w-0 truncate text-ink-tertiary">
            직접 쓴 SQL은 이름이 자동으로 정해져요
          </span>
        )}
      </div>
      <Button
        variant="outline"
        onClick={onOpenLibrary}
        disabled={disabled}
        className="h-10 shrink-0 gap-1.5 rounded-sm border-input-outline bg-white px-3.5 text-sm font-medium text-result-body"
      >
        <FolderOpenIcon className="size-4" aria-hidden />
        SQL 불러오기
      </Button>

      <div className="flex-1" />

      {engineLabel && (
        <span className="shrink-0 font-mono text-xs whitespace-nowrap text-result-label">
          {engineLabel}
        </span>
      )}
      <button
        type="button"
        onClick={onClear}
        disabled={clearDisabled || disabled}
        className="flex shrink-0 items-center gap-1 rounded-xs px-2 py-1 text-xs font-medium text-result-sub hover:bg-surface-selected disabled:pointer-events-none disabled:text-[#b8bfc9]"
      >
        <RotateCcwIcon className="size-3.5" aria-hidden />
        초기화
      </button>
    </div>
  )
}
