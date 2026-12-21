import { useState, type ReactNode } from 'react'

import type { ErdTable } from '@/api/types'
import { SEGMENTED, SEGMENT_TRIGGER } from '@/components/analysis/result/resultStyles'
import { InfoTooltip } from '@/components/common/infoTooltip'
import { INFO_TOOLTIP_CONTENT, INFO_TOOLTIP_ICON } from '@/components/common/infoTooltipStyles'
import { TruncatedName } from '@/components/common/truncatedName'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { TableDetail } from '@/hooks/useTableDetail'
import type { TableInsights } from '@/hooks/useTableInsights'
import { cn } from '@/lib/utils'

import { typeKeyword } from './erdColumns'
import { formatAgo, formatBytes, formatRows, formatSeconds, formatShare } from './erdFormat'

/*
  모양은 SQL 분석 결과의 실행계획 카드 안 "선택한 노드"(`NodeDetailPanel`)와 맞춘다 (2026-12-08).
  흰 바탕에 둥근 테두리 상자 하나, 작은 회색 라벨 아래 고정폭 이름, 소제목과 위 구분선이 있는 줄.
*/
/** 상자 안 소제목 (`운영 지표`). 실행계획 선택한 노드의 `측정값`과 같다 */
const SECTION_TITLE = 'text-xs leading-4 font-bold text-result-sub'
/** 상자 제목 (`테이블 구조`). 탭을 옆에 둔 SQL 분석 화면의 `SQL 비교` 제목과 같다 */
const BOX_TITLE = 'text-[15px] font-semibold text-result-ink'
/** 이름 오른쪽 상태 태그 */
const TAG = 'rounded-xs px-1.5 py-[3px] text-xs leading-4 font-semibold whitespace-nowrap'
/**
 * 표 한 줄. 위 구분선으로 줄을 나눈다. 목록이 세로 flex라 줄이 많으면 눌리는데, FK 줄처럼 줄 자체에
 * truncate(overflow hidden)가 붙으면 최소 높이가 0이 되어 글자가 잘린다. 그래서 줄은 줄어들지 않게 한다
 */
const ROW = 'flex shrink-0 items-center gap-2 border-t border-[#eef0f3] py-2 text-[13px] leading-5'

function Row({
  label,
  value,
  hint,
  muted = false,
}: {
  label: string
  value: ReactNode
  hint?: string
  /** 값이 없을 때(불러오는 중, 수집된 데이터 없음) 흐리게 */
  muted?: boolean
}) {
  return (
    <div className={cn(ROW, 'justify-between')}>
      <dt className="flex items-center gap-1 text-result-label">
        {label}
        {hint && (
          <InfoTooltip
            label={`${label} 설명`}
            size="sm"
            className={INFO_TOOLTIP_ICON}
            // 설명 안의 줄바꿈(\n)을 그대로 보인다. 출처 문구와 지표 설명을 다른 줄에 둔다
            contentClassName={cn(INFO_TOOLTIP_CONTENT, 'whitespace-pre-line')}
          >
            {hint}
          </InfoTooltip>
        )}
      </dt>
      <dd
        className={cn(
          'flex items-center gap-2 text-right',
          muted ? 'text-result-muted' : 'font-medium text-result-ink',
        )}
      >
        {value}
      </dd>
    </div>
  )
}

/**
 * 운영 지표 배지 (`badges[]`). 락 대기는 위험(빨강), 풀스캔과 정리 필요는 주의(주황)다.
 * 모르는 코드는 그리지 않는다
 */
const INSIGHT_BADGES: Record<string, { text: string; className: string }> = {
  LOCK_WAITING: { text: '락 대기 중', className: 'bg-result-bad-bg text-result-bad-text' },
  SEQ_SCAN_HEAVY: { text: '풀스캔 많음', className: 'bg-result-warn-bg text-result-warn-text' },
  // dead tuple이 20% 이상, 1,000개 이상. DBA가 할 일을 바로 알 수 있게 "정리 필요" 대신 VACUUM으로 적는다
  NEEDS_VACUUM: { text: 'VACUUM 필요', className: 'bg-result-warn-bg text-result-warn-text' },
}

