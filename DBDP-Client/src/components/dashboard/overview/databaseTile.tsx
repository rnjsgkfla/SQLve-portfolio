import './databaseTile.css'

import { Lock } from 'lucide-react'
import { useState } from 'react'

import type { DashboardLockWait, DatabaseSummary, ErdMap } from '@/api/types'
import { InfoTooltip } from '@/components/common/infoTooltip'
import { INFO_TOOLTIP_CONTENT, INFO_TOOLTIP_ICON } from '@/components/common/infoTooltipStyles'
import { TruncatedName } from '@/components/common/truncatedName'
import { formatBytes, formatRows } from '@/components/dashboard/erdMap/erdFormat'
import { SLOW_FILL } from '@/components/dashboard/slowPalette'
import { formatEngine } from '@/constants/databaseEngines'
import type { SchemaSnapshot } from '@/hooks/useSchema'
import { cn } from '@/lib/utils'

import { Tile, TileMessage } from './tile'
import { TONE } from './tones'
import { type Cell, cellFontSizes, toCells, topBottleneckCells } from './tableCells'
import { layoutTreemap } from './treemap'

/** 지도 자리의 가로 ÷ 세로 (1440×900 기준). 칸 모양에만 영향을 준다 */
const MAP_ASPECT = 1.75

/**
 * 칸 색: **전체 슬로우 시간 중 이 테이블 몫**이 얼마인지의 농도.
 *
 * 색을 상태 이름(정상, 주의, 위험)에 쓰지 않고 농도 단계로만 쓴다: 흰 칸, 회색 칸, 연한 빨강,
 * 빨강 바탕에 흰 글자. 10% 미만은 느린 쿼리가 스치기만 한 테이블이라 빨강을 쓰지 않고 회색으로
 * 가라앉힌다. 지도에서 알고 싶은 건 "어디가 제일 느린가" 하나뿐이라, 빨간 칸부터 보면 바로 답이 된다.
 *
 * 락은 색을 바꾸지 않고 자물쇠 칩과 진한 테두리로만 알린다. 느린 것과 잠긴 것은 다른
 * 일이라, 같은 색 자리를 두고 다투면 둘 중 하나가 가려진다.
 *
 * 칠은 ERD 맵과 함께 쓰는 `slowPalette.ts`에서 가져온다. 테두리와 글자색은 칸이 맞붙은
 * 이 지도에서만 쓰는 값이라 여기 둔다.
 */
const SLOW_LEVELS = [
  {
    id: 'none',
    legend: '0%',
    label: '정상',
    fill: SLOW_FILL.none,
    border: 'var(--color-result-line)',
    text: 'text-result-ink',
  },
  {
    id: 'low',
    legend: '10% 미만',
    label: '슬로우 있음',
    fill: SLOW_FILL.low,
    border: 'var(--color-result-line)',
    text: 'text-result-ink',
  },
  {
    id: 'mid',
    legend: '10~50%',
    label: '슬로우 많음',
    fill: SLOW_FILL.mid,
    border: 'var(--color-result-line)',
    text: 'text-result-ink',
  },
  {
    id: 'high',
    legend: '50% 이상',
    label: '슬로우 집중',
    fill: SLOW_FILL.high,
    border: 'var(--color-result-bad)',
    text: 'text-white',
  },
] as const

type SlowLevel = (typeof SLOW_LEVELS)[number]['id'] | 'unknown'

/**
 * 집계를 받지 못한 칸. 흰 칸이면 0%로, 회색 칸이면 10% 미만으로 읽히므로
 * 흰 바탕에 점선 테두리와 흐린 글자로 구분한다
 */
const UNKNOWN_LEVEL = {
  label: '집계 없음',
  fill: '#ffffff',
  border: 'var(--color-result-line)',
  borderStyle: 'dashed',
  text: 'text-result-label',
} as const

function levelFill(level: SlowLevel) {
  return SLOW_LEVELS.find((item) => item.id === level) ?? UNKNOWN_LEVEL
}

