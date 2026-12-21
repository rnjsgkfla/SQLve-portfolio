import { Search } from 'lucide-react'

interface DatabaseSearchProps {
  value: string
  onChange: (value: string) => void
}

/** 서비스, DB 이름 검색 입력. 회색 바탕 위에서 구분되도록 흰 바탕에 테두리를 둔다. */
export function DatabaseSearch({ value, onChange }: DatabaseSearchProps) {
  return (
    <div className="flex h-[38px] w-[260px] items-center gap-2 rounded-sm border border-[#d1d6db] bg-white px-3 shadow-input transition-colors focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
      <Search className="size-3.5 shrink-0 text-[#6b7684]" aria-hidden />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="서비스, DB 이름 검색"
        placeholder="서비스, DB 이름 검색"
        className="w-full bg-transparent text-sm tracking-[-0.01em] text-[#191f28] outline-none placeholder:text-[#6b7684]"
      />
    </div>
  )
}
