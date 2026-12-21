import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'

import type { DatabaseSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import { useServiceAction } from '@/hooks/useConnections'

/** 연한 위험 배경에서도 작은 글자를 읽을 수 있도록 진한 상태 색을 쓴다. */
const DANGER_ITEM =
  'data-[variant=destructive]:text-state-bad data-[variant=destructive]:focus:bg-result-bad-bg data-[variant=destructive]:focus:text-state-bad data-[variant=destructive]:*:[svg]:text-state-bad'
const DANGER_BUTTON =
  'bg-result-bad-bg text-state-bad hover:bg-result-bad/15 focus-visible:ring-result-bad/20'

export function ServiceActions({ database }: { database: DatabaseSummary }) {
  const [open, setOpen] = useState(false)
  const mutation = useServiceAction()
  const paired = database.staging !== null && database.production !== null
  const id = paired
    ? database.id
    : database.connectionIds.length === 1
      ? database.connectionIds[0]
      : null
  const close = () => {
    setOpen(false)
    mutation.reset()
  }

  function disconnect() {
    if (!id || mutation.isPending) return
    mutation.mutate(
      { resource: paired ? 'services' : 'connections', id },
      {
        onSuccess: () => {
          toast.success(paired ? '내 목록에서 뺐어요.' : '연결을 끊었어요.')
          close()
        },
      },
    )
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`${database.name} 메뉴`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            variant="destructive"
            className={DANGER_ITEM}
            onSelect={() => setOpen(true)}
          >
            연결 끊기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value && !mutation.isPending) close()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {paired ? `‘${database.name}’ 서비스와의 연결을 끊을까요?` : '연결을 끊을까요?'}
            </DialogTitle>
            {paired ? (
              <DialogDescription>내 서비스 목록에서 이 서비스가 사라져요.</DialogDescription>
            ) : (
              <DialogDescription>
                {database.name} 서비스와 연결 정보, 스키마, 수집 이력이 영구 삭제돼요. 분석 이력은
                남아요. 이 작업은 되돌릴 수 없어요.
              </DialogDescription>
            )}
          </DialogHeader>
          {mutation.isError && (
            <p role="alert" className="text-sm text-state-bad">
              {mutation.error.message}
            </p>
          )}
          {/* 버튼 줄 위아래 여백을 기본(16px)보다 조금 줄인다 */}
          <DialogFooter className="py-3">
            <Button variant="outline" disabled={mutation.isPending} onClick={close}>
              취소
            </Button>
            {id && (
              <Button
                variant="destructive"
                className={DANGER_BUTTON}
                disabled={mutation.isPending}
                onClick={disconnect}
              >
                {mutation.isPending ? '처리 중' : '연결 끊기'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
