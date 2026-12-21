import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { UnsavedAnalysisGuard } from '@/hooks/useUnsavedAnalysisGuard'

/** 훅이 돌려주는 값을 그대로 받는다 */
type UnsavedAnalysisDialogProps = UnsavedAnalysisGuard

/**
 * 저장하지 않은 분석 결과를 들고 SQL 분석 화면을 떠나려 할 때 묻는 창 (`useUnsavedAnalysisGuard`).
 *
 * 저장(보고서로 내보내기)과 삭제(버리고 떠나기) 중 하나를 고른다. ESC나 바깥 누르기로 닫으면
 * 어느 쪽도 고르지 않은 것이라 결과 화면에 그대로 머무른다.
 */
export function UnsavedAnalysisDialog({
  open,
  pending,
  save,
  discard,
  stay,
}: UnsavedAnalysisDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value && !pending) stay()
      }}
    >
      {/* 설명 두 줄이 꺾이지 않는 너비(기본 sm = 24rem보다 넓게). 좁은 화면에서는 공통 상한이 먼저 걸린다 */}
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>분석 결과를 저장하시겠습니까?</DialogTitle>
          {/* 두 문장을 한 줄씩 끊어 저장과 삭제가 무엇을 하는지 나란히 읽히게 한다 */}
          <DialogDescription asChild>
            <div className="whitespace-nowrap">
              <p>저장하면 보고서 목록에서 다시 확인할 수 있어요.</p>
              <p>삭제하면 해당 분석 결과는 사라지고 새 분석으로 시작해요.</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        {/* 버튼 줄 위아래 여백을 기본(16px)보다 조금 줄인다 (연결 끊기 창과 같다) */}
        <DialogFooter className="py-3">
          <Button variant="outline" disabled={pending} onClick={discard}>
            삭제
          </Button>
          <Button disabled={pending} onClick={save}>
            {pending ? '보고서 만드는 중' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