/** 지표 설명 툴팁 앞에 붙는 공통 문구. 맵(스테이징 실행계획)과 출처가 달라 늘 밝힌다 */
const INSIGHT_SOURCE = '최근 24시간, 운영 DB 기준.'

/** 패널 상자. 실행계획 카드의 선택한 노드 상자와 같은 모양 */
const PANEL = 'rounded-md border border-result-line bg-white'

interface SelectedTablePanelProps {
  /** 고른 테이블. 고르기 전이면 null */
  table: ErdTable | null
  /**
   * 운영 지표 (`GET /api/databases/{id}/erd-map/tables/{table}/insights`, DBDP-Server #231).
   * 불러오는 중이면 undefined
   */
  insights?: TableInsights
  /** 운영 지표를 불러오지 못한 이유. 없으면 null */
  insightsError?: string | null
  /**
   * 대상 DB에서 수집한 이 테이블의 구조 (`GET /api/schema/tables/{name}`).
   * 불러오는 중이면 undefined, 스키마를 수집하지 않았거나 테이블이 없으면 null.
   */
  schema?: TableDetail | null
  /** 구조를 불러오지 못한 이유. 없으면 null */
  schemaError?: string | null
}

/**
 * 선택한 테이블 패널 (Figma ERD 맵 - 최종 (틸)): 카드를 위에서부터 쌓는다.
 * 1) 테이블 이름과 배지, 행 수와 크기, 마지막 ANALYZE, 운영 지표(DB 부하 비중, 풀스캔 비율, 잠금 대기)
 * 2) 테이블 구조 (컬럼, 인덱스, FK 탭)
 *
 * 관련 슬로우 쿼리와 병목 패턴(개선 후보 안내 포함) 카드는 2026-12-08에 뺐다. ERD 맵은 쿼리가
 * 아니라 DB 구조를 빠르게 파악하는 화면이다.
 *
 * 테이블 구조(PK, 컬럼, 인덱스, FK)는 대상 DB에서 수집한 실제 스키마다. 운영 지표는 서비스의 운영
 * 연결에서 모은 최근 24시간 표본이라, 맵(스테이징 실행계획)과 출처가 다르다(#200, #207).
 * 예전 쿼리 지표(등록 쿼리, 슬로우, 슬로우 시간 합)와 `슬로우 N%` 배지는 이 지표로 바꿨다.
 */
export function SelectedTablePanel({
  table,
  insights,
  insightsError = null,
  schema,
  schemaError,
}: SelectedTablePanelProps) {
  if (!table) {
    return (
      <aside
        className={cn(
          PANEL,
          'flex h-full items-center justify-center p-6 text-center text-[13px] text-result-muted',
        )}
      >
        맵에서 테이블을 고르면 테이블 정보가 보입니다.
      </aside>
    )
  }

  const analyzed = formatAgo(insights?.lastAnalyzedAt ?? null)

  return (
    <aside
      // 패널은 맵 높이에 맞춘다. 넘치는 내용은 페이지가 아니라 테이블 구조 목록 안에서 스크롤한다
      className="flex h-full min-h-0 flex-col gap-2"
      aria-label={`선택한 테이블 ${table.id}`}
    >
      {/* 상자 1: 테이블 요약과 쿼리 지표 */}
      <div className={cn(PANEL, 'flex shrink-0 flex-col gap-6 p-5')}>
        <div className="flex flex-col gap-1.5">
          <p className="text-xs leading-4 font-semibold text-result-muted">선택한 테이블</p>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 font-mono text-[17px] leading-6 font-bold break-all text-result-ink">
              {table.id}
            </h2>
            {insights?.badges.map((code) => {
              const badge = INSIGHT_BADGES[code]
              return badge ? (
                <span key={code} className={cn(TAG, badge.className)}>
                  {badge.text}
                </span>
              ) : null
            })}
            {table.locks?.blocking && (
              <span className={cn(TAG, 'bg-result-ink text-white')}>다른 세션 차단 중</span>
            )}
          </div>
          <p className="text-[13px] leading-5 text-result-sub">
            {formatRows(table.rows)} / {formatBytes(table.bytes)}
            {analyzed && ` / 마지막 ANALYZE ${analyzed}`}
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <h3 className={cn(SECTION_TITLE, 'pb-1')}>운영 지표</h3>
          {insightsError ? (
            <p className="border-t border-[#eef0f3] py-2 text-[13px] leading-5 text-destructive">
              {insightsError}
            </p>
          ) : (
            <InsightRows insights={insights} />
          )}
        </div>
      </div>

      {/* 상자 2: 테이블 구조. 다른 테이블을 고르면 탭과 스크롤을 처음 상태로 돌린다 */}
      <SchemaSection key={table.id} schema={schema} error={schemaError} />
    </aside>
  )
}