function levelOf(cell: Cell): SlowLevel {
  if (cell.grouped > 0 || cell.slowQueries === null) return 'unknown'
  const share = cell.slowShare ?? 0
  if (share >= 0.5) return 'high'
  if (share >= 0.1) return 'mid'
  return share > 0 || cell.slowQueries > 0 ? 'low' : 'none'
}

/** 칸과 요약 박스에 쓰는 슬로우 시간 비중 글자 */
function formatSlowShare(cell: Cell) {
  if (cell.slowShare === null) return '집계 없음'
  if (cell.slowShare >= 0.005) return `${Math.round(cell.slowShare * 100)}%`
  // 색(levelOf)은 slowQueries만 있어도 "슬로우 있음"이 된다. 글자가 0%라고 하면 색과 어긋난다
  return cell.slowShare > 0 || (cell.slowQueries ?? 0) > 0 ? '1% 미만' : '0%'
}

/** 값이 없으면 단위 없이 "-"만 보인다 ("-개"가 되지 않게) */
function withUnit(value: number | null | undefined, unit: string) {
  return value == null ? '-' : `${value}${unit}`
}

/**
 * 연결 상태 박스. 디자인 규칙의 상태 배지처럼 정상은 초록 바탕에 초록 글자, 끊김은 빨강 바탕에 빨강 글자다.
 * 앞의 점은 대시보드 LIVE 배지의 점과 같은 뜻(지금 상태)으로 읽힌다.
 */
const STATUS = {
  CONNECTED: {
    label: '연결됨',
    className: 'bg-state-good-bg text-state-good-text',
    dot: 'bg-state-good',
  },
  DISCONNECTED: {
    label: '연결 끊김',
    className: 'bg-result-bad-bg text-result-bad-text',
    dot: 'bg-result-bad',
  },
  UNKNOWN: {
    label: '연결 확인 전',
    className: 'bg-result-chip text-result-label',
    dot: 'bg-result-muted',
  },
} as const

interface DatabaseTileProps {
  database: DatabaseSummary | undefined
  /** 수집 전이면 null, 불러오는 중이면 undefined */
  schema: SchemaSnapshot | null | undefined
  /** 스키마 불러오기 오류 문구. 오류가 없으면 null */
  errorMessage: string | null
  erdMap: ErdMap | null | undefined
  /** 지금 락. 아직 모르면 null */
  locks: DashboardLockWait[] | null
  onOpenTable: (table: string) => void
  className?: string
}

/**
 * DB 지도: 지금 보고 있는 DB가 무엇이고 어떻게 생겼는지 보여 준다.
 *
 * 위쪽은 이름·상태·규모를 한 줄로 요약하고, 아래쪽은 전체 너비를 테이블 트리맵에 쓴다. 칸
 * 면적은 디스크 크기(스키마 API), 색은 전체 슬로우 시간 중 그 테이블 몫의 농도다. 칸을 누르면
 * ERD 맵에서 그 테이블이 열린다.
 */
