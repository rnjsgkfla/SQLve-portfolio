import { Plus } from 'lucide-react'

interface ConnectRequestButtonProps {
  /** 누르면 새 데이터베이스 연결 등록 다이얼로그를 연다 */
  onRequest: () => void
}

/**
 * 새 데이터베이스 연결 요청 버튼. 검색창 옆에 둔다.
 *
 * 예전에는 목록 끝에 점선 카드로 두었는데, 카드 한 칸을 통째로 차지해 빈 공간이 컸고
 * DB 카드와 같은 무게로 보여 목록을 읽는 흐름을 끊었다.
 */
export function ConnectRequestButton({ onRequest }: ConnectRequestButtonProps) {
  // 주 버튼은 gray/700 바탕, 마우스를 올리면 gray/900 (Figma design system > COLOR > "SQLve Blue (336791)", #193)
  return (
    <button
      type="button"
      onClick={onRequest}
      className="flex h-[38px] items-center gap-1 rounded-sm bg-result-body px-3.5 text-sm font-semibold tracking-[-0.01em] text-white transition-colors outline-none hover:bg-result-ink focus-visible:ring-3 focus-visible:ring-brand/40 active:bg-result-ink"
    >
      <Plus className="size-4" aria-hidden />새 연결 요청
    </button>
  )
}