const NO_DATA = '수집된 데이터 없음'

/** 운영 지표 세 줄. 불러오는 중이면 값 자리에 안내를 두고, 표본이 없으면 "수집된 데이터 없음" */
function InsightRows({ insights }: { insights?: TableInsights }) {
  if (!insights) {
    return (
      <dl>
        {['DB 부하 비중', '풀스캔 비율', '잠금 대기'].map((label) => (
          <Row key={label} label={label} value="불러오는 중…" muted />
        ))}
      </dl>
    )
  }
  const { loadShare, seqScan, lockWaits } = insights
  return (
    <dl>
      <Row
        label="DB 부하 비중"
        hint={`${INSIGHT_SOURCE}\n이 테이블을 쓰는 쿼리의 실행 시간이 DB 전체 실행 시간에서 차지하는 몫`}
        value={
          loadShare
            ? `${formatShare(loadShare.ratio)} (${formatSeconds(loadShare.execMs / 1000)})`
            : NO_DATA
        }
        muted={!loadShare}
      />
      <Row
        label="풀스캔 비율"
        hint={`${INSIGHT_SOURCE}\n이 테이블을 읽은 스캔 중 인덱스 없이 전체를 읽은 비율`}
        value={
          seqScan ? (seqScan.ratio === null ? '스캔 없음' : formatShare(seqScan.ratio)) : NO_DATA
        }
        muted={!seqScan}
      />
      <Row
        label="잠금 대기"
        hint={`${INSIGHT_SOURCE}\n이 테이블의 락을 기다린 횟수와 기다린 시간 합.\n같은 세션이 이어서 기다리면 한 번으로 셈`}
        value={
          lockWaits.count > 0
            ? `${lockWaits.count}회 / ${formatSeconds(lockWaits.totalWaitMs / 1000)}`
            : '없음'
        }
      />
    </dl>
  )
}

/** FK 한 줄: `ss_item_sk → item(i_item_sk)` */
function foreignKeyText(fk: NonNullable<TableDetail['foreignKeys']>[number]) {
  const columns = fk.columns?.join(', ') ?? ''
  const refColumns = fk.refColumns?.join(', ') ?? ''
  return `${columns} → ${fk.refTable}(${refColumns})`
}

type StructureTab = 'columns' | 'indexes' | 'fks'

/** 상태 문구만 있는 테이블 구조 (불러오는 중, 실패, 수집 안 함) */
function SchemaMessage({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <section
      aria-label="테이블 구조"
      className={cn(PANEL, 'flex shrink-0 flex-col gap-1 px-5 py-4')}
    >
      <h3 className={cn(BOX_TITLE, 'pb-1')}>테이블 구조</h3>
      <p className={cn('text-[13px] leading-5', error ? 'text-destructive' : 'text-result-muted')}>
        {children}
      </p>
    </section>
  )
}

/**
 * 테이블 구조: PK, 컬럼(타입과 NULL 허용) / 인덱스(이름과 컬럼) / FK 탭.
 * 인덱스 사용 횟수는 2026-12-08에 뺐다 (구조를 파악하는 화면이라 운영 통계는 두지 않는다).
 * 대상 DB에서 수집한 스키마(`GET /api/schema/tables/{name}`)에서 온다.
 * 탭은 실행계획 카드의 탭(`SEGMENTED`, `SEGMENT_TRIGGER`)과 같은 모양이다.
 */
