/**
 * 빈 줄(`\n\n`)로 나뉜 설명을 문단으로 그린다.
 * 병목 원인이나 개선 효과가 다른 이야기로 넘어갈 때 줄을 띄워 읽기 쉽게 한다.
 */
export function Paragraphs({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className}>
      {text.split(/\n{2,}/).map((paragraph, index) => (
        // 같은 문단이 두 번 나올 수 있어 순서를 함께 쓴다. 문단은 순서가 바뀌지 않는다
        <p key={`${index}-${paragraph}`} className="mt-3.5 first:mt-0">
          {paragraph}
        </p>
      ))}
    </div>
  )
}
