import { LogOut } from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useLogout } from '@/hooks/useLogout'

/**
 * 헤더 사용자 영역: 둥근 아바타와 이름. 사진이 없으면 이름 첫 글자를 보여 준다.
 * 누르면 메뉴가 열리고, 맨 위에 직무 / 사번을 보여 준 뒤 로그아웃을 둔다.
 * 헤더에는 이름만 두어 한 줄로 가볍게 보이게 한다.
 */
export function UserMenu() {
  const { data: user, isPending } = useCurrentUser()
  const logout = useLogout()

  // 불러오는 동안 같은 크기의 자리를 잡아, 사용자 정보가 나타날 때 헤더가 흔들리지 않게 한다
  if (isPending) {
    return (
      <div className="flex items-center gap-2 px-1.5" aria-hidden>
        <span className="size-8 animate-pulse rounded-full bg-result-chip" />
        <span className="hidden h-[14px] w-10 animate-pulse rounded-xs bg-result-chip xl:block" />
      </div>
    )
  }
  if (!user) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        // 스크린리더가 누구의 메뉴인지 알 수 있게 이름을 함께 읽는다
        aria-label={`${user.name} 사용자 메뉴`}
        // -mr-1.5: 바탕 여백(px-1.5)만큼 오른쪽으로 내어, 이름 끝이 헤더 오른쪽 여백에 맞게 한다
        className="-mr-1.5 flex h-9 items-center gap-2 rounded-sm px-1.5 transition-colors outline-none hover:bg-result-chip focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=open]:bg-result-chip"
      >
        {user.profileImageUrl ? (
          <img
            src={user.profileImageUrl}
            alt=""
            width={32}
            height={32}
            className="size-8 rounded-full object-cover"
          />
        ) : (
          <span className="flex size-8 items-center justify-center rounded-full bg-result-chip text-[13px] font-semibold text-result-label">
            {user.name.slice(0, 1)}
          </span>
        )}
        {/* 좁은 화면(xl 미만)에서는 이름을 숨기고 아바타만 둔다. 이름은 aria-label로 읽힌다 */}
        <span className="hidden text-[14px] font-semibold whitespace-nowrap text-result-body xl:inline">
          {user.name}
        </span>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-auto min-w-[200px]">
        <DropdownMenuLabel className="flex flex-col gap-0.5 px-2 py-2">
          <span className="text-[14px] font-semibold text-result-ink">{user.name}</span>
          <span className="text-[13px] font-normal text-result-muted">
            {user.role} / {user.employeeNo}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={logout.isPending}
          onSelect={() => logout.mutate()}
          className="gap-2 px-2 py-1.5 text-[14px]"
        >
          <LogOut className="size-4" aria-hidden />
          {logout.isPending ? '로그아웃 중' : '로그아웃'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