function SchemaSection({ schema, error }: { schema?: TableDetail | null; error?: string | null }) {
  const [tab, setTab] = useState<StructureTab>('columns')

  if (error) return <SchemaMessage error>{error}</SchemaMessage>
  if (schema === undefined) return <SchemaMessage>불러오는 중…</SchemaMessage>
  if (schema === null) {
    return <SchemaMessage>대상 DB 스키마를 수집하면 컬럼과 인덱스를 보여 줍니다.</SchemaMessage>
  }

  const columns = schema.columns ?? []
  const indexes = schema.indexes ?? []
  const foreignKeys = schema.foreignKeys ?? []
  const primaryKey = schema.primaryKey ?? []

  const rows: Record<StructureTab, { noun: string; items: ReactNode[] }> = {
    columns: {
      noun: '컬럼',
      items: columns.map((column) => (
        <li key={column.name} className={ROW}>
          <TruncatedName
            name={column.name ?? ''}
            className="flex-1 font-mono text-xs text-result-ink"
          />
          {/* ERD 상자와 같은 키워드로 적고(INT, NUM, VARCHAR), 원래 타입은 마우스를 올리면 본다 */}
          <span className="shrink-0 font-mono text-xs text-result-sub" title={column.type}>
            {typeKeyword(column.type ?? '')}
            {/* NULL을 허용하지 않는 칸만 표시한다 (대부분은 허용이라 다 적으면 읽기 어렵다) */}
            {column.nullable === false && ' NN'}
          </span>
        </li>
      )),
    },
    indexes: {
      noun: '인덱스',
      items: indexes.map((index) => (
        <li key={index.name} className={cn(ROW, 'text-xs')}>
          <TruncatedName
            name={index.name ?? ''}
            className="flex-1 font-mono font-semibold text-result-ink"
          />
          {/*
           * 괄호로 감싸 PK 컬럼 목록과 구분한다 (같은 글자가 두 번 보이면 헷갈린다).
           * 인덱스 이름(gray/900, 굵게)과 한눈에 나뉘게 보조 글자색(gray/500)으로 둔다. 색만 바꾸면
           * 차이가 작아 이름을 굵게 한다. gray/400은 작은 글자에서 대비가 4.5:1이 안 된다
           */}
          <TruncatedName
            name={`(${index.columns?.join(', ') ?? ''})`}
            className="flex-1 font-mono text-result-label"
          />
        </li>
      )),
    },
    fks: {
      noun: 'FK',
      items: foreignKeys.map((fk) => (
        <li key={fk.name} className={cn(ROW, 'font-mono text-xs text-result-ink')}>
          <TruncatedName name={foreignKeyText(fk)} className="flex-1" />
        </li>
      )),
    },
  }
  const current = rows[tab]
  const tabs: { value: StructureTab; label: string }[] = [
    { value: 'columns', label: `컬럼 ${columns.length}` },
    { value: 'indexes', label: `인덱스 ${indexes.length}` },
    { value: 'fks', label: `FK ${foreignKeys.length}` },
  ]

  return (
    // 패널에 남은 높이까지만 늘어나고, 줄이 더 많으면 목록 안에서 스크롤한다
    <section
      aria-label="테이블 구조"
      className={cn(PANEL, 'flex min-h-0 flex-col gap-2 px-5 py-4')}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h3 className={BOX_TITLE}>테이블 구조</h3>
        <Tabs value={tab} onValueChange={(value) => setTab(value as StructureTab)}>
          <TabsList aria-label="구조 보기" className={SEGMENTED}>
            {tabs.map((item) => (
              <TabsTrigger
                key={item.value}
                value={item.value}
                className={cn(SEGMENT_TRIGGER, 'px-3 py-[5px] text-[11.5px]')}
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <p className={cn(ROW, 'shrink-0 text-xs')}>
        <span className="font-bold text-result-sub">PK</span>
        {primaryKey.length > 0 ? (
          <TruncatedName
            name={primaryKey.join(', ')}
            className="flex-1 font-mono text-result-ink"
          />
        ) : (
          <span className="font-mono text-result-ink">없음</span>
        )}
      </p>

      {current.items.length === 0 ? (
        <p className="text-xs text-result-muted">{current.noun} 없음</p>
      ) : (
        <ul
          // 탭을 바꾸면 맨 위부터 보이게 새로 그린다
          key={tab}
          className="-mt-2 -mr-2 flex min-h-0 flex-col overflow-y-auto pr-2"
          aria-label={`${current.noun} 목록`}
        >
          {current.items}
        </ul>
      )}
    </section>
  )
}
