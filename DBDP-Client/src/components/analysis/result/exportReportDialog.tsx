import { useId, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** 백엔드 제한(`ReportExportRequest.title`)과 같다 */
const TITLE_MAX_LENGTH = 200

interface ExportReportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 미리 채울 제목. 불러온 쿼리는 그 이름, 직접 쓴 SQL은 빈 값 */
  defaultTitle: string
  /** 내보내는 중. 창을 닫지 못하게 하고 버튼을 잠근다 */
  pending: boolean
  /** 앞뒤 공백을 뺀 제목. 비웠으면 빈 문자열 */
  onSubmit: (title: string) => void
}

/**
 * 보고서로 내보내기 전에 보고서 제목을 받는 창 (#218).
 *
 * 제목은 보고서 목록과 상세 맨 위에 나오고, 내보낸 뒤에는 바꾸는 API가 없어 여기서만 정한다.
 * 비워도 내보낼 수 있다. 그때는 백엔드가 분석 요청 때의 제목, 그것도 없으면 SQL 첫 줄을 쓴다.
 */
export function ExportReportDialog({
  open,
  onOpenChange,
  defaultTitle,
  pending,
  onSubmit,
}: ExportReportDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value && pending) return
        onOpenChange(value)
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-md" aria-describedby={undefined}>
        {/* 창을 열 때마다 처음 값으로 시작하도록 입력 상태는 안쪽 컴포넌트에 둔다 */}
        <ExportReportForm
          defaultTitle={defaultTitle}
          pending={pending}
          onCancel={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
      </DialogContent>
    </Dialog>
  )
}

function ExportReportForm({
  defaultTitle,
  pending,
  onCancel,
  onSubmit,
}: Pick<ExportReportDialogProps, 'defaultTitle' | 'pending' | 'onSubmit'> & {
  onCancel: () => void
}) {
  const inputId = useId()
  const [title, setTitle] = useState(defaultTitle.slice(0, TITLE_MAX_LENGTH))

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    onSubmit(title.trim())
  }

  return (
    <form className="grid gap-4" onSubmit={handleSubmit}>
      <DialogHeader>
        <DialogTitle>보고서로 내보내기</DialogTitle>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={inputId}>보고서 제목</Label>
        <Input
          id={inputId}
          value={title}
          placeholder="보고서 제목을 입력하세요."
          maxLength={TITLE_MAX_LENGTH}
          autoFocus
          autoComplete="off"
          disabled={pending}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <DialogFooter className="py-3">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          취소
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? '보고서 만드는 중' : '내보내기'}
        </Button>
      </DialogFooter>
    </form>
  )
}
