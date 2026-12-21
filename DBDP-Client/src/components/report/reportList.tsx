import { useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { Link } from 'react-router'

import type { ReportListItem, ReportPerson } from '@/api/report'
import type { CurrentUser } from '@/api/types'
import { toReportDetail } from '@/constants/routes'
import { cn } from '@/lib/utils'

import {
  formatShortDateTime,
  isWaiting,
  personLabel,
  personName,
  reportNumber,
  STATUS_TABS,
  type ListView,
} from './reportFormat'
import { changedWithin, listOrder, listTime } from './reportOrder'
import { ReportStatus } from './reportStatus'

interface ReportListProps {
  items: ReportListItem[]
  view: ListView
  /** 로그인한 사람. 내가 만든 보고서를 가려내는 데 쓴다 (`요청자` 칸) */
  me: CurrentUser | null
}

interface Column {
  label: string
  className?: string
}

/**
 * 표와 그 위 제목 줄이 같은 자리에서 시작하도록 쓰는 좌우 여백.
 * 첫 칸과 마지막 칸, 탭 줄, 쪽 줄, 그리고 `ReportPage`의 제목·설명이 함께 쓴다.
 */
export const LIST_GUTTER = 'px-4'

/*
  칸 너비 (와이어프레임 Section 1-new). 보고서 제목 칸만 남는 폭을 가져가고 나머지는 고정이다.
  시각 칸도 다른 칸처럼 왼쪽 정렬이다. 한 칸만 오른쪽으로 붙이면 그 칸만 이름과 값이 다른
  자리에서 시작해, 훑어 내려갈 때 눈이 한 번 걸린다.

  고정 칸 합이 좁은 화면에서도 가로 스크롤을 만들지 않을 만큼이라, 모자라면 제목 칸부터 줄고
  칸 안의 값은 줄바꿈 없이 말줄임표가 된다. 가로로 미는 표는 오른쪽 끝 값(시각)을 못 보게 한다.
*/
const COLUMNS: Record<ListView, Column[]> = {
  developer: [
    { label: '상태', className: 'w-[110px]' },
    { label: '보고서 번호', className: 'w-[150px]' },
    { label: '보고서 제목' },
    { label: '결정한 DBA', className: 'w-[180px]' },
    { label: '참고 사례', className: 'w-[190px]' },
    { label: '최근 변경', className: 'w-[140px]' },
  ],
  dba: [
    { label: '상태', className: 'w-[110px]' },
    { label: '보고서 번호', className: 'w-[150px]' },
    { label: '보고서 제목' },
    { label: '요청자', className: 'w-[180px]' },
    { label: '참고 사례', className: 'w-[190px]' },
    { label: '요청 시각', className: 'w-[140px]' },
  ],
}

/**
 * 칸 좌우 여백. 가운데 칸은 양쪽 12px이라 어느 두 칸 사이든 값 간격이 24px로 같고,
 * 양 끝만 표 가장자리 여백(16px)에 맞춘다. 칸마다 너비가 달라도 간격은 흔들리지 않는다.
 */
function cellPadding(index: number, count: number) {
  return cn('px-3', index === 0 && 'pl-4', index === count - 1 && 'pr-4')
}

const PERIODS = [
  { value: '7', label: '최근 7일' },
  { value: '30', label: '최근 30일' },
  { value: '90', label: '최근 90일' },
  { value: 'all', label: '전체 기간' },
]
const PAGE_SIZES = [5, 10, 20, 30]
/**
 * 처음 한 쪽에 보여 주는 건수. 쪽 넘김이 있으니 한 쪽은 화면 안에서 끝나야 한다.
 * 20건이면 창을 세로로 굴려야 쪽 번호에 닿아, 다음 쪽으로 가는 길이 화면 밖에 숨는다.
 */
const DEFAULT_PAGE_SIZE = 10
/**
 * 고르기 칸. 브라우저가 그리는 화살표는 자리를 따로 잡아 주지 않아 긴 글(`기간: 최근 30일`)을
 * 덮거나 상자 밖으로 밀어낸다. 화살표를 직접 그리고 그만큼 오른쪽 여백을 비워 둔다.
 */
const SELECT =
  'h-8 w-full cursor-pointer appearance-none rounded-sm border border-[#d5dbe3] bg-white pr-8 pl-3 text-[13px] text-result-ink outline-none focus-visible:border-ink focus-visible:ring-3 focus-visible:ring-ring/50'

function ListSelect({
  value,
  label,
  onChange,
  options,
  className,
}: {
  value: string | number
  label: string
  onChange: (value: string) => void
  options: { value: string | number; label: string }[]
  className?: string
}) {
  return (
    <span className={cn('relative inline-flex items-center', className)}>
      <select
        value={value}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        className={SELECT}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2.5 size-3.5 text-result-label"
      />
    </span>
  )
}

/** 기간 안의 보고서인지. 아직 할 일이 남은 보고서(요청 전, 결정 대기)는 오래돼도 감추지 않는다 */
function inPeriod(item: ReportListItem, period: string) {
  if (period === 'all' || item.status === 'DRAFT' || isWaiting(item.status)) return true
  return changedWithin(item, Number(period))
}

/**
 * 보고서 목록 (리포트 수정안 R4 · 1203 와이어프레임).
 *
 * 탭은 상태 묶음이고 기간·검색·페이지는 화면에서 처리한다(목록이 많지 않아 서버 검색은 아직 두지
 * 않는다). 행을 누르면 그 보고서 상세로 간다.
 *
 * DBA 목록은 요청받은 보고서와 내가 만든 보고서가 한 목록에 있고, `요청자` 칸으로 구분한다.
 * 내가 만든 보고서는 이름을 진하게 쓰고 `나`를 붙인다.
 */
export function ReportList({ items: all, view, me }: ReportListProps) {
  const tabs = STATUS_TABS[view]
  const columns = COLUMNS[view]
  const [tabKey, setTabKey] = useState(tabs[0].key)
  const [period, setPeriod] = useState('30')
  const [keyword, setKeyword] = useState('')
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [page, setPage] = useState(1)

  const tab = tabs.find((item) => item.key === tabKey) ?? tabs[0]
  const query = keyword.trim().toLowerCase()
  // 탭 숫자도 기간·검색을 따른다 (눌렀을 때 보이는 건수와 같게)
  const matched = all.filter(
    (item) =>
      inPeriod(item, period) &&
      (!query ||
        item.title.toLowerCase().includes(query) ||
        // 화면에 보이는 번호(RPT-…)로 찾는다. reportId는 UUID라 검색에 쓰지 않는다
        item.displayNo.toLowerCase().includes(query) ||
        // 사람 칸에 보이는 이름으로 찾는다: 받은 요청은 요청자, 내 보고서는 결정한 DBA.
        // 직무(BE, DBA)는 검색하지 않는다
        personName(view === 'dba' ? item.requester : item.decidedBy)
          .toLowerCase()
          .includes(query)),
  )
  const inTab = (statuses: (typeof tabs)[number]['statuses']) =>
    matched.filter((item) => !statuses || statuses.includes(item.status))
  // 시각 기준도 화면을 따른다: DBA는 요청 시각, 개발자는 최근 변경
  const order = view === 'dba' ? 'inbox' : 'mine'
  const items = listOrder(inTab(tab.statuses), order)

  const pageCount = Math.max(1, Math.ceil(items.length / pageSize))
  const current = Math.min(page, pageCount)
  const start = (current - 1) * pageSize
  const shown = items.slice(start, start + pageSize)

  return (
    <section aria-label="보고서 목록">
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-[#eef2f6]',
          LIST_GUTTER,
        )}
      >
        <div role="tablist" aria-label="상태" className="flex gap-5">
          {tabs.map((item) => {
            const selected = item.key === tab.key
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setTabKey(item.key)
                  setPage(1)
                }}
                className={cn(
                  '-mb-px flex items-center gap-1.5 border-b-2 px-0.5 py-3 text-[13px]',
                  selected
                    ? 'border-[#191f28] font-medium text-result-ink'
                    : 'border-transparent text-result-body hover:text-result-ink',
                )}
              >
                {item.label}
                <span
                  className={cn(
                    'min-w-[17px] rounded-full px-[5px] text-center text-[11px] leading-[15px] font-medium',
                    selected ? 'bg-[#191f28] text-white' : 'bg-[#eef2f6] text-result-body',
                  )}
                >
                  {inTab(item.statuses).length}
                </span>
              </button>
            )
          })}
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 py-1.5">
          <ListSelect
            value={period}
            label="기간"
            onChange={(next) => {
              setPeriod(next)
              setPage(1)
            }}
            options={PERIODS.map((item) => ({
              value: item.value,
              label: `기간: ${item.label}`,
            }))}
            className="w-[148px] shrink-0"
          />
          {/* 창이 좁아지면 검색칸부터 줄어든다. 고정 폭이면 이 줄이 가로로 넘친다 */}
          <label className="flex h-8 w-[340px] min-w-[180px] shrink items-center gap-2 rounded-sm border border-[#d5dbe3] bg-white px-3 shadow-input focus-within:border-ink focus-within:ring-3 focus-within:ring-ring/50">
            <Search aria-hidden className="size-3.5 shrink-0 text-result-label" />
            <input
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value)
                setPage(1)
              }}
              placeholder={
                view === 'dba'
                  ? '보고서 제목, 보고서 번호, 요청자 이름으로 검색'
                  : '보고서 제목, 보고서 번호, DBA 이름으로 검색'
              }
              aria-label="보고서 검색"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-result-ink outline-none placeholder:text-result-label"
            />
          </label>
        </div>
      </div>

      <table className="w-full table-fixed text-[13px]">
        <thead>
          <tr className="border-b border-[#eef2f6] bg-[#fbfcfd] text-[12px] text-result-label">
            {columns.map((column, index) => (
              <th
                key={column.label}
                scope="col"
                className={cn(
                  'py-2 text-left font-medium whitespace-nowrap',
                  cellPadding(index, columns.length),
                  column.className,
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((item) => (
            <ReportRow
              key={item.reportId}
              item={item}
              view={view}
              columns={columns}
              mine={isMine(item.requester, me)}
            />
          ))}
          {shown.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-12 text-center text-result-label">
                {all.length === 0
                  ? 'SQL 분석 결과에서 보고서로 내보내면 여기에 모입니다.'
                  : '조건에 맞는 보고서가 없습니다.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/*
        목록 아래: 왼쪽에 지금 보이는 범위, 가운데에 쪽 넘김, 오른쪽 끝에 한 쪽에 볼 건수.
        가운데 칸만 내용 너비로 두고 좌우를 같은 비율로 밀어 쪽 번호가 표 한가운데에 온다.
        한 쪽뿐이어도 쪽 넘김 줄을 비우지 않는다 (이전·다음이 비활성으로 보인다).
      */}
      {items.length > 0 && (
        <div
          className={cn(
            'grid grid-cols-[1fr_auto_1fr] items-center gap-4 py-3 text-[13px] text-result-body',
            LIST_GUTTER,
          )}
        >
          <span>
            {tab.label} {items.length}건 중 {start + 1}–{start + shown.length}
          </span>
          <Pages current={current} count={pageCount} onChange={setPage} />
          <ListSelect
            value={pageSize}
            label="한 쪽에 볼 건수"
            onChange={(next) => {
              setPageSize(Number(next))
              setPage(1)
            }}
            options={PAGE_SIZES.map((size) => ({ value: size, label: `${size}개씩` }))}
            className="w-[92px] justify-self-end"
          />
        </div>
      )}
    </section>
  )
}

/** 내가 내보낸 보고서인지 (사번으로 본다. 이름은 같을 수 있다) */
function isMine(requester: ReportPerson | null, me: CurrentUser | null) {
  return me !== null && requester?.employeeNo === me.employeeNo
}

/**
 * 요청자 칸. 내가 만든 보고서는 이름을 진하게 쓰고 `나`를 붙여, 요청받은 보고서와 한눈에 갈린다.
 * 남이 올린 것은 이름 옆에 직무를 적는다 (`김개발 (BE)`).
 */
function Requester({ person, mine }: { person: ReportPerson | null; mine: boolean }) {
  const name = personName(person)
  if (mine) {
    return (
      // `나` 표가 먼저 자리를 잡고 이름만 줄어든다 (min-w-0이 없으면 이름이 표를 밀어낸다)
      <span className="flex items-center gap-1.5" title={name}>
        <span className="min-w-0 truncate font-medium text-result-ink">{name}</span>
        <span className="shrink-0 rounded-xs bg-brand-subtle px-1 text-[11px] font-medium text-brand">
          나
        </span>
      </span>
    )
  }
  const label = personLabel(person)
  return (
    <span className="block truncate" title={label}>
      {label}
    </span>
  )
}

/**
 * 한 줄. 어느 칸이든 값이 길면 줄바꿈 대신 말줄임표로 끊고 전체는 툴팁(`title`)에 남긴다.
 * 줄바꿈을 허용하면 줄 높이가 제각각이 되고, 끊지 않으면 옆 칸 값과 겹쳐 읽힌다
 * (참고 사례 ID는 길이가 정해져 있지 않아 배포 환경에서 시각 칸을 덮었다).
 */
function ReportRow({
  item,
  view,
  columns,
  mine,
}: {
  item: ReportListItem
  view: ListView
  columns: Column[]
  mine: boolean
}) {
  /*
    상세의 아래 바는 주소의 범위(`?scope=`)로 요청자 쪽인지 결정자 쪽인지를 정한다.
    내가 만든 보고서 → 요청자, 남이 올린 보고서 → 결정자.
  */
  const to = toReportDetail(item.reportId, mine ? 'mine' : 'inbox')
  const mono = 'font-mono text-[12px] text-result-body'
  const cell = (index: number) => cn('py-2.5', cellPadding(index, columns.length))
  const person = view === 'dba' ? null : personName(item.decidedBy)
  const caseId = item.caseId ?? '–'
  const at = formatShortDateTime(listTime(item, view === 'dba' ? 'inbox' : 'mine'))
  return (
    <tr className="relative border-b border-[#eef2f6] hover:bg-[#f9fafb]">
      <td className={cell(0)}>
        <ReportStatus status={item.status} />
      </td>
      <td className={cn(cell(1), 'truncate', mono)} title={reportNumber(item.displayNo)}>
        {reportNumber(item.displayNo)}
      </td>
      <td className={cn(cell(2), 'truncate font-medium text-result-ink')} title={item.title}>
        {/* 행 어디를 눌러도 열리도록 링크 영역을 행 전체로 넓힌다 */}
        <Link to={to} className="after:absolute after:inset-0">
          {item.title}
        </Link>
      </td>
      <td className={cn(cell(3), 'truncate text-result-body')} title={person ?? undefined}>
        {view === 'dba' ? <Requester person={item.requester} mine={mine} /> : person}
      </td>
      <td className={cn(cell(4), 'truncate', mono)} title={caseId}>
        {caseId}
      </td>
      {/* 시각 기준도 화면을 따른다: 받은 요청은 요청 시각, 내 보고서는 최근 변경 */}
      <td className={cn(cell(5), 'truncate', mono)}>{at}</td>
    </tr>
  )
}

/** 가운데 창에 늘 보여 줄 쪽 수 */
const PAGE_WINDOW = 5

/**
 * 첫 쪽, 끝 쪽, 그리고 지금 쪽 둘레의 창: `1 … 4 5 6 7 8 … 12`.
 *
 * 창은 늘 `PAGE_WINDOW`개를 채운다. 지금 쪽이 처음이나 끝에 붙어 있어도 창이 줄지 않게 안쪽으로
 * 밀어 둔다(2쪽이면 `1 2 3 4 5 … 12`). 창이 줄어들면 쪽을 옮길 때마다 번호 줄의 길이가 들썩인다.
 */
function pageNumbers(current: number, count: number) {
  const start = Math.max(1, Math.min(current - 2, count - PAGE_WINDOW + 1))
  const end = Math.min(count, start + PAGE_WINDOW - 1)
  const numbers = new Set([1, count])
  for (let page = start; page <= end; page += 1) numbers.add(page)
  return [...numbers].toSorted((a, b) => a - b)
}

function Pages({
  current,
  count,
  onChange,
}: {
  current: number
  count: number
  onChange: (page: number) => void
}) {
  const numbers = pageNumbers(current, count)
  const step = 'text-result-body hover:text-result-ink disabled:text-result-muted'
  return (
    <nav aria-label="쪽" className="flex items-center gap-2">
      <button
        type="button"
        className={step}
        disabled={current === 1}
        onClick={() => onChange(current - 1)}
      >
        ‹ 이전
      </button>
      {numbers.map((page, index) => (
        <span key={page} className="flex items-center gap-2">
          {index > 0 && page - numbers[index - 1] > 1 && <span aria-hidden>…</span>}
          <button
            type="button"
            aria-current={page === current ? 'page' : undefined}
            onClick={() => onChange(page)}
            className={cn(
              'min-w-6 rounded-sm font-mono text-[12px] leading-6',
              page === current
                ? 'bg-[#191f28] font-medium text-white'
                : 'text-result-body hover:bg-[#f2f4f6]',
            )}
          >
            {page}
          </button>
        </span>
      ))}
      <button
        type="button"
        className={step}
        disabled={current === count}
        onClick={() => onChange(current + 1)}
      >
        다음 ›
      </button>
    </nav>
  )
}
