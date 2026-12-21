import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'

import { isSelectableDatabase } from '@/api/connectionAdapter'
import type { DatabaseConnectionStatus, DatabaseSummary } from '@/api/types'
import { useRetestConnection } from '@/hooks/useConnections'
import { cn } from '@/lib/utils'

interface StatProps {
  label: string
  /** 값이 없으면(수집 전) `-`로 보여 준다 */
  value: string | null
  /** 이 카드에서 가장 먼저 봐야 할 수치. 크게, 브랜드 색으로 보여 준다 */
  hero?: boolean
}

function Stat({ label, value, hero = false }: StatProps) {
  return (
    <div className="flex flex-1 flex-col justify-end gap-1">
      <span className="text-xs tracking-[-0.01em] text-[#6b7684]">{label}</span>
      <span
        className={cn(
          'tracking-[-0.01em] tabular-nums',
          hero
            ? 'text-[26px] leading-none font-bold text-brand'
            : 'text-[15px] font-medium text-[#4e5968]',
        )}
      >
        {value ?? '-'}
      </span>
    </div>
  )
}

type Role = 'staging' | 'production'

const ROLE_LABEL: Record<Role, string> = { staging: '스테이징', production: '운영' }

const STATUS_TEXT: Record<DatabaseConnectionStatus, string> = {
  CONNECTED: '연결됨',
  DISCONNECTED: '연결 끊김',
  UNKNOWN: '연결 확인 필요',
}

/** 역할 이름과 현재 연결 상태를 배지에 함께 표시한다. */
function RolePill({
  role,
  status,
  other,
}: {
  role: Role
  status: DatabaseConnectionStatus | null
  /** 다른 쪽 역할. 한쪽만 있는 서비스는 있는 연결을 분석과 모니터링에 함께 쓴다 */
  other: Role
}) {
  const label = ROLE_LABEL[role]
  if (status === null) {
    return (
      <span
        title={`${label} 연결 없이 등록한 서비스예요. ${ROLE_LABEL[other]} 연결을 함께 써요.`}
        className="inline-flex items-center gap-1.5 rounded-xs border border-dashed border-[#d5dbe3] px-2 py-[2px] text-xs font-semibold tracking-[-0.01em] whitespace-nowrap text-[#8a93a0]"
      >
        <span className="size-1.5 rounded-full border border-current" aria-hidden />
        {label} 없음
      </span>
    )
  }
  return (
    <span
      title={`${label} ${STATUS_TEXT[status]}`}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-xs px-2 py-[3px] text-xs font-semibold tracking-[-0.01em] whitespace-nowrap',
        // 연결됨은 회색 바탕에 초록 글자. 카드마다 두 개씩 붙으니 초록 면은 쓰지 않고 글자색으로만 상태를 보인다.
        // 문제(끊김)만 빨강 바탕으로 도드라진다
        status === 'CONNECTED'
          ? 'bg-[#f2f4f6] text-state-good-text'
          : status === 'DISCONNECTED'
            ? 'bg-[#fef3f2] text-state-bad'
            : 'bg-[#f2f4f6] text-[#6b7684]',
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {label} {STATUS_TEXT[status]}
    </span>
  )
}

/**
 * 스테이징과 운영 연결 상태 (#191). 서비스 하나는 보통 둘의 한 쌍이고, 예전 방식으로 한 건만
 * 등록한 서비스는 한쪽이 비어 있다. 한 쌍인지에 따라 연결 끊기 메뉴가 달라서(#177) 카드에서
 * 바로 보이게 한다. 두 연결을 합친 상태 하나만 보여 주던 알약을 대신한다.
 */
function RoleStatus({ database }: { database: DatabaseSummary }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="연결 상태">
      <RolePill role="staging" status={database.staging} other="production" />
      <RolePill role="production" status={database.production} other="staging" />
    </div>
  )
}

interface DatabaseCardProps {
  database: DatabaseSummary
  onSelect: (database: DatabaseSummary) => void
  actions?: ReactNode
}

/**
 * DB 카드: 엔진 배지, 스테이징과 운영 연결 상태, 이름과 설명, 테이블 수, 크기, 개선 필요 쿼리, 최근 측정일, 대시보드 열기.
 *
 * 카드에서 가장 중요한 수치는 `개선 필요 쿼리`라서 크게 보여 주고, 테이블 수와 크기는 작게 둔다.
 *
 * **아직 측정하지 않은 DB**(`measuredAt`이 없음)는 통계 줄을 숨기고 `아직 측정하지 않았어요` 한
 * 줄로 대신한다. `-`만 세 칸 늘어놓으면 읽을 게 없는데 자리만 차지한다. 수치를 0으로 바꾸지 않는
 * 것도 같은 이유다. 0은 "개선할 게 없다"로 읽히지만 실제로는 "아직 모른다"다.
 *
 * **접속 테스트가 실패한 연결은 카드 자체가 버튼이 아니다.** 고를 수 없는 대신 `다시 테스트`
 * 버튼을 두는데, 눌리지 않는 버튼 안에 버튼을 넣을 수 없어서다(비활성 버튼의 자식은 클릭을
 * 받지 못한다). 그래서 실패했을 때만 바깥을 `div`로 바꾼다.
 */
