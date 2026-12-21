interface PagePlaceholderProps {
  title: string
  description?: string
}

/** 화면 구현 전 자리 표시용 */
export function PagePlaceholder({ title, description }: PagePlaceholderProps) {
  return (
    <section className="space-y-2">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </section>
  )
}
