import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

/**
 * 인쇄하는 동안의 출력 시각(ISO). 인쇄 중이 아니면 null이다. 브라우저 메뉴나 단축키로 인쇄해도 동작한다.
 * PDF 파일 이름이 되도록 문서 제목도 인쇄하는 동안 바꾼다. `title`이 null이면 아무것도 하지 않는다.
 */
export function usePrinting(title: string | null) {
  const [printedAt, setPrintedAt] = useState<string | null>(null)
  useEffect(() => {
    if (!title) return
    const original = document.title
    function start() {
      document.title = title as string
      // 인쇄 화면을 찍기 전에 문서가 그려져 있어야 해서 바로 반영한다
      flushSync(() => setPrintedAt(new Date().toISOString()))
    }
    function end() {
      document.title = original
      setPrintedAt(null)
    }
    window.addEventListener('beforeprint', start)
    window.addEventListener('afterprint', end)
    return () => {
      window.removeEventListener('beforeprint', start)
      window.removeEventListener('afterprint', end)
      document.title = original
    }
  }, [title])
  return printedAt
}
