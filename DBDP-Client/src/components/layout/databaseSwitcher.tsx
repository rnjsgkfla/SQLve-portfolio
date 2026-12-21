import { ChevronDown } from 'lucide-react'

import { findDatabase, isSelectableDatabase } from '@/api/connectionAdapter'
import databaseIcon from '@/assets/icons/database.svg'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatEngine } from '@/constants/databaseEngines'
import { useDatabases } from '@/hooks/useDatabases'
import { useSelectDatabase } from '@/hooks/useDatabaseParam'
import { useDatabaseStore } from '@/stores/databaseStore'

/**
 * 헤더의 분석 대상 DB 선택. 고른 DB는 useDatabaseStore에 저장한다.
 *
 * DB 이름 길이와 상관없이 옆 메뉴가 밀리지 않도록 너비를 고정한다.
 * 이름이 길면 엔진 버전을 먼저 숨기고(다음 줄로 넘겨 가림), 그래도 넘치면 이름 끝을 말줄임한다.
 * 전체 이름은 마우스를 올리면(title) 보이고, 드롭다운 목록에서는 자르지 않는다.
 *
 * 연결이 끊긴 DB는 분석할 수 없어 고를 수 없다 (서비스 선택 화면의 DB 카드와 같은 규칙).
 */
export function DatabaseSwitcher() {
  const { data, isPending, isError, refetch } = useDatabases()
  const databases = data?.items ?? []
  const selectedDatabaseId = useDatabaseStore((state) => state.selectedDatabaseId)
  const selectDatabase = useSelectDatabase()

  const selected = findDatabase(databases, selectedDatabaseId)
  const selectedVersion = selected && formatEngine(selected.engine, selected.engineVersion)
  const placeholder = isPending
    ? '불러오는 중'
    : isError
      ? 'DB 목록을 불러오지 못함'
      : 'DB를 선택하세요'

  function handleValueChange(id: string) {
    // 항목에서도 막지만, 접속 테스트가 실패한 DB는 저장하지 않는다
    const database = databases.find((item) => item.id === id)
    if (!database || !isSelectableDatabase(database.status)) return
    selectDatabase(id)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        // 스크린리더가 지금 고른 DB도 읽도록 이름에 함께 넣는다
        aria-label={`분석 대상 DB 선택, ${selected ? `현재 ${selected.name} ${selectedVersion}` : placeholder}`}
        title={selected ? `${selected.name} ${selectedVersion}` : undefined}
        // 테두리 없이 연한 회색 바탕(gray/100)으로 누르는 자리를 보인다
        className="flex h-9 w-[200px] shrink-0 items-center gap-2 rounded-sm bg-result-chip px-3 transition-colors outline-none hover:bg-result-line focus-visible:ring-3 focus-visible:ring-ring/50 lg:w-[220px] 2xl:w-[280px]"
      >
        <img src={databaseIcon} alt="" width={16} height={16} className="shrink-0" />
        {selected ? (
          // 한 줄 높이로 자르고 줄바꿈을 허용해, 버전이 안 들어가면 다음 줄로 넘어가 가려지게 한다
          <span className="flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-2 overflow-hidden">
            <span className="max-w-full truncate font-mono text-[14px] leading-5 font-semibold text-result-ink">
              {selected.name}
            </span>
            <span className="font-mono text-[12px] leading-5 whitespace-nowrap text-result-muted">
              {selectedVersion}
            </span>
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-left text-[14px] text-result-muted">
            {placeholder}
          </span>
        )}
        <ChevronDown className="size-4 shrink-0 text-result-muted" strokeWidth={2} />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        className="w-auto min-w-(--radix-dropdown-menu-trigger-width)"
      >
        {/* 목록 제목: DB 항목보다 작고 흐리게 하고 구분선으로 나눠 항목과 구분한다 */}
        <DropdownMenuLabel className="px-2 pt-2 pb-1.5 text-[13px] tracking-wide text-ink-tertiary">
          분석 대상 DB
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {isPending && <p className="px-2 py-2 text-[15px] text-muted-foreground">불러오는 중</p>}
        {isError && (
          <>
            <p className="px-2 py-2 text-[15px] text-destructive">DB 목록을 불러오지 못했습니다</p>
            {/* 메뉴가 닫히지 않게 막고 다시 불러온다 */}
            <DropdownMenuItem
              className="text-[15px]"
              onSelect={(event) => {
                event.preventDefault()
                void refetch()
              }}
            >
              다시 시도
            </DropdownMenuItem>
          </>
        )}
        {!isPending && !isError && databases.length === 0 && (
          <p className="px-2 py-2 text-[15px] text-muted-foreground">
            접근할 수 있는 DB가 없습니다
          </p>
        )}
        <DropdownMenuRadioGroup value={selectedDatabaseId ?? ''} onValueChange={handleValueChange}>
          {databases.map((database) => {
            const selectable = isSelectableDatabase(database.status)
            return (
              <DropdownMenuRadioItem
                key={database.id}
                value={database.id}
                disabled={!selectable}
                className="gap-2.5 py-2 pr-9"
              >
                <span className="font-mono text-[15px] font-medium">{database.name}</span>
                <span className="font-mono text-[13px] text-ink-tertiary">
                  {formatEngine(database.engine, database.engineVersion)}
                </span>
                {!selectable && (
                  <span className="ml-auto pl-4 text-[13px] text-destructive">연결 끊김</span>
                )}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