export function DatabaseCard({ database, onSelect, actions }: DatabaseCardProps) {
  // 접속 테스트가 실패한 연결만 막는다. 아직 테스트하지 않은 연결(UNKNOWN)은 고를 수 있게 둔다
  const failed = !isSelectableDatabase(database.status)
  const measured = database.measuredAt !== null
  const retest = useRetestConnection()

  /*
    마우스를 올리면 카드가 2px 떠오르고 그림자가 진해진다. 누르는 순간에는 살짝 눌린다.
    - 떠오르기는 바깥(메뉴를 함께 감싼 상자)에 건다. 카드만 뜨면 위에 얹은 메뉴(…)가 제자리에 남아 어긋난다
    - Tailwind v4의 hover는 마우스를 쓸 수 있는 기기에서만 켜진다. 터치 기기에서 뜬 채로 남지 않는다
    - 동작 줄이기를 켠 사용자는 뜨지 않고 그림자만 바뀐다
    - 고를 수 없는 카드(연결 끊김)에는 효과를 주지 않는다
  */
  const lift = failed
    ? undefined
    : 'group/card transition-[translate] duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0'

  const className = cn(
    'group flex h-full w-full flex-col rounded-lg bg-white p-6 text-left shadow-card outline-none focus-visible:ring-3 focus-visible:ring-brand/40',
    failed
      ? 'opacity-60'
      : 'motion-safe:transition-[box-shadow,scale,translate] duration-200 ease-out motion-safe:active:scale-[0.99] active:duration-100',
    // 메뉴가 없으면 바깥 상자가 없으니 카드가 직접 뜬다
    !failed && (actions ? 'group-hover/card:shadow-popover' : 'hover:shadow-popover'),
    !actions && !failed && 'motion-safe:hover:-translate-y-0.5',
  )

  const body = (
    <>
      <div className="flex w-full flex-col items-start gap-2">
        <span className="rounded-xs bg-[#f2f4f6] px-2 py-[3px] font-mono text-[11px] text-[#6b7684] uppercase">
          {database.engine}
          {database.engineVersion && ` ${database.engineVersion}`}
        </span>
        <RoleStatus database={database} />
      </div>

      <h2 className="mt-[18px] font-mono text-xl font-medium text-[#191f28]">{database.name}</h2>
      <p className="mt-1 text-base font-semibold tracking-[-0.01em] text-[#191f28]">
        {database.serviceName}
      </p>
      <p className="mt-2 text-sm leading-[1.5] tracking-[-0.01em] text-[#6b7684]">
        {database.description}
      </p>

      {measured && (
        <div className="mt-auto flex w-full border-t border-[#f2f4f6] pt-4 pb-3">
          <Stat
            label="테이블"
            value={database.tableCount === null ? null : String(database.tableCount)}
          />
          <Stat label="크기" value={database.size} />
          <Stat
            label="개선 필요 쿼리"
            value={database.slowQueryCount === null ? null : `${database.slowQueryCount}개`}
            hero
          />
        </div>
      )}
    </>
  )

  const footerClass = cn(
    'flex w-full items-center justify-between',
    // 통계 줄이 없으면 아래 줄이 카드 바닥에 붙도록 위를 밀어 준다
    measured ? 'border-t border-[#f2f4f6] pt-3' : 'mt-auto pt-5',
  )

  const measuredAt = (
    <span className="text-[13px] tracking-[-0.01em] text-[#6b7684]">
      {database.tableCount === null
        ? '스키마 수집 중'
        : measured
          ? `최근 측정 ${database.measuredAt}`
          : '아직 측정하지 않았어요'}
    </span>
  )

  // 메뉴와 카드 선택 버튼을 형제 요소로 둬 중첩 버튼과 선택 이벤트 충돌을 막는다.
  function withActions(card: ReactNode) {
    if (!actions) return card
    return (
      <div className={cn('relative h-full min-w-0', lift)}>
        {card}
        <div className="absolute top-5 right-5">{actions}</div>
      </div>
    )
  }

  if (failed) {
    return withActions(
      <div className={className}>
        {body}
        <div className={footerClass}>
          {measuredAt}
          {/*
           * 되살리는 길이 이 버튼뿐이다. 연결 수정 화면이 없고, 같은 이름으로 다시 등록하면
           * 409라서, 실패한 연결은 여기서 다시 테스트하지 않으면 쓸 수 없다.
           */}
          <button
            type="button"
            disabled={retest.isPending}
            onClick={() => retest.mutate(database.connectionIds)}
            className="rounded-xs px-1.5 py-0.5 text-sm font-semibold text-[#4e5968] underline underline-offset-2 hover:text-[#191f28] focus-visible:ring-3 focus-visible:ring-brand/40 focus-visible:outline-none"
          >
            {retest.isPending ? '테스트 중' : '다시 테스트'}
          </button>
        </div>
        {retest.isError && (
          <p role="alert" className="pt-2 text-xs text-state-bad">
            {retest.error.message}
          </p>
        )}
      </div>,
    )
  }

  return withActions(
    <button type="button" onClick={() => onSelect(database)} className={className}>
      {body}
      <div className={footerClass}>
        {measuredAt}
        {/* 측정 전이어도 같은 대시보드로 간다. 측정만 따로 시작하는 화면이 없다 */}
        <span className="flex items-center gap-1 text-sm font-bold tracking-[-0.01em] text-brand">
          대시보드 열기
          <ArrowRight
            className="size-3.5 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
            aria-hidden
          />
        </span>
      </div>
    </button>,
  )
}