export function DatabaseTile({
  database,
  schema,
  errorMessage,
  erdMap,
  locks,
  onOpenTable,
  className,
}: DatabaseTileProps) {
  const tables = schema?.tables ?? []
  const totalBytes = tables.reduce((sum, table) => sum + (table.totalBytes ?? 0), 0)
  const knownRows = tables.flatMap((table) => table.rowEstimate ?? [])
  const totalRows = knownRows.length > 0 ? knownRows.reduce((sum, rows) => sum + rows, 0) : null
  const indexCount = tables.reduce((sum, table) => sum + (table.indexCount ?? 0), 0)
  const status = database ? STATUS[database.status] : undefined
  const lockedTables = new Set(
    locks?.map((lock) => lock.table).filter((table) => table && table !== '-'),
  )
  const cells = topBottleneckCells(toCells(schema, erdMap, totalBytes, lockedTables), lockedTables)
  const rects = layoutTreemap(cells, (cell) => cell.area, MAP_ASPECT)
  // 락 테이블은 `topBottleneckCells`가 빠짐없이 지도에 넣는다. 그래도 지도에 없는 락 테이블은 수집한
  // 스키마에 아예 없는 테이블이다(수집 뒤에 만든 테이블 등)
  const known = new Set(schema?.tables?.flatMap((table) => table.name ?? []))
  const lockedOutside = [...lockedTables].filter((table) => !known.has(table))

  const facts = [
    { label: '크기', value: tables.length > 0 ? formatBytes(totalBytes) : (database?.size ?? '-') },
    { label: '테이블', value: withUnit(schema?.tableCount ?? database?.tableCount, '개') },
    { label: '행', value: totalRows === null ? '-' : formatRows(totalRows).replace(/ ?행$/, '') },
    { label: '인덱스', value: tables.length > 0 ? `${indexCount}개` : '-' },
    { label: '개선 필요 쿼리', value: withUnit(database?.slowQueryCount, '개') },
  ]
  const slowThreshold = erdMap ? formatSlowThreshold(erdMap.slowThresholdMs) : null

  // 지도 칸에 마우스를 올리면 요약 박스가 그 테이블 정보로 바뀐다. 떠나면 DB 전체로 돌아온다
  const [peeked, setPeeked] = useState<string | null>(null)
  const peekedCell = cells.find((cell) => cell.name === peeked && cell.grouped === 0) ?? null
  const peekedLocks = peekedCell
    ? (locks?.filter((lock) => lock.table === peekedCell.name).length ?? 0)
    : 0
  const peekedLevel = peekedCell ? levelOf(peekedCell) : null
  const peekedIndexes = peekedCell
    ? tables.find((table) => table.name === peekedCell.name)?.indexCount
    : undefined
  const shownFacts = peekedCell
    ? [
        { label: '크기', value: formatBytes(peekedCell.bytes) },
        {
          label: '행',
          value: peekedCell.rows === null ? '-' : formatRows(peekedCell.rows).replace(/ ?행$/, ''),
        },
        { label: '인덱스', value: withUnit(peekedIndexes, '개') },
        { label: '슬로우 시간 비중', value: formatSlowShare(peekedCell) },
        { label: '슬로우 쿼리', value: withUnit(peekedCell.slowQueries, '개') },
      ]
    : facts

  return (
    <Tile
      title="DB 지도"
      tag="최근 24시간"
      className={className}
      info={
        // ERD 맵의 ⓘ와 같은 진한 회색 상자, 12px 글자
        <InfoTooltip
          label="DB 지도 설명"
          size="sm"
          className={INFO_TOOLTIP_ICON}
          contentClassName={cn(INFO_TOOLTIP_CONTENT, 'max-w-sm')}
        >
          <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1">
            <div className="col-span-2 grid grid-cols-subgrid">
              <dt className="font-semibold">블록 크기</dt>
              <dd className="opacity-85">
                테이블이 차지하는 디스크 용량. 작은 테이블은 이름을 읽기 쉽게 확대해 표시합니다.
              </dd>
            </div>
            <div className="col-span-2 grid grid-cols-subgrid">
              <dt className="font-semibold">슬로우 비율</dt>
              <dd className="opacity-85">
                전체 슬로우 시간 중 해당 테이블을 읽는 데 사용된 시간의 비율
              </dd>
            </div>
            <div className="col-span-2 grid grid-cols-subgrid">
              <dt className="font-semibold">진한 테두리</dt>
              <dd className="opacity-85">다른 세션을 막고 있는 락</dd>
            </div>
            <div className="col-span-2 mt-1 grid grid-cols-subgrid border-t border-current/20 pt-1">
              <dt className="font-semibold">스키마 버전</dt>
              <dd className="font-mono opacity-85">{schema ? `v${schema.version ?? '-'}` : '-'}</dd>
            </div>
            <div className="col-span-2 grid grid-cols-subgrid">
              <dt className="font-semibold">수집 일시</dt>
              <dd className="font-mono opacity-85">
                {schema ? formatKstDateTime(schema.collectedAt ?? null) : '-'}
              </dd>
            </div>
          </dl>
          <p className="mt-2 border-t border-current/20 pt-2 opacity-70">
            최근 24시간 기준{slowThreshold ? `, 슬로우 판정 ${slowThreshold} 이상` : ''}
          </p>
        </InfoTooltip>
      }
    >
      {/* 평소에는 DB 전체를, 지도 칸에 마우스를 올리면 그 테이블을 보여 준다. 칸의 파란 호버 테두리와
          같은 파란 바탕으로 바뀌어 지금 어느 칸을 보고 있는지 이어진다. 높이는 두 경우가 같다 */}
      <div
        className={cn(
          'mt-1.5 rounded-md border px-3 py-2 transition-colors duration-150',
          peekedCell ? 'border-brand-subtle bg-brand-surface' : 'border-result-line bg-result-tint',
        )}
      >
        {peekedCell ? (
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate font-mono text-base leading-tight font-semibold text-result-ink">
              {peekedCell.name}
            </span>
            <span className="shrink-0 text-xs leading-5 text-result-label">테이블</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {peekedLocks > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-md border-2 border-result-ink bg-white px-1.5 py-px text-xs font-semibold text-result-ink">
                  <Lock className="size-3 shrink-0" aria-hidden />락 {peekedLocks}
                </span>
              )}
              {peekedLevel && (
                <span
                  className={cn(
                    'inline-flex items-center rounded-md border px-2 py-[2px] text-xs font-semibold whitespace-nowrap',
                    levelFill(peekedLevel).text,
                  )}
                  style={{
                    backgroundColor: levelFill(peekedLevel).fill,
                    borderColor:
                      peekedLevel === 'high'
                        ? levelFill(peekedLevel).border
                        : 'var(--color-result-faint)',
                  }}
                >
                  {levelFill(peekedLevel).label}
                </span>
              )}
            </span>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {/* 좁아서 말줄임이 되면 ERD 맵의 컬럼 이름처럼 마우스를 올리거나 누를 때 제자리에서 펼친다 */}
            <TruncatedName
              name={database?.name ?? '-'}
              className="block min-w-0 cursor-default text-base leading-tight font-semibold text-result-ink"
            />
            {database && (
              <TruncatedName
                name={formatEngine(database.engine, database.engineVersion)}
                className="block min-w-0 shrink-[2] cursor-default text-xs leading-5 text-result-label"
              />
            )}
            {status && (
              <p
                className={cn(
                  'ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-[3px] text-xs font-semibold tracking-[-0.01em] whitespace-nowrap',
                  status.className,
                )}
              >
                <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', status.dot)} />
                {status.label}
              </p>
            )}
          </div>
        )}
        {/* 지표 다섯 개는 세로선으로 칸을 나누고, 값은 항목 이름보다 한 단계 크게 둔다.
            칸을 똑같이 나누면 좁은 폭에서 긴 값(1,956만)과 라벨(슬로우 시간 비중)이 옆 칸으로 넘쳐서,
            칸마다 글자 폭은 지키고 남는 폭만 나눠 갖는다. 카드가 가장 좁아지는 1024~1279px에서는
            칸 여백과 값 글자를 한 단계 줄여 다섯 칸이 카드 안에 들어가게 한다 */}
        <dl className="mt-2.5 grid grid-cols-3 gap-y-2 border-t border-result-line pt-2.5 sm:grid-cols-[repeat(5,minmax(max-content,1fr))]">
          {shownFacts.map((fact) => (
            <div
              key={fact.label}
              className="min-w-0 px-3 first:pl-0 sm:border-l sm:border-result-line sm:first:border-l-0 lg:max-xl:px-2"
            >
              <dt className="text-xs leading-5 whitespace-nowrap text-result-sub">{fact.label}</dt>
              <dd className="mt-0.5 font-mono text-base leading-6 font-semibold whitespace-nowrap text-result-ink lg:max-xl:text-sm">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <MapLegend showLock={locks !== null} showSlow={Boolean(erdMap)} />

      {errorMessage ? (
        <TileMessage error>{errorMessage}</TileMessage>
      ) : schema === undefined ? (
        <TileMessage>불러오는 중…</TileMessage>
      ) : rects.length === 0 ? (
        <TileMessage>ERD 맵에서 스키마를 수집하면 테이블 지도가 보입니다.</TileMessage>
      ) : (
        <div className="db-map-frame relative mt-1.5 mb-1 min-h-0 flex-1">
          {rects.map(({ item, x, y, width, height }) => (
            <div
              key={item.name}
              className="db-map-cell absolute"
              data-top={y === 0 || undefined}
              data-left={x === 0 || undefined}
              data-right={x + width >= 1 - 1e-9 || undefined}
              data-bottom={y + height >= 1 - 1e-9 || undefined}
              style={{
                left: `${x * 100}%`,
                top: `${y * 100}%`,
                width: `${width * 100}%`,
                height: `${height * 100}%`,
              }}
            >
              <TableCell
                cell={item}
                fontSizes={cellFontSizes(width, height)}
                locks={locks?.filter((lock) => lock.table === item.name) ?? []}
                onOpen={() => onOpenTable(item.name)}
                onPeek={(active) =>
                  setPeeked((current) =>
                    active ? item.name : current === item.name ? null : current,
                  )
                }
              />
            </div>
          ))}
        </div>
      )}

      {lockedOutside.length > 0 && (
        <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-result-label">
          <Lock className="size-3 shrink-0" style={{ color: TONE.critical }} aria-hidden />
          수집한 스키마에 없는 락 테이블:
          <span className="truncate font-mono text-result-ink">{lockedOutside.join(', ')}</span>
        </p>
      )}
    </Tile>
  )
}

function formatSlowThreshold(milliseconds: number) {
  return milliseconds >= 1000 && milliseconds % 1000 === 0
    ? `${milliseconds / 1000}초`
    : `${milliseconds}ms`
}

function formatKstDateTime(value: string | null) {
  if (!value) return '기록 없음'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '기록 없음'
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function TableCell({
  cell,
  fontSizes,
  locks,
  onOpen,
  onPeek,
}: {
  cell: Cell
  /** 칸 크기에 비례한 이름·메타 글자 크기(px) */
  fontSizes: { name: number; meta: number }
  locks: DashboardLockWait[]
  onOpen: () => void
  /** 마우스를 올리거나 키보드로 들어오면 true, 떠나면 false. 요약 박스가 이 테이블 정보로 바뀐다 */
  onPeek: (active: boolean) => void
}) {
  const slow = cell.slowShare ?? 0
  const locked = locks.length > 0
  const level = levelFill(levelOf(cell))
  const hasSlow = levelOf(cell) !== 'none' && levelOf(cell) !== 'unknown'
  const slowText = formatSlowShare(cell)
  const description = [
    cell.grouped > 0 ? `기타 테이블 ${cell.grouped}개` : cell.name,
    formatBytes(cell.bytes),
    level.label,
    cell.grouped === 0 && formatRows(cell.rows),
    hasSlow && slow >= 0.005 && `슬로우 시간의 ${Math.round(slow * 100)}%`,
    locked && `지금 락 (락 세션 ${locks.length}개)`,
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <button
      type="button"
      title={description}
      aria-label={description}
      disabled={cell.grouped > 0}
      onClick={onOpen}
      onPointerEnter={() => onPeek(true)}
      onPointerLeave={() => onPeek(false)}
      onFocus={() => onPeek(true)}
      onBlur={() => onPeek(false)}
      className={cn(
        // 락 칩, 이름, 크기 줄을 위에서 아래로 쌓는다. 겹쳐 띄우면 작은 칸에서 글자끼리 포개진다
        'db-map-glass relative flex size-full flex-col items-center justify-center gap-0.5 overflow-hidden px-1.5 py-1 text-center focus-visible:outline-2 focus-visible:outline-brand',
        level.text,
      )}
      style={{
        backgroundColor: level.fill,
        borderColor: level.border,
        borderStyle: 'borderStyle' in level ? level.borderStyle : undefined,
      }}
    >
      {/*
        칸에 넣을 글자는 칸의 실제 픽셀 크기로 덜어낸다 (databaseTile.css의 컨테이너 쿼리).
        큰 칸은 락 칩, 이름, 「크기 / 슬로우 n%」를, 작은 칸은 이름(락은 자물쇠 아이콘)과 크기를,
        더 작은 칸은 이름만, 아주 작은 칸은 색만 둔다. 슬로우 비율은 칸 색이 이미 보여 준다.
        어느 단계든 칸 전체 설명은 툴팁(title)과 aria-label에 그대로 있다.
      */}
      {locked && (
        <span className="db-map-chip flex shrink-0 items-center gap-0.5 self-start rounded-xs bg-white px-1 py-px text-[13px] leading-4 font-semibold text-ink">
          <Lock className="size-2.5 shrink-0" aria-hidden />락 {locks.length}
        </span>
      )}
      {/* 큰 칸은 이름이 남은 자리 가운데에 오고, 크기 줄은 오른쪽 아래로 밀린다 */}
      <span className="db-map-name flex max-w-full min-w-0 flex-1 items-center justify-center gap-0.5">
        {locked && <Lock className="db-map-lock size-2.5 shrink-0" aria-hidden />}
        <span
          className="truncate font-mono leading-tight font-semibold"
          style={{ fontSize: `${fontSizes.name}px` }}
        >
          {cell.name}
        </span>
      </span>
      <span
        className="db-map-meta max-w-full shrink-0 self-end truncate text-right leading-tight"
        style={{ fontSize: `${fontSizes.meta}px` }}
      >
        <span className="opacity-85">{formatBytes(cell.bytes)}</span>
        <span> / 슬로우 {slowText}</span>
      </span>
      <span
        className="db-map-size max-w-full shrink-0 truncate leading-tight opacity-85"
        style={{ fontSize: `${fontSizes.meta}px` }}
      >
        {formatBytes(cell.bytes)}
      </span>
      {/* 락은 색이 아니라 진한 테두리로 알린다. 색은 이미 슬로우 농도가 쓰고 있다 */}
      {locked && (
        <span
          aria-hidden
          className="pointer-events-none absolute -inset-px rounded-[inherit] border-2 border-result-ink"
        />
      )}
    </button>
  )
}

/** 색이 무슨 뜻인지 한 줄로. 지도 위에 두어 칸을 보기 전에 읽게 한다 */
function MapLegend({ showLock, showSlow }: { showLock: boolean; showSlow: boolean }) {
  return (
    <ul className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-result-sub">
      {showSlow && (
        <>
          <li className="font-medium text-result-ink">슬로우 비율</li>
          {/* 눈에 띄어야 하는 단계(50% 이상)부터 적는다 */}
          {SLOW_LEVELS.toReversed().map((level) => (
            <li key={level.id} className="flex items-center gap-1.5">
              {/* 연한 칸(흰, 회색, 분홍)은 지도에서처럼 옅은 테두리면 작은 네모끼리 구분이 안 되어
                  범례에서만 한 단계 진한 테두리를 쓴다 */}
              <span
                aria-hidden
                className="size-3.5 rounded-xs border"
                style={{
                  backgroundColor: level.fill,
                  borderColor: level.id === 'high' ? level.border : 'var(--color-result-faint)',
                }}
              />
              {level.legend}
            </li>
          ))}
        </>
      )}
      {showLock && (
        // 지도의 락 표시(진한 테두리와 자물쇠)를 그대로 줄여 보인다. 슬로우 단계와 다른 뜻이라 세로선으로 떼어 둔다
        <li
          className={cn(
            'flex items-center gap-1.5',
            showSlow && 'border-l border-result-faint pl-3',
          )}
        >
          <span
            aria-hidden
            className="flex size-3.5 items-center justify-center rounded-xs border-2 border-result-ink bg-white"
          >
            <Lock className="size-2 shrink-0 text-result-ink" strokeWidth={3} />
          </span>
          락 보유
        </li>
      )}
    </ul>
  )
}
