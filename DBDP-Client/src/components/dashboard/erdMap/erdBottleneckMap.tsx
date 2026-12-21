import '@xyflow/react/dist/style.css'

import {
  BaseEdge,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  useViewport,
  type CoordinateExtent,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeHandle,
  type NodeProps,
} from '@xyflow/react'
import { Lock } from 'lucide-react'
import {
  type CSSProperties,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { ErdJoin, ErdMap, ErdTable } from '@/api/types'
import { FlowZoomControl } from '@/components/common/flowZoomControl'
import { TruncatedName } from '@/components/common/truncatedName'
import {
  SLOW_FILL_VALUE,
  SLOW_STROKE_VALUE,
  SLOW_TIERS_DESC,
} from '@/components/dashboard/slowPalette'
import type { TableDetail } from '@/hooks/useTableDetail'
import { cn } from '@/lib/utils'

import {
  anchorRoute,
  columnAnchorY,
  columnBoxHeight,
  columnMarks,
  COLUMN_ROW_HEIGHT,
  type ColumnMark,
  joinColumns,
  nodeHeights,
  typeKeyword,
} from './erdColumns'
import { columnsOpen, erdDetail, STAGE_LABEL, zoomPosition } from './erdDetail'
import { joinId } from './erdFormat'
import {
  hasActiveLock,
  HEAT_STYLE,
  heatTier,
  SELECTED_RING,
  SELECTED_RING_WIDTH,
  type HeatTier,
} from './erdHeat'
import {
  layoutErd,
  TABLE_NODE_HEIGHT,
  TABLE_NODE_WIDTH,
  viewportLimits,
  type ErdLayout,
  type NodeHeights,
} from './erdLayout'
import {
  easeInOut,
  HOVER_PUSH,
  FOCUS_MOTION_MS,
  HOVER_PUSH_DELAY_MS,
  HOVER_PUSH_MS,
  LAYOUT_MOTION_MS,
  mixPositions,
  mixRoutes,
  pushOffsets,
  shiftRoute,
  skipLayoutMotion,
} from './erdMotion'
import { fkDirection, type Point } from './erdRoute'
import type { ErdPositions } from './erdSize'
import {
  anchorErdViewport,
  clampErdViewport,
  rememberErdViewport,
  rememberedErdViewport,
} from './erdViewport'

/**
 * 선 종류 (Figma ERD 맵 - 최종 (틸)).
 * - `focusSlow`: 고른 테이블의 슬로우 조인
 * - `slow`: 다른 슬로우 조인 (횟수가 범례 기준 이상)
 * - `focus`: 고른 테이블의 나머지 조인
 * - `plain`: 그 밖의 조인
 */
type JoinKind = 'focusSlow' | 'slow' | 'focus' | 'plain'

const KIND_STYLE: Record<JoinKind, { stroke: string; strokeWidth: number; opacity: number }> = {
  focusSlow: { stroke: 'var(--color-ink)', strokeWidth: 2.5, opacity: 1 },
  slow: { stroke: 'var(--color-ink-tertiary)', strokeWidth: 2, opacity: 1 },
  focus: { stroke: 'var(--color-brand)', strokeWidth: 1.5, opacity: 1 },
  plain: { stroke: 'var(--color-ink-tertiary)', strokeWidth: 1.25, opacity: 0.4 },
}

/** 나중에 그린 선이 위에 온다 */
const KIND_RANK: Record<JoinKind, number> = { plain: 0, slow: 1, focus: 2, focusSlow: 3 }

/** FK가 없는 조인은 점선으로 그린다. 고른 테이블의 선이 아니면 회색 얇은 선 */
const NO_FK_STYLE = { stroke: 'var(--color-ink-secondary)', strokeWidth: 1, opacity: 0.7 }

type TableNodeData = {
  table: ErdTable
  selected: boolean
  dimmed: boolean
  /** 컬럼 목록·크기. 아직 못 받았으면 undefined */
  detail: TableDetail | undefined
  /**
   * 컬럼을 늘 펼쳐 두는 테이블인지 (고른 테이블). 나머지 테이블의 컬럼은 3차에서
   * `--erd-columns`에 따라 떠오른다
   */
  expanded: boolean
  /**
   * 직전에 고른 테이블인지. 다른 테이블을 고르거나 풀면, 화면이 옮겨 가는 동안 새로 고른
   * 테이블의 컬럼이 펼쳐지는 만큼 이 테이블의 컬럼이 접힌다
   */
  closing: boolean
  /** 배치가 컬럼 자리를 벌려 둔 테이블인지. 아니면 컬럼을 그리지 않는다 */
  roomForColumns: boolean
}
type TableFlowNode = Node<TableNodeData, 'table'>
type JoinEdgeData = {
  join: ErdJoin
  kind: JoinKind
  /** 배치에서 계산한 직각 경로. join.source 쪽에서 시작한다 */
  route: Point[]
}
type JoinFlowEdge = Edge<JoinEdgeData, 'join'>

/** 한 순간에 그리는 테이블 위치와 선 경로 (배치 하나, 또는 애니메이션 중 두 배치 사이) */
type LayoutFrame = { positions: ErdPositions; routes: Record<string, Point[]> }

/**
 * 한 맵의 배치 두 벌 (접힌 배치 · 펼친 배치). 어떤 맵·높이·고른 테이블로 잡았는지 함께 둔다.
 * 배치에 실패했으면 `error`.
 */
type LayoutRecord =
  | {
      map: ErdMap
      fullHeights: NodeHeights
      focusTableId: string | null
      /** 컬럼을 펼치지 않은 배치 (고른 테이블만 펼침). 1·2차와 [전체 보기] 배율의 기준 */
      closed: ErdLayout
      /** 접힌 배치에서 펼친 테이블의 높이 (고른 테이블). 없으면 undefined */
      closedHeights: NodeHeights | undefined
      /** 모든 테이블을 컬럼까지 펼친 배치 (3차). 열 수는 접힌 배치와 같다 */
      open: ErdLayout
    }
  | { map: ErdMap; fullHeights: NodeHeights; focusTableId: string | null; error: true }

/**
 * 락 표시: 락을 쥔 테이블에 붙인다. 2개 이상이면 개수를 함께 적는다.
 * 진한 바탕(집중)에서도 보이게 흰 바탕을 깐다.
 */
function LockBadge({ held, tier }: { held: number; tier: HeatTier }) {
  const boxed = held > 1 || tier === 'high'
  return (
    <span
      className={cn(
        'absolute top-[5px] right-[6px] flex items-center gap-1 rounded-xs text-ink',
        boxed && 'bg-white px-1 py-px',
      )}
      aria-label={`락 ${held}개 보유`}
    >
      <Lock className="size-3.5" aria-hidden />
      {held > 1 && <span className="text-[10px] leading-3 font-medium">락 {held}</span>}
    </span>
  )
}

/**
 * 테이블 노드: 이름만. 색은 슬로우 시간 몫(0% · 10% 미만 · 10~50% · 50% 이상)으로 나눈다.
 * 행 수, 슬로우 쿼리 수, 인덱스 수는 2026-12-09에 뺐다(#207). 테이블을 누르면 오른쪽 패널에서
 * 보는 값이라 상자마다 적으면 맵만 복잡해진다. 고른 테이블은 포인트 컬러 테두리를 두르고
 * 1차에서는 조금 크게 그린다(`--erd-selected-scale`).
 * 다른 세션을 막는 테이블은 진한 테두리, 락을 쥔 테이블은 자물쇠로 표시한다.
 *
 * 컬럼 목록은 상자 바로 아래에 이어 붙여 한 상자처럼 보이게 하고, 고른 테이블을 두르는
 * 테두리도 컬럼까지 함께 감싼다(컬럼이 떠오르는 만큼 아래로 늘어난다).
 */
function TableNode({ data }: NodeProps<TableFlowNode>) {
  const { table, selected, dimmed, detail, expanded, closing, roomForColumns } = data
  const tier = heatTier(table)
  const blocking = table.locks?.blocking === true
  const boxHeight = columnBoxHeight(detail)
  // 컬럼이 보이는 정도: 고른 테이블은 늘 1, 나머지는 펼친 배치(3차)에서 떠오른다 (변수가 없으면 안 보인다)
  const columnsShown = expanded
    ? `var(${DETAIL_VARS.focusColumns}, 1)`
    : closing
      ? `calc(1 - var(${DETAIL_VARS.focusColumns}, 1))`
      : roomForColumns
        ? `var(${DETAIL_VARS.columns}, 0)`
        : '0'
  return (
    <div
      className={cn('relative transition-opacity', dimmed && 'opacity-45')}
      style={{
        width: TABLE_NODE_WIDTH,
        height: TABLE_NODE_HEIGHT,
        /*
          고른 테이블은 1차에서만 조금 크게 그린다. 상자 크기(width/height)를 키우면 배치와
          선 경로를 다시 잡아야 하므로 그린 뒤에 늘리기만 한다.
          변수가 없는 환경에서는 1배 = 다른 테이블과 같은 크기.
        */
        ...(selected ? { transform: `scale(var(${DETAIL_VARS.selectedScale}, 1))` } : {}),
      }}
    >
      <div
        style={{
          width: TABLE_NODE_WIDTH,
          height: TABLE_NODE_HEIGHT,
          background: HEAT_STYLE[tier].background,
          borderColor: blocking ? 'var(--color-ink)' : HEAT_STYLE[tier].borderColor,
        }}
        className={cn(
          'flex items-center rounded-t-sm px-[9px]',
          // 컬럼을 펼치면 아래쪽은 컬럼 상자와 맞붙는다
          boxHeight === 0 && 'rounded-b-sm',
          blocking ? 'border-2' : 'border',
        )}
      >
        {/* 선은 노드 가장자리에서 직접 계산해 그리므로 연결점은 보이지 않게 둔다 */}
        <Handle type="target" position={Position.Top} className="opacity-0" isConnectable={false} />
        <Handle
          type="source"
          position={Position.Bottom}
          className="opacity-0"
          isConnectable={false}
        />
        <span
          title={table.id}
          /*
            `50% 이상`도 흰 글자를 쓰지 않는다. 바탕(`--color-result-bad`) 위에서 흰 글자는
            3.71:1로 WCAG AA(4.5:1)에 못 미치고, 진한 글자는 5.2:1이다. 가장 먼저 읽어야 할
            테이블 이름이라 대비를 택했다.
          */
          className="truncate font-mono text-xs font-bold text-ink"
        >
          {table.id}
        </span>
        {table.locks && table.locks.held > 0 && <LockBadge held={table.locks.held} tier={tier} />}
      </div>
      {roomForColumns && (
        <ColumnList detail={detail} shown={columnsShown} unfold={expanded || closing} />
      )}
      {/*
        고른 테이블을 두르는 테두리. 테이블 상자와 컬럼 목록을 **한 네모로** 감싼다.
        상자에 직접 두르면 컬럼 목록이 테두리 밖으로 삐져나와 가려진 것처럼 보인다.
      */}
      {selected && (
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-[3px] rounded-md"
          style={{
            border: `${SELECTED_RING_WIDTH}px solid ${SELECTED_RING}`,
            // 펼칠 때는 컬럼이 드러나는 만큼 늘고, 확대로 드러날 때는 조금이라도 보이면 표 전체를 감싼다
            height:
              expanded || closing
                ? `calc(100% + 6px + ${boxHeight}px * ${columnsShown})`
                : `calc(100% + 6px + ${boxHeight}px * min(1, ${columnsShown} * 1000))`,
          }}
        />
      )}
    </div>
  )
}

/** 키 칸 글자. PK이면서 FK인 컬럼(복합 PK의 일부가 다른 테이블을 가리킴)은 둘 다 적는다 */
function keyLabel(column: ColumnMark) {
  return [column.primary && 'PK', column.foreign && 'FK'].filter(Boolean).join(' ')
}

/**
 * 테이블 안 컬럼 (3차, 고른 테이블은 늘).
 *
 * 상자 **바로 아래**에 표처럼 그린다: 한 줄에 키(`PK`, `FK`) / 컬럼 이름 / 타입, 줄마다 구분선.
 * 그 자리는 펼친 배치(3차)나 고른 테이블에서만 배치가 벌려 준다(`erdColumns.nodeFullHeight`).
 * 자리가 없는 테이블(1·2차)에는 그리지 않는다. 줄 높이는 선이 컬럼에 닿는 높이와 같아야 해서
 * `COLUMN_ROW_HEIGHT` 하나로 맞춘다.
 */
function ColumnList({
  detail,
  shown,
  unfold,
}: {
  detail: TableDetail | undefined
  shown: string
  /**
   * 위에서 아래로 펼치며 드러낸다. 고른 테이블이 열리고 닫힐 때만 쓴다(잠깐 움직이고 끝난다).
   * 확대 배율로 드러날 때는 배율에 따라 멈춘 채로 있을 수 있어서, 잘라 내면 컬럼이 몇 줄만
   * 보이는 것처럼 읽힌다. 그때는 표 전체를 두고 진하기만 바꾼다
   */
  unfold: boolean
}) {
  const marks = columnMarks(detail)
  if (marks.length === 0) return null

  return (
    <div
      // 맵 컬럼은 눈으로 훑는 보조 표시라 화면 낭독기와 Tab에서 뺀다. 같은 정보는 오른쪽 패널 테이블 구조에 있다
      aria-hidden
      data-erd-columns
      style={{
        opacity: shown,
        height: columnBoxHeight(detail),
        // 위에서 아래로 펼쳐진다: 보이는 정도만큼만 위쪽부터 드러낸다
        clipPath: unfold ? `inset(0 0 calc((1 - ${shown}) * 100%) 0)` : undefined,
      }}
      className="pointer-events-none absolute top-full right-0 left-0 overflow-hidden rounded-b-sm border border-t-0 border-line bg-white font-mono text-[9px] text-ink"
    >
      {marks.map((column, index) => (
        <div
          key={column.name}
          style={{ height: COLUMN_ROW_HEIGHT }}
          className={cn(
            'grid grid-cols-[24px_minmax(0,1fr)_auto] items-center',
            index > 0 && 'border-t border-line',
          )}
        >
          <span
            className={cn(
              'flex h-full items-center justify-center border-r border-line text-[7px] font-bold tracking-tight',
              column.primary ? 'text-ink' : 'text-ink-tertiary',
            )}
          >
            {keyLabel(column)}
          </span>
          <TruncatedName
            name={column.name}
            pointerOnly
            className={cn('pl-1.5', column.primary && 'font-bold text-ink')}
          />
          <span className="truncate pr-[7px] pl-2 text-ink-tertiary" title={column.type}>
            {typeKeyword(column.type)}
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * 조인 선 종류. 고른(또는 마우스를 올린) 테이블의 선은 슬로우 쿼리에서 한 번만 쓰여도 슬로우 조인으로,
 * 다른 선은 슬로우 조인이 `slowMin`회 이상일 때만 슬로우 조인으로 본다.
 */
function joinKind(join: ErdJoin, focusId: string | null, slowMin: number): JoinKind {
  const focused = focusId !== null && (join.source === focusId || join.target === focusId)
  if (focused) return join.slowJoinQueries > 0 ? 'focusSlow' : 'focus'
  return join.slowJoinQueries >= slowMin ? 'slow' : 'plain'
}

/** 직각 경로(꺾이는 점들)를 SVG 경로로 */
function routePath(route: Point[]) {
  return route.map((point, i) => `${i === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')
}

/**
 * 선 끝 기호 (IE 표기법). end는 테이블에 닿는 점, before는 그 앞 꺾인 점.
 * - `one`: 부모 쪽, 세로 막대 두 개(‖, 꼭 하나)
 * - `many`: 자식 쪽, 까마귀발과 막대 하나(하나 이상)
 */
function cardinalityMark(end: Point, before: Point, kind: 'one' | 'many') {
  const length = Math.hypot(end.x - before.x, end.y - before.y) || 1
  // u: 테이블 쪽으로 향하는 방향, n: 그에 수직인 방향
  const u = { x: (end.x - before.x) / length, y: (end.y - before.y) / length }
  const n = { x: -u.y, y: u.x }
  const at = (back: number, side: number) =>
    `${end.x - u.x * back + n.x * side},${end.y - u.y * back + n.y * side}`
  const bar = (back: number) => `M ${at(back, -5)} L ${at(back, 5)}`
  if (kind === 'one') return `${bar(6)} ${bar(10)}`
  // 까마귀발: 테이블에서 10px 떨어진 점에서 테이블 면으로 세 갈래로 벌어진다
  return `M ${at(10, 0)} L ${at(0, -5)} M ${at(10, 0)} L ${at(0, 0)} M ${at(10, 0)} L ${at(0, 5)} ${bar(13)}`
}

/**
 * 지금 마우스를 올린 조인. 그 선만 굵게 칠한다.
 * 조인 설명 상자(조인 횟수, FK, 추정 오차)는 2026-12-08에 뺐다. ERD 맵은 쿼리가 아니라
 * DB 구조를 빠르게 파악하는 화면이다.
 */
interface HoveredJoin {
  edgeId: string
}

/**
 * 눌러서 고른 조인 (#182). 고르면 그 선과 두 테이블만 또렷하게 남기고 나머지를 흐리게 한다.
 * 같은 선을 다시 누르거나 빈 바탕, 테이블을 누르면 풀린다.
 */
interface PickedJoin {
  edgeId: string
  join: ErdJoin
}

const JoinHoverContext = createContext<{
  hovered: HoveredJoin | null
  setHovered: (hovered: HoveredJoin | null) => void
  picked: PickedJoin | null
  setPicked: (picked: PickedJoin | null) => void
}>({ hovered: null, setHovered: () => {}, picked: null, setPicked: () => {} })

/** 표 노드의 보이지 않는 연결점 (TableNode의 Handle과 같은 자리) */
const TABLE_HANDLES: NodeHandle[] = [
  { type: 'target', position: Position.Top, x: TABLE_NODE_WIDTH / 2, y: 0, width: 1, height: 1 },
  {
    type: 'source',
    position: Position.Bottom,
    x: TABLE_NODE_WIDTH / 2,
    y: TABLE_NODE_HEIGHT,
    width: 1,
    height: 1,
  },
]

/**
 * 조인 선: 단계별 굵기와 색. 마우스를 올리거나 누르면 굵게 칠한다.
 * 고른 테이블과 이어지지 않은 선은 흐리게 그린다.
 */
function JoinEdge({ id, data }: EdgeProps<JoinFlowEdge>) {
  const { hovered, setHovered, picked, setPicked } = useContext(JoinHoverContext)
  const isHovered = hovered?.edgeId === id
  const isPicked = picked?.edgeId === id
  // 다른 선을 골라 두었으면 이 선은 뒤로 물린다 (마우스를 올리면 잠깐 또렷하게)
  const muted = picked !== null && !isPicked && !isHovered
  if (!data || data.route.length < 2) return null

  const { join, kind, route } = data
  const path = routePath(route)
  // FK 조인만 끝 기호를 그린다. 부모 쪽은 ‖, 자식(FK 컬럼을 가진) 쪽은 까마귀발
  const direction = fkDirection(join)
  const marks = direction
    ? [
        cardinalityMark(route[0], route[1], direction.parent === join.source ? 'one' : 'many'),
        cardinalityMark(
          route[route.length - 1],
          route[route.length - 2],
          direction.parent === join.target ? 'one' : 'many',
        ),
      ].join(' ')
    : null
  const base = KIND_STYLE[kind]
  const style = {
    ...(!join.fk && kind === 'plain' ? NO_FK_STYLE : base),
    strokeDasharray: join.fk ? undefined : '4 3',
    // 가리키거나 고른 선은 어느 선인지 알 수 있게 굵고 진하게, 흐려 둔 선이어도 또렷하게
    ...(isHovered || isPicked
      ? { stroke: 'var(--color-brand)', strokeWidth: base.strokeWidth + 1.5, opacity: 1 }
      : muted
        ? { opacity: 0.12 }
        : {}),
  }

  return (
    <>
      {/* 선은 1차(전체 보기)부터 늘 보인다. 안에 든 끝 기호만 2차에서 떠오른다 */}
      <g
        className="cursor-pointer"
        onMouseEnter={() => setHovered({ edgeId: id })}
        onMouseLeave={() => setHovered(null)}
        onClick={(event) => {
          // 빈 바탕 누르기(고른 테이블 풀기)로 번지지 않게 한다
          event.stopPropagation()
          setPicked(isPicked ? null : { edgeId: id, join })
        }}
      >
        <BaseEdge id={id} path={path} interactionWidth={14} style={style} />
        {/* 1 : N 끝 기호는 2차부터. 전체 보기에서는 선만 보인다 */}
        {marks && (
          <path
            d={marks}
            fill="none"
            stroke={style.stroke}
            strokeWidth={Math.min(style.strokeWidth, 1.5)}
            style={{ opacity: `calc(var(${DETAIL_VARS.symbols}) * ${style.opacity})` }}
            pointerEvents="none"
          />
        )}
      </g>
    </>
  )
}

/** 선들이 같은 "지금 가리킨 조인"과 "고른 조인"을 보게 묶는다 */
function JoinHoverProvider({ children }: { children: ReactNode }) {
  const [hovered, setHovered] = useState<HoveredJoin | null>(null)
  const [picked, setPicked] = useState<PickedJoin | null>(null)
  const value = useMemo(() => ({ hovered, setHovered, picked, setPicked }), [hovered, picked])
  return <JoinHoverContext.Provider value={value}>{children}</JoinHoverContext.Provider>
}

const nodeTypes = { table: TableNode }
const edgeTypes = { join: JoinEdge }

/**
 * [전체 보기] 배율의 상한 (100%). 큰 화면이나 테이블이 몇 개 안 되는 맵(고른 테이블과 이웃)에서
 * 전체를 화면에 꽉 채우면 상자가 실제보다 크게 부풀어 보인다. 맵이 화면보다 작으면 100%로 두고
 * 가운데에 놓는다. 이 배율이 최소 배율도 되므로, 100%보다 더 축소할 일은 없다
 */
const FIT_MAX_ZOOM = 1
const FIT_VIEW_OPTIONS = { padding: 0.12, maxZoom: FIT_MAX_ZOOM }
const MAX_ZOOM = 2.5

/**
 * 확대 단계마다 요소를 얼마나 진하게 그릴지 담는 CSS 변수.
 *
 * 배율은 손가락 한 번에도 수십 번 바뀐다. 값을 props로 내리면 테이블·선이 그때마다 전부
 * 다시 그려지므로, 맵 바깥에 변수로 한 번만 써 두고 각 요소가 `opacity`로 읽어 가게 한다.
 */
const DETAIL_VARS = {
  facts: '--erd-facts',
  symbols: '--erd-symbols',
  columns: '--erd-columns',
  /** 고른 테이블을 키우는 배율. 1차에서 1.22배, 2차부터 1배 */
  selectedScale: '--erd-selected-scale',
  /** 고른 테이블의 컬럼이 펼쳐진 정도. 테이블을 고르면 화면이 옮겨 가는 동안 0 → 1 */
  focusColumns: '--erd-focus-columns',
} as const
/** 화면 크기를 재기 전에 잠깐 쓰는 최소 배율. 재고 나면 맵이 화면에 딱 맞는 배율로 바뀐다 */
const FALLBACK_MIN_ZOOM = 0.05

/**
 * 테이블 상세(컬럼 수)를 이만큼 기다리고 나면 받은 것만으로 배치한다.
 *
 * 상세는 테이블마다 따로 받는데, 한 테이블이 늦거나 재시도 중이면 맵이 영영 안 뜬다.
 * 늦게 온 컬럼은 배치를 한 번 다시 잡게 하지만(테이블이 한 번 움직인다), 맵을 못 보는 것보다 낫다.
 */
const DETAILS_WAIT_MS = 2500

/** 전체 보기 배율보다 이만큼 넘게 확대하면 확대 상태로 본다 */
const ZOOMED_RATIO = 1.1

/** 왼쪽 아래 확대 / 배율 / 축소 / 전체 보기. 최소 배율(= 전체 보기)에서는 축소 버튼을 막는다 */
/** 버튼으로 확대·축소할 때 한 번에 튀지 않고 미끄러지듯 바뀌는 시간 (ms) */
const ZOOM_STEP_MS = 240

function ZoomControls({ onFit }: { onFit: () => void }) {
  const { zoom } = useViewport()
  // 최소 배율이 [전체 보기] 배율이다 (`viewportLimits`)
  const minZoom = useStore((state) => state.minZoom)
  const maxZoom = useStore((state) => state.maxZoom)
  const { stage } = erdDetail(zoom, minZoom, maxZoom)
  return (
    <Panel position="bottom-left" className="nodrag nopan flex items-center gap-3">
      <FlowZoomControl
        fitZoom={minZoom}
        fitOptions={FIT_VIEW_OPTIONS}
        onFit={onFit}
        fitLabel="현재 보기 맞춤"
        duration={ZOOM_STEP_MS}
      />
      {/*
        확대할수록 무엇이 더 보이는지 알려 준다. 안 그러면 "왜 선이 없지"로 읽힌다.
        누르는 것이 아니라서 버튼처럼 테두리를 두르지 않고 글자로만 둔다
      */}
      <span className="text-[11px] font-medium text-ink-secondary">
        확대 {stage}단계 / {STAGE_LABEL[stage]}
      </span>
      <span className="text-[11px] text-ink-tertiary">⌘ + 스크롤로 확대, 드래그로 이동</span>
    </Panel>
  )
}

/**
 * 오른쪽 아래 내비게이터 (와이어프레임 03b 확대 160%).
 * [전체 보기] 배율(= 최소 배율)보다 확대했을 때만 보인다. 빨간 상자가 지금 보는 영역이고, 상자를 끌거나 미니맵을 눌러 이동한다.
 */
function Navigator({ selectedTableId }: { selectedTableId: string | null }) {
  const { zoom } = useViewport()
  // 최소 배율은 맵이 화면에 딱 맞는 배율이라 [전체 보기] 배율과 같다
  const minZoom = useStore((state) => state.minZoom)
  if (zoom <= minZoom * ZOOMED_RATIO) return null
  return (
    <Panel
      position="bottom-right"
      className="m-3! mb-9! w-[212px] rounded-sm border border-line bg-white shadow-xs"
      aria-label="전체 맵 내비게이터"
    >
      <div className="flex items-center justify-between border-b border-line px-2.5 py-1.5 text-[11px]">
        <span className="font-medium text-ink-secondary">전체 맵</span>
        <span className="font-mono text-ink-tertiary">{Math.round(zoom * 100)}%</span>
      </div>
      <MiniMap<TableFlowNode>
        pannable
        zoomable
        ariaLabel="전체 맵"
        // Panel 안에 넣으려고 MiniMap 자체 위치 지정과 여백을 없앤다
        style={{ position: 'static', margin: 0, width: 210, height: 130, background: 'white' }}
        // 미니맵은 SVG `fill`이라 `var(...)`를 읽지 못해 값을 적어 둔 쪽을 쓴다
        nodeColor={(node) =>
          node.id === selectedTableId ? SELECTED_RING : SLOW_FILL_VALUE[heatTier(node.data.table)]
        }
        // 0% 노드는 미니맵 바탕과 같은 흰색이라, 테두리가 없으면 그 칸만 사라진다
        nodeStrokeColor={(node) =>
          node.id === selectedTableId ? SELECTED_RING : SLOW_STROKE_VALUE[heatTier(node.data.table)]
        }
        nodeStrokeWidth={1}
        nodeBorderRadius={2}
        maskColor="rgba(13, 17, 23, 0.05)"
        maskStrokeColor="#e5484d"
        maskStrokeWidth={3}
      />
    </Panel>
  )
}

interface ErdBottleneckMapProps {
  map: ErdMap
  /** 맵 카드 머리에 둘 도구 줄 (ERD 맵 화면은 스키마 수집 상태와 `다시 수집`). 없으면 머리를 두지 않는다 */
  toolbar?: ReactNode
  /** 오른쪽 패널이 보여 주는 테이블. 포인트 컬러 테두리를 두른다 (고르지 않았으면 슬로우 1위) */
  selectedTableId: string | null
  /**
   * 사용자가 **직접 고른** 테이블 (DB 지도에서 눌러 넘어왔거나 맵에서 누름).
   *
   * 이 테이블과 직접 조인한 테이블만 남기고, 이 테이블의 컬럼은 전체 보기에서도 펼쳐 둔다.
   * null이면 맵 전체를 보여 준다.
   */
  focusTableId: string | null
  onSelectTable: (tableId: string) => void
  /** 빈 바탕을 눌렀을 때. 고른 테이블을 풀고 맵 전체로 돌아간다 */
  onClearSelection: () => void
  /** 테이블 이름 → 상세 (컬럼·인덱스). 아직 못 받은 테이블은 빠져 있다 */
  details: Map<string, TableDetail>
  /**
   * 상세를 모두 받았는지. 펼친 배치(3차)와 고른 테이블은 컬럼 수만큼 자리를 잡으므로, 다 받기
   * 전에 배치하면 상세가 도착할 때마다 테이블이 움직인다. 그래서 그때까지 기다린다
   */
  detailsReady?: boolean
  /**
   * 확대해 보던 자리를 기억할 키 (보통 DB id). 탭을 옮겼다 오거나 맵을 다시 받아도
   * 같은 키면 보던 자리로 돌아간다 (`erdViewport.ts`)
   */
  viewKey?: string
}

function MapCanvas({
  map,
  selectedTableId,
  focusTableId,
  onSelectTable,
  onClearSelection,
  details,
  detailsReady = true,
  viewKey = '',
}: ErdBottleneckMapProps) {
  // 보던 자리는 보는 범위(맵 전체 / 어떤 테이블 중심)마다 따로 기억한다. 보이는 테이블이 달라 배율도 다르다
  const viewportKey = `${viewKey}|${focusTableId ?? 'all'}`
  const { picked, setPicked } = useContext(JoinHoverContext)

  /*
    테이블을 고르거나 풀면 화면이 한 번에 바뀌지 않고, 손가락으로 확대하듯 새 자리로 옮겨 간다.
    배율·위치(화면), 테이블 위치(배치), 고른 테이블의 컬럼 펼침이 같은 시간(`FOCUS_MOTION_MS`)에
    함께 움직인다.
    - moving: 옮겨 가는 동안. 그동안은 펼친 배치(3차)인지를 바꾸지 않고 그대로 둔다.
      지나가는 배율로 바꾸면 배치가 한 번 더 움직이고, 그 애니메이션이 화면을 옮기며 확대를 끊는다
    - focusColumns: 고른 테이블의 컬럼이 펼쳐진 정도 (0~1). 배치 애니메이션과 같은 진행률이다
    고른 테이블이 바뀐 렌더에 바로 시작한다(React의 "이전 렌더 값으로 상태 고치기" 방식).
  */
  const [moving, setMoving] = useState(false)
  const [focusColumns, setFocusColumns] = useState(1)
  // 직전에 고른 테이블. 옮겨 가는 동안 그 컬럼을 새 테이블 컬럼과 맞바꾸듯 접는다
  const [closingFocus, setClosingFocus] = useState<string | null>(null)
  const [seenFocus, setSeenFocus] = useState(focusTableId)
  if (seenFocus !== focusTableId) {
    setSeenFocus(focusTableId)
    if (!skipLayoutMotion()) {
      setMoving(true)
      setFocusColumns(0)
      setClosingFocus(seenFocus)
    }
  }
  useEffect(() => {
    if (!moving) {
      setFocusColumns(1)
      setClosingFocus(null)
      return
    }
    // 화면 이동이 끝났다는 알림을 못 받아도(도중에 사용자가 확대·이동하면 끊긴다) 끝낸다
    const timer = setTimeout(() => setMoving(false), FOCUS_MOTION_MS + 600)
    return () => clearTimeout(timer)
  }, [moving])

  /*
    테이블마다 컬럼까지 펼쳤을 때 높이. 컬럼을 펼친 배치가 이 높이로 자리를 잡는다.
    상세(컬럼)는 테이블마다 따로 받아 하나씩 도착하는데, 그때마다 새 객체가 와도 컬럼 수가
    같으면 같은 높이다. 그래서 컬럼 수를 적은 열쇠(signature)로 같은 객체를 다시 쓴다.
  */
  const heightSignature = map.nodes
    .map((node) => `${node.id}:${details.get(node.id)?.columns?.length ?? 0}`)
    .join(',')
  const fullHeights = useMemo(
    () =>
      nodeHeights(
        map.nodes.map((node) => node.id),
        details,
      ),
    // 컬럼 수가 그대로면 높이도 그대로다 (`details`는 렌더마다 새 Map으로 온다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [heightSignature],
  )

  // 상세가 너무 늦으면 받은 것만으로 배치한다 (맵을 못 보는 것보다 낫다)
  const [waitedForDetails, setWaitedForDetails] = useState(false)
  useEffect(() => {
    if (detailsReady) return
    const timer = setTimeout(() => setWaitedForDetails(true), DETAILS_WAIT_MS)
    return () => clearTimeout(timer)
  }, [detailsReady])

  /*
    배치는 두 벌을 미리 잡아 둔다.
    - 접힌 배치: 컬럼을 펼치지 않은 상자(48px)로 잡는다. 고른 테이블만 컬럼까지 펼친다.
    - 펼친 배치: 모든 테이블을 컬럼까지 펼친다. 3차까지 확대하면 이 배치로 바꾼다.
    두 배치는 **열 수가 같아서**(`columns`) 테이블이 다른 열로 옮겨 가지 않고, 같은 열 안에서
    펼친 컬럼만큼 위아래로 벌어진다. 예전처럼 처음부터 컬럼 자리를 비워 두지 않으므로
    1·2차에서 상자와 선 사이에 빈칸이 생기지 않는다(선이 끊겨 보이던 원인).
    열 수는 아무것도 펼치지 않은 배치에서 정한다. 그래서 테이블을 골라도 열이 바뀌지 않는다.
  */
  const [layout, setLayout] = useState<LayoutRecord | null>(null)
  useEffect(() => {
    // 컬럼 수를 다 알기 전에 배치하면, 상세가 하나씩 도착할 때마다 테이블이 움직인다
    if (!detailsReady && !waitedForDetails) return
    let cancelled = false
    const focusHeights =
      focusTableId && fullHeights[focusTableId] !== undefined
        ? { [focusTableId]: fullHeights[focusTableId] }
        : undefined
    const hasColumns = Object.values(fullHeights).some((h) => h > TABLE_NODE_HEIGHT)
    void (async () => {
      try {
        const base = await layoutErd(map)
        const options = { columns: base.columns }
        const closed = focusHeights ? await layoutErd(map, focusHeights, options) : base
        const open = hasColumns ? await layoutErd(map, fullHeights, options) : closed
        if (!cancelled) {
          setLayout({ map, fullHeights, focusTableId, closed, closedHeights: focusHeights, open })
        }
      } catch {
        if (!cancelled) setLayout({ map, fullHeights, focusTableId, error: true })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [map, fullHeights, focusTableId, detailsReady, waitedForDetails])

  /*
    맵이 바뀌면 이전 맵의 배치나 오류를 쓰지 않는다. 같은 맵에서 테이블을 고르거나 컬럼 수가
    바뀌어 다시 잡는 동안에는 직전 배치를 그대로 보여 준다("계산하는 중"으로 깜빡이지 않게).
  */
  const current = layout?.map === map ? layout : null
  const layoutError = current !== null && 'error' in current
  const ready = current !== null && 'closed' in current ? current : null

  // 마우스를 올린 테이블이 있으면 그 테이블을, 없으면 고른 테이블을 기준으로 선을 강조한다
  const [hoveredTableId, setHoveredTableId] = useState<string | null>(null)
  const focusId = hoveredTableId ?? selectedTableId
  const neighbors = useMemo(() => {
    const ids = new Set<string>()
    if (!focusId) return ids
    ids.add(focusId)
    for (const join of map.edges) {
      if (join.source === focusId) ids.add(join.target)
      if (join.target === focusId) ids.add(join.source)
    }
    return ids
  }, [map, focusId])

  /*
   * 테이블을 고르면(DB 지도에서 넘어오거나 맵에서 누름) 그 테이블과 직접 조인한 테이블만
   * 남긴다. 테이블이 많으면 선이 빽빽해 따라가기 어려워서, 고른 테이블 주변만 떼어 본다.
   * 마우스를 올린 테이블(focusId)이 아니라 **고른** 테이블 기준이라 훑어보는 동안 맵이 바뀌지 않고,
   * 빈 바탕을 누르면(onClearSelection) 맵 전체로 돌아간다.
   */
  const visibleIds = useMemo(() => {
    if (!focusTableId) return null
    const ids = new Set<string>([focusTableId])
    for (const join of map.edges) {
      if (join.source === focusTableId) ids.add(join.target)
      if (join.target === focusTableId) ids.add(join.source)
    }
    return ids
  }, [focusTableId, map])

  // 테이블을 고르면 그 주변만 남긴다. 위치는 그대로 두고 경로만 추린다
  const onlyVisible = useMemo(
    () => (result: ErdLayout) => {
      if (!visibleIds) return result
      const positions = Object.fromEntries(
        Object.entries(result.positions).filter(([id]) => visibleIds.has(id)),
      )
      const routes = Object.fromEntries(
        map.edges
          .filter((join) => visibleIds.has(join.source) && visibleIds.has(join.target))
          .map((join) => [joinId(join), result.routes[joinId(join)]])
          .filter(([, route]) => route),
      )
      return { ...result, positions, routes }
    },
    [visibleIds, map],
  )
  const closedVisible = useMemo(
    () => (ready ? onlyVisible(ready.closed) : null),
    [ready, onlyVisible],
  )
  const openVisible = useMemo(() => (ready ? onlyVisible(ready.open) : null), [ready, onlyVisible])

  /*
    최대로 축소한 상태가 맵 전체가 화면에 딱 맞는 상태가 되도록, 화면 크기에 맞춰 최소 배율과
    이동 범위를 정한다. 최소 배율은 **접힌 배치** 기준이다. 펼친 배치 기준으로 잡으면 펼칠 때마다
    최소 배율이 바뀌어 확대 단계가 바뀌고, 그래서 다시 접히는 고리가 생긴다. 이동 범위는 펼친
    배치까지 덮어서 3차에서 아래로 길어진 테이블도 끌어 볼 수 있게 한다.
  */
  const width = useStore((state) => state.width)
  const height = useStore((state) => state.height)
  const limits = useMemo(() => {
    if (!ready || !closedVisible || !openVisible) return null
    const closedLimits = viewportLimits(
      closedVisible.positions,
      width,
      height,
      FIT_VIEW_OPTIONS.padding,
      FIT_MAX_ZOOM,
      closedVisible.routes,
      ready.closedHeights,
    )
    const openLimits = viewportLimits(
      openVisible.positions,
      width,
      height,
      FIT_VIEW_OPTIONS.padding,
      FIT_MAX_ZOOM,
      openVisible.routes,
      ready.fullHeights,
    )
    if (!closedLimits || !openLimits) return closedLimits
    const [[ax, ay], [bx, by]] = closedLimits.translateExtent
    const [[cx, cy], [dx, dy]] = openLimits.translateExtent
    return {
      ...closedLimits,
      translateExtent: [
        [Math.min(ax, cx), Math.min(ay, cy)],
        [Math.max(bx, dx), Math.max(by, dy)],
      ] as CoordinateExtent,
    }
  }, [ready, closedVisible, openVisible, width, height])

  // 전체 보기 배율보다 확대돼 있으면 휠로 맵을 움직인다 (아래 ReactFlow의 panOnScroll)
  const transform = useStore((state) => state.transform)
  const zoom = transform[2]
  const zoomedIn = limits ? zoom > limits.minZoom * ZOOMED_RATIO : false

  /*
    3차까지 확대하면 펼친 배치로 바꾼다. 경계 언저리에서 배율이 흔들려도 배치가 오가지 않게
    펼치는 지점과 접는 지점을 떼어 둔다(`columnsOpen`). 이전 값에 따라 정해지는 값이라
    렌더 중에 바로 고친다(React의 "이전 렌더 값으로 상태 고치기" 방식).
  */
  const [open, setOpen] = useState(false)
  /*
    화면이 옮겨 가는 동안(`moving`)은 지금 값을 그대로 둔다. 지나가는 배율로 펼치거나 접지 않고,
    이미 펼쳐 둔 배치를 누르는 순간 접지도 않는다(다른 테이블 컬럼이 한꺼번에 사라진다).
    옮겨 간 뒤 실제 배율로 한 번만 정한다.
  */
  const nextOpen = moving
    ? open
    : limits !== null && columnsOpen(zoomPosition(zoom, limits.minZoom, MAX_ZOOM), open)
  if (nextOpen !== open) setOpen(nextOpen)

  /*
    배치마다 선 경로. 컬럼을 펼친 테이블에서는 선 끝을 그 **컬럼 줄**에 붙인다 (`anchorRoute`).
    컬럼이 보이는지는 펼친 배치인지와 고른 테이블로 정해지는 띄엄띄엄한 값이라, 배율이 조금
    움직일 때마다 경로를 다시 만들지 않는다. 두 배치의 경로를 한 번씩만 만든다.
  */
  const routesFor = useCallback(
    (layout: ErdLayout, columnsShown: boolean) => {
      const routes: Record<string, Point[]> = {}
      for (const join of map.edges) {
        const route = layout.routes[joinId(join)] ?? []
        if (route.length < 2) {
          routes[joinId(join)] = route
          continue
        }
        const columns = joinColumns(join, details)
        const anchorFor = (table: string, column: string | null) => {
          if (!(columnsShown || table === focusTableId) || !layout.positions[table]) return null
          const offset = columnAnchorY(details.get(table), column)
          return offset === null ? null : layout.positions[table].y + offset
        }
        routes[joinId(join)] = anchorRoute(
          route,
          anchorFor(join.source, columns.source),
          anchorFor(join.target, columns.target),
        )
      }
      return routes
    },
    [map, details, focusTableId],
  )
  const target = useMemo<LayoutFrame | null>(() => {
    if (!ready) return null
    const layout = open ? ready.open : ready.closed
    return { positions: layout.positions, routes: routesFor(layout, open) }
  }, [ready, open, routesFor])

  /*
    펼침·접힘 애니메이션. 배치가 바뀌면 그 사이를 미끄러지듯 지나가는 위치·경로(`motion`)를
    잠깐 그린다. 위치와 경로를 같은 진행률로 섞어서 선 끝은 움직이는 내내 테이블에 붙어 있다.
  */
  const [motion, setMotion] = useState<LayoutFrame | null>(null)
  const display = motion ?? target
  const visible = open ? openVisible : closedVisible
  const visiblePositions = visible?.positions ?? null

  /*
    마우스를 올린 테이블 주변 비켜나기. 잠깐(`HOVER_PUSH_DELAY_MS`) 올려 두면 같은 열의 위·아래
    테이블이 위아래로 비켜나고, 마우스를 떼면 돌아온다. 맵을 훑어 지나갈 때는 움직이지 않는다.
    다른 테이블로 옮기면 앞 테이블 주변이 먼저 돌아온 뒤 새 테이블 주변이 비켜난다.
  */
  const [pushTarget, setPushTarget] = useState<string | null>(null)
  useEffect(() => {
    if (!hoveredTableId) {
      setPushTarget(null)
      return
    }
    const timer = setTimeout(() => setPushTarget(hoveredTableId), HOVER_PUSH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [hoveredTableId])
  const [push, setPush] = useState<{ id: string; amount: number } | null>(null)
  const pushRef = useRef(push)
  useEffect(() => {
    if (skipLayoutMotion()) {
      const next = pushTarget ? { id: pushTarget, amount: 1 } : null
      pushRef.current = next
      setPush(next)
      return
    }
    let frame = 0
    let last = performance.now()
    const step = (now: number) => {
      // 탭을 오래 비웠다 돌아오면 한 프레임에 끝까지 가지 않게 자른다
      const delta = Math.min(now - last, 50) / HOVER_PUSH_MS
      last = now
      const current = pushRef.current
      let next: { id: string; amount: number } | null
      if (!current) next = pushTarget ? { id: pushTarget, amount: 0 } : null
      else if (current.id === pushTarget)
        next = { id: current.id, amount: Math.min(current.amount + delta, 1) }
      else {
        const amount = current.amount - delta
        next =
          amount > 0
            ? { id: current.id, amount }
            : pushTarget
              ? { id: pushTarget, amount: 0 }
              : null
      }
      pushRef.current = next
      setPush(next)
      const settled = next === null || (next.id === pushTarget && next.amount >= 1)
      if (!settled) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [pushTarget])

  // 비켜날 거리는 도착 배치 기준으로 정한다 (펼침·접힘 애니메이션 중에도 같은 열을 민다)
  const pushId = push?.id ?? null
  const offsets = useMemo(
    () => (pushId && visiblePositions ? pushOffsets(visiblePositions, pushId, HOVER_PUSH) : null),
    [pushId, visiblePositions],
  )
  const pushAmount = push ? easeInOut(push.amount) : 0
  /** 지금 그리는 위치·경로 (배치 + 비켜난 만큼) */
  const shown = useMemo<LayoutFrame | null>(() => {
    if (!display || !offsets || pushAmount === 0) return display
    const dy = (id: string) => (offsets[id] ?? 0) * pushAmount
    const positions = Object.fromEntries(
      Object.entries(display.positions).map(([id, point]) => [
        id,
        { x: point.x, y: point.y + dy(id) },
      ]),
    )
    const routes: Record<string, Point[]> = {}
    for (const join of map.edges) {
      const route = display.routes[joinId(join)]
      if (route) routes[joinId(join)] = shiftRoute(route, dy(join.source), dy(join.target))
    }
    return { positions, routes }
  }, [display, offsets, pushAmount, map])
  const positions = shown?.positions ?? null

  const nodes = useMemo<TableFlowNode[]>(
    () =>
      positions
        ? map.nodes
            .filter((table) => !visibleIds || visibleIds.has(table.id))
            .map((table) => ({
              id: table.id,
              type: 'table',
              position: positions[table.id] ?? { x: 0, y: 0 },
              // 크기를 알려 줘야 내비게이터(MiniMap)가 노드를 그린다 (제어 노드는 측정값이 노드에 안 붙음)
              width: TABLE_NODE_WIDTH,
              height: TABLE_NODE_HEIGHT,
              /*
                연결점을 노드에 적어 둔다. 노드 배열을 새로 만들면 React Flow는 DOM에서 잰
                연결점을 버리고 다시 잴 때까지 그 노드에 닿은 선을 그리지 않는다. 확대·축소로
                펼침 애니메이션이 돌면 매 프레임 배열이 바뀌어 선이 사라지고, 다시 재는 때를
                놓치면 선이 돌아오지 않았다. 선 경로는 따로 계산하므로 위치는 자리만 채운다
              */
              handles: TABLE_HANDLES,
              // 1차에서 키워 그린 고른 테이블이 옆 테이블에 가리지 않게 위로 올린다
              zIndex: table.id === selectedTableId ? 10 : 0,
              data: {
                table,
                selected: table.id === selectedTableId,
                // 마우스를 올린 동안만 그 테이블과 이어지지 않은 테이블을 흐리게 한다.
                // 고른 테이블은 흐리게 하지 않는다 (오른쪽 패널이 보여 주는 테이블)
                // 조인 선을 골랐으면 그 선의 두 테이블만 남기고 나머지를 흐리게 한다 (고른 테이블 포함)
                dimmed: picked
                  ? table.id !== picked.join.source && table.id !== picked.join.target
                  : hoveredTableId !== null &&
                    table.id !== selectedTableId &&
                    !neighbors.has(table.id),
                detail: details.get(table.id),
                // 고른 테이블은 전체 보기에서도 컬럼을 펼쳐 둔다 (나머지는 3차에서 떠오른다)
                expanded: table.id === focusTableId,
                closing: table.id === closingFocus,
                // 펼친 배치일 때만 컬럼 자리가 있다. 접힌 배치에서 그리면 아래 테이블과 겹친다
                roomForColumns: open || table.id === focusTableId || table.id === closingFocus,
              },
            }))
        : [],
    [
      map,
      positions,
      selectedTableId,
      focusTableId,
      hoveredTableId,
      neighbors,
      visibleIds,
      details,
      open,
      closingFocus,
      picked,
    ],
  )

  /*
    확대 단계. 배율을 0~1 위치로 바꿔 요소마다 얼마나 진하게 그릴지 정하고, CSS 변수로
    맵 전체에 한 번만 내려 준다. 테이블·선은 그 변수를 `opacity`로 읽으므로, 배율이
    바뀔 때마다 수십 개 요소를 다시 그리지 않고도 서서히 떠오른다.
  */
  const detail = erdDetail(zoom, limits?.minZoom ?? FALLBACK_MIN_ZOOM, MAX_ZOOM)
  const detailStyle = {
    [DETAIL_VARS.facts]: detail.facts,
    [DETAIL_VARS.symbols]: detail.symbols,
    [DETAIL_VARS.columns]: detail.columns,
    [DETAIL_VARS.selectedScale]: detail.selectedScale,
    [DETAIL_VARS.focusColumns]: focusColumns,
  } as CSSProperties

  /* 조인 선. 경로는 지금 그리는 배치(애니메이션 중이면 그 사이)의 것을 쓴다 */
  const edges = useMemo<JoinFlowEdge[]>(() => {
    // 고른 선은 다른 선에 가리지 않게 맨 나중에 그린다
    const rank = (edge: JoinFlowEdge) =>
      (edge.id === picked?.edgeId ? 1e9 : 0) +
      KIND_RANK[edge.data!.kind] * 1000 +
      edge.data!.join.slowJoinQueries
    return (
      map.edges
        .filter(
          (join) => !visibleIds || (visibleIds.has(join.source) && visibleIds.has(join.target)),
        )
        .map((join) => ({
          id: joinId(join),
          type: 'join' as const,
          source: join.source,
          target: join.target,
          data: {
            join,
            kind: joinKind(join, focusId, map.edgeLegend.mid),
            route: shown?.routes[joinId(join)] ?? [],
          },
        }))
        // 나중에 그린 선이 위에 온다: 강조한 선, 슬로우 조인이 많은 선을 나중에 그린다
        .sort((a, b) => rank(a) - rank(b))
    )
  }, [map, focusId, visibleIds, shown, picked])

  // 고른 선이 보이지 않게 됐으면(다른 테이블을 골라 맵이 그 주변만 남김) 고름을 푼다
  const pickedEdge = picked ? edges.find((edge) => edge.id === picked.edgeId) : undefined
  useEffect(() => {
    if (picked && !pickedEdge) setPicked(null)
  }, [picked, pickedEdge, setPicked])

  const { getZoom, getViewport, setViewport } = useReactFlow()
  // 어떤 배치에 대해 [전체 보기]를 맞췄는지, 직전 최소 배율이 얼마였는지 기억한다
  const fittedFor = useRef<ErdLayout['positions'] | null>(null)
  const previousMinZoom = useRef<number | null>(null)
  /** 마지막으로 화면을 맞춘 보기 키. 고른 테이블이 바뀌었는지 알아본다 */
  const fittedKey = useRef<string | null>(null)
  useEffect(() => {
    if (!limits || !visiblePositions) return
    /*
      테이블을 고른 직후에는 그 테이블 배치가 아직 없어 앞 배치에서 주변만 추려 그린다.
      그 배치로 화면을 맞추면 새 배치가 와서 한 번 더 맞추느라 확대가 두 번 끊긴다.
      새 배치가 올 때까지 기다렸다가 한 번에 옮겨 간다.
    */
    if (ready && ready.focusTableId !== focusTableId) return
    const zoom = getZoom()
    const wasAtFit =
      previousMinZoom.current !== null && Math.abs(zoom - previousMinZoom.current) < 0.001
    previousMinZoom.current = limits.minZoom
    // 화면을 직접 맞추는 경우
    // - 처음 그릴 때: 화면 크기를 재 최소 배율이 정해진 뒤
    // - [전체 보기] 상태에서 화면 크기가 바뀌었을 때: 계속 전체 보기로 둔다
    // - 화면이 커져 최소 배율이 올라갔을 때: 그보다 축소돼 있던 맵
    /*
      같은 배치 두 벌 사이를 오간 경우(3차 경계를 넘어 펼치거나 접음)는 보던 자리를 지킨다.
      화면 가운데 테이블이 움직인 만큼 화면을 함께 옮겨, 그 테이블이 제자리에 보이게 한다.
    */
    const sibling = open ? closedVisible?.positions : openVisible?.positions
    if (fittedFor.current !== null && fittedFor.current === sibling) {
      // 화면은 아래 애니메이션이 테이블과 함께 옮긴다
      fittedFor.current = visiblePositions
      fittedKey.current = viewportKey
      return
    }
    const newLayout = fittedFor.current !== visiblePositions
    if (newLayout || wasAtFit || zoom < limits.minZoom - 0.0001) {
      fittedFor.current = visiblePositions
      /*
        배치가 새로 생겼으면(탭을 다시 열었거나 맵을 다시 받았다) 확대해 보던 자리로 돌아간다.
        전체 보기로 돌리면 들여다보던 자리를 잃는다. 확대하지 않고 보던 중이었으면 전체 보기다.
      */
      const last = newLayout ? rememberedErdViewport(viewportKey) : null
      const next =
        last && last.zoom > limits.minZoom * ZOOMED_RATIO
          ? clampErdViewport(last, { ...limits, maxZoom: MAX_ZOOM, width, height })
          : limits.fit
      /*
        테이블을 고르거나 풀었으면(보기 키가 바뀜) 새 자리로 부드럽게 옮겨 간다. React Flow는
        배율과 위치를 함께 옮기는 곡선(d3 interpolateZoom)을 써서 손가락으로 확대하는 것처럼
        보인다. 처음 그릴 때와 탭을 다시 열었을 때는 바로 맞춘다.
      */
      const animate = moving && fittedKey.current !== null && fittedKey.current !== viewportKey
      fittedKey.current = viewportKey
      if (animate) {
        void setViewport(next, { duration: FOCUS_MOTION_MS }).then(() => setMoving(false))
      } else {
        void setViewport(next)
        setMoving(false)
      }
    } else {
      fittedKey.current = viewportKey
      setMoving(false)
    }
  }, [
    limits,
    visiblePositions,
    ready,
    focusTableId,
    moving,
    getZoom,
    getViewport,
    setViewport,
    viewportKey,
    width,
    height,
    open,
    closedVisible,
    openVisible,
  ])

  /*
    3차 경계를 넘어 펼치거나 접으면, 직전에 그리던 위치·경로에서 새 배치로 미끄러지듯 옮긴다.
    화면 가운데 테이블이 움직인 만큼 화면도 같은 진행률로 함께 옮겨(`anchorErdViewport`)
    보던 테이블이 제자리에 보이게 한다. 화면은 한 번에 맞추지 않고 매 프레임 움직인 만큼만
    더해서, 사용자가 그 사이에 확대·이동해도 그 움직임을 덮어쓰지 않는다.
  */
  const displayRef = useRef<LayoutFrame | null>(null)
  /** 직전에 그린 화면의 보기 키. 고른 테이블이 바뀌었는지 알아본다 */
  const displayKeyRef = useRef(viewportKey)
  const motionFrame = useRef<number | null>(null)
  /** 지금 애니메이션이 어떤 배치·보기 키로 시작했는지 */
  const motionFor = useRef<{ layout: LayoutRecord | null; key: string } | null>(null)
  /**
   * `from`에서 `to`로 위치·경로를 미끄러지듯 옮긴다.
   * `shift`(맵 좌표)가 있으면 화면도 같은 진행률로 그만큼 옮긴다. 매 프레임 움직인 만큼만 더해서
   * 사용자가 그 사이에 확대·이동해도 덮어쓰지 않는다. 옮길 게 없으면 화면은 건드리지 않는다
   * (진행 중인 화면 이동, 예를 들어 테이블을 고를 때의 확대를 끊지 않게).
   */
  const runMotion = (
    from: LayoutFrame,
    to: LayoutFrame,
    duration: number,
    shift: { x: number; y: number } | null,
    onProgress?: (e: number) => void,
  ) => {
    motionFor.current = { layout: ready, key: viewportKey }
    const start = performance.now()
    let moved = 0
    const step = (now: number) => {
      const t = (now - start) / duration
      const e = easeInOut(t)
      if (shift) {
        const current = getViewport()
        void setViewport({
          zoom: current.zoom,
          x: current.x + shift.x * (e - moved) * current.zoom,
          y: current.y + shift.y * (e - moved) * current.zoom,
        })
      }
      moved = e
      onProgress?.(e)
      if (t >= 1) {
        motionFrame.current = null
        motionFor.current = null
        setMotion(null)
        return
      }
      setMotion({
        positions: mixPositions(from.positions, to.positions, e),
        routes: mixRoutes(from.routes, to.routes, e),
      })
      motionFrame.current = requestAnimationFrame(step)
    }
    setMotion(from)
    motionFrame.current = requestAnimationFrame(step)
  }

  const shownOpen = useRef(open)
  useLayoutEffect(() => {
    if (shownOpen.current === open) return
    shownOpen.current = open
    if (motionFrame.current !== null) cancelAnimationFrame(motionFrame.current)
    motionFrame.current = null
    motionFor.current = null
    const from = displayRef.current
    if (!from || !target || !visiblePositions) {
      setMotion(null)
      return
    }
    /*
      화면 가운데 테이블이 움직이는 거리 (맵 좌표). 고른 테이블이 같은 렌더에 바뀌었으면
      (보기 키가 다르면) 화면은 위 effect가 그 보기에서 보던 자리나 [전체 보기]로 맞추므로
      옮기지 않는다. 테이블 위치만 미끄러지듯 바꾼다.
    */
    const sameView = displayKeyRef.current === viewportKey
    const viewport = getViewport()
    const before = Object.fromEntries(
      Object.entries(from.positions).filter(([id]) => id in visiblePositions),
    )
    /*
      화면이 [전체 보기] 자리(접힌 배치에 맞춘 자리)에 있으면 그대로 둔다. 3차에서 테이블을 눌러
      옮겨 간 뒤 접히는 경우다. 가운데 테이블에 맞춰 옮기면 맞춰 둔 자리에서 벗어난다.
    */
    const fit = limits?.fit
    const atFit =
      fit !== undefined &&
      Math.abs(viewport.zoom - fit.zoom) < 0.001 &&
      Math.abs(viewport.x - fit.x) < 1 &&
      Math.abs(viewport.y - fit.y) < 1
    const anchored =
      sameView && !atFit
        ? anchorErdViewport(viewport, { width, height }, before, visiblePositions)
        : viewport
    const shiftX = (anchored.x - viewport.x) / viewport.zoom
    const shiftY = (anchored.y - viewport.y) / viewport.zoom
    if (skipLayoutMotion()) {
      setMotion(null)
      if (sameView) void setViewport(anchored)
      return
    }
    runMotion(
      from,
      target,
      LAYOUT_MOTION_MS,
      sameView && (shiftX !== 0 || shiftY !== 0) ? { x: shiftX, y: shiftY } : null,
    )
    // 펼침·접힘이 바뀔 때만 시작한다. 나머지 값은 그 순간의 것을 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  /*
    테이블을 고르거나 풀어 그 배치가 도착하면, 직전에 그리던 위치에서 새 배치로 미끄러지듯
    옮긴다. 화면은 위 effect가 같은 시간 동안 새 자리로 옮기고(확대), 고른 테이블의 컬럼은
    같은 진행률로 위에서 아래로 펼쳐진다(`focusColumns`).
  */
  const shownFocus = useRef<{ map: ErdMap; focus: string | null } | null>(null)
  useLayoutEffect(() => {
    if (!ready) return
    const previous = shownFocus.current
    shownFocus.current = { map: ready.map, focus: ready.focusTableId }
    if (!previous || previous.map !== ready.map || previous.focus === ready.focusTableId) return
    if (motionFrame.current !== null) cancelAnimationFrame(motionFrame.current)
    motionFrame.current = null
    motionFor.current = null
    const from = displayRef.current
    if (!from || !target || skipLayoutMotion()) {
      setMotion(null)
      setFocusColumns(1)
      return
    }
    runMotion(from, target, FOCUS_MOTION_MS, null, setFocusColumns)
    // 고른 테이블의 배치가 도착할 때만 시작한다. 나머지 값은 그 순간의 것을 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  /*
    맵이나 고른 테이블, 컬럼 수가 바뀌어 배치가 새로 생기면 **앞 배치로 시작한** 애니메이션을
    멈춘다. 같은 렌더에서 펼침·접힘도 바뀌어 새 배치로 막 시작한 애니메이션은 그대로 둔다.
    멈출 때 보기가 같으면 그 순간 그리던 위치에서 새 배치로 한 번에 옮긴 만큼 화면도 옮겨,
    화면 가운데 테이블이 밀려나지 않게 한다.
  */
  useEffect(() => {
    const running = motionFor.current
    if (motionFrame.current === null || !running || running.layout === ready) return
    cancelAnimationFrame(motionFrame.current)
    motionFrame.current = null
    motionFor.current = null
    const from = displayRef.current
    setMotion(null)
    setFocusColumns(1)
    if (running.key !== viewportKey || !from || !visiblePositions) return
    const before = Object.fromEntries(
      Object.entries(from.positions).filter(([id]) => id in visiblePositions),
    )
    void setViewport(anchorErdViewport(getViewport(), { width, height }, before, visiblePositions))
    // 배치가 바뀔 때만 본다. 나머지 값은 그 순간의 것을 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
  // 다음 애니메이션의 출발점. 애니메이션 도중에 다시 바뀌면 그 순간 위치에서 출발한다
  useEffect(() => {
    displayRef.current = display
    displayKeyRef.current = viewportKey
  })
  useEffect(
    () => () => {
      if (motionFrame.current !== null) cancelAnimationFrame(motionFrame.current)
    },
    [],
  )

  /*
    보던 자리를 적어 둔다. 이 보기에서 처음 자리를 맞추기 전(위 effect)에는 적지 않는다.
    - 처음 그릴 때: 화면 크기를 재기 전 임시 배율이다
    - 테이블을 막 골랐을 때: 아직 앞 보기 화면이다. 새 보기 키로 적으면 새 보기에서 "보던 자리"로
      돌아가느라 옮겨 가지 않는다
  */
  useEffect(() => {
    if (fittedKey.current !== viewportKey) return
    rememberErdViewport(viewportKey, { x: transform[0], y: transform[1], zoom: transform[2] })
  }, [transform, viewportKey])

  if (layoutError) {
    return <p className="p-6 text-sm text-destructive">테이블 배치를 계산하지 못했습니다.</p>
  }
  if (!positions) {
    return <p className="p-6 text-sm text-ink-tertiary">테이블 배치를 계산하는 중…</p>
  }
  return (
    <ReactFlow
      style={detailStyle}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodeClick={(_, node) => {
        setPicked(null)
        onSelectTable(node.id)
      }}
      // 빈 바탕을 누르면 고른 조인 선을 먼저 풀고, 없으면 고른 테이블을 풀어 맵 전체로 돌아간다
      onPaneClick={() => (picked ? setPicked(null) : onClearSelection())}
      onNodeMouseEnter={(_, node) => setHoveredTableId(node.id)}
      onNodeMouseLeave={() => setHoveredTableId(null)}
      // 처음 화면은 위 effect가 setViewport로 맞춘다 (fitView prop을 같이 쓰면 두 번 맞춘다)
      minZoom={limits?.minZoom ?? FALLBACK_MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      // 맵 바깥으로 끌어 옮길 수 없게, 최소 배율에서 보이는 영역 안에서만 움직인다
      translateExtent={limits?.translateExtent}
      /*
        확대한 상태에서는 휠로 맵을 움직인다. 화면 밖으로 나간 테이블을 보려면 필요한데
        끌어서만 움직일 수 있었다. 전체 보기 배율에서는 움직일 데가 없으므로 휠을
        페이지 스크롤로 넘긴다(대시보드가 화면보다 길 때 맵 위에서도 페이지가 내려간다).
        확대·축소는 그대로 ⌘(Windows는 Ctrl) + 스크롤이다.
      */
      zoomOnScroll={false}
      zoomActivationKeyCode={['Meta', 'Control']}
      panOnScroll={zoomedIn}
      preventScrolling={zoomedIn}
      nodesDraggable={false}
      nodesConnectable={false}
      edgesFocusable={false}
      proOptions={{ hideAttribution: true }}
    >
      <ZoomControls
        onFit={() => {
          if (limits) void setViewport(limits.fit, { duration: ZOOM_STEP_MS })
        }}
      />
      <Navigator selectedTableId={selectedTableId} />
    </ReactFlow>
  )
}

/** 범례 한 칸: 색 견본 + 글자 */
/** 범례 묶음: 위에 묶음 이름, 아래에 항목들 (`row`면 한 줄로, 아니면 한 줄씩) */
function LegendGroup({
  title,
  row = false,
  children,
}: {
  title: string
  row?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[11px] leading-4 font-bold text-result-sub">{title}</dt>
      <dd>
        <ul
          className={cn(
            'flex text-[11px] leading-4 text-result-body',
            row ? 'flex-wrap gap-x-2.5 gap-y-1' : 'flex-col gap-1',
          )}
        >
          {children}
        </ul>
      </dd>
    </div>
  )
}

function LegendItem({ children, label }: { children: ReactNode; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      {/* 견본 칸 폭을 맞춰 글자가 한 줄로 서게 한다 */}
      <span className="flex w-4 shrink-0 justify-center">{children}</span>
      {label}
    </li>
  )
}

/** 범례 상자가 열리고 닫히는 시간 (ms) */
const LEGEND_MOTION_MS = 220
/** 범례 머리 줄 높이 = 접힌 상자 높이 (px) */
const LEGEND_HEAD_HEIGHT = 28
/** 접힌 상자에서 글자 왼쪽 여백 + 글자와 버튼 사이 + 버튼 + 오른쪽 여백 (px) */
const LEGEND_CHIP_EXTRA = 10 + 6 + 20 + 4

/** 접기 / 펼치기 아이콘. 펼치면 세로 막대가 줄어들어 `+`가 `−`가 된다 */
function PlusMinus({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
      <path d="M2 6h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M6 2v8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        className="origin-center transition-transform motion-reduce:transition-none"
        style={{
          transform: open ? 'scaleY(0)' : 'scaleY(1)',
          transitionDuration: `${LEGEND_MOTION_MS}ms`,
        }}
      />
    </svg>
  )
}

/**
 * 범례 (2026-12-08). 맵 영역 왼쪽 위에 늘 떠 있는 작은 상자로 둔다. 머리에 펼치면 두세 줄을 차지해
 * 맵이 좁아지고, 버튼 뒤에 숨기면 누르기 전에는 선과 색의 뜻을 알 수 없어서다.
 * 맵을 가리면 접을 수 있다. 오른쪽 아래는 미니맵, 왼쪽 아래는 확대기 자리다.
 *
 * 열고 닫기: 내용은 늘 같은 자리에 그려 두고 **상자의 너비와 높이만** 바꾼다(넘치는 부분은 감춘다).
 * 그래서 `범례` 글자는 제자리에 있고, 상자가 오른쪽과 아래로 커졌다 줄어든다. 접기 버튼은 상자의
 * 오른쪽 위 모서리에 붙어 상자와 함께 움직인다. 크기는 내용을 재서 정한다.
 */
function MapLegend({ map, hasLocks }: { map: ErdMap; hasLocks: boolean }) {
  const [open, setOpen] = useState(true)
  const titleRef = useRef<HTMLSpanElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ open: [number, number]; closed: number } | null>(null)

  // 내용 크기를 잰다. 락 범례가 생기거나 글자가 바뀌어 크기가 달라지면 다시 잰다
  useLayoutEffect(() => {
    const content = contentRef.current
    const title = titleRef.current
    if (!content || !title) return
    const measure = () =>
      setSize({
        open: [content.offsetWidth, content.offsetHeight],
        closed: Math.ceil(title.offsetWidth) + LEGEND_CHIP_EXTRA,
      })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  const style: CSSProperties | undefined = size
    ? {
        width: open ? size.open[0] : size.closed,
        height: open ? size.open[1] : LEGEND_HEAD_HEIGHT,
        transitionDuration: `${LEGEND_MOTION_MS}ms`,
      }
    : undefined

  return (
    <section
      aria-label="ERD 맵 범례"
      style={style}
      className="nodrag nopan absolute top-3 left-3 z-10 overflow-hidden rounded-md border border-result-line bg-white/95 shadow-card transition-[width,height] ease-out motion-reduce:transition-none"
    >
      {/* 내용은 늘 펼친 모양 그대로 둔다. 상자가 줄어들면 오른쪽과 아래가 가려질 뿐이다 */}
      <div ref={contentRef} className="w-max pb-3">
        <div className="flex h-7 items-center px-2.5">
          <span ref={titleRef} className="text-[11px] font-semibold text-result-ink">
            범례
          </span>
        </div>
        {/* 접혀 있으면 가려진 내용을 스크린리더와 키보드가 건너뛰게 한다 */}
        <dl className="flex flex-col gap-2.5 px-3 pt-0.5" inert={!open} aria-hidden={!open}>
          <LegendGroup title="테이블 색 (슬로우 비율)" row>
            {/* 눈에 띄어야 하는 단계(50% 이상)부터 적는다. DB 지도 범례와 같은 순서다 */}
            {SLOW_TIERS_DESC.map((tier) => (
              <LegendItem key={tier} label={HEAT_STYLE[tier].label}>
                <span
                  aria-hidden
                  className="inline-block size-2.5 rounded-xs border"
                  style={{
                    background: HEAT_STYLE[tier].background,
                    borderColor: HEAT_STYLE[tier].borderColor,
                  }}
                />
              </LegendItem>
            ))}
          </LegendGroup>
          <LegendGroup title="관계선">
            {/* 기본 선부터 강조한 선 순서로 둔다 */}
            <LegendItem label="FK 관계">
              <LineSample stroke={{ ...KIND_STYLE.plain, opacity: 0.7 }} />
            </LegendItem>
            <LegendItem label="선택한 테이블의 관계">
              <LineSample stroke={KIND_STYLE.focus} />
            </LegendItem>
            <LegendItem label="선택한 테이블의 슬로우 조인">
              <LineSample stroke={KIND_STYLE.focusSlow} />
            </LegendItem>
            <LegendItem label={`다른 슬로우 조인 (${map.edgeLegend.mid}회+)`}>
              <LineSample stroke={KIND_STYLE.slow} />
            </LegendItem>
            <LegendItem label="FK 없는 조인">
              <LineSample stroke={{ ...NO_FK_STYLE, opacity: 1 }} dashed />
            </LegendItem>
          </LegendGroup>
          {hasLocks && (
            <LegendGroup title="락" row>
              <LegendItem label="락 보유">
                <Lock className="size-3 text-result-ink" aria-hidden />
              </LegendItem>
              <LegendItem label="다른 세션 차단 중">
                <span
                  aria-hidden
                  className="inline-block h-[9px] w-[11px] rounded-xs border-2 border-ink bg-white"
                />
              </LegendItem>
            </LegendGroup>
          )}
        </dl>
      </div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? '범례 접기' : '범례 펼치기'}
        className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-xs text-result-muted hover:bg-result-chip hover:text-result-sub"
      >
        <PlusMinus open={open} />
      </button>
    </section>
  )
}

/**
 * ERD 맵: 등록 쿼리가 읽은 테이블과 실제로 조인한 관계.
 * 조인 선은 직각으로 꺾어 테이블 사이 통로로 지나가고, FK 조인은 끝에 1 : N 기호(‖, 까마귀발)를 붙인다.
 * 테이블 색은 슬로우 시간 몫으로 4단계, 선은 고른 테이블의 슬로우 조인 · 다른 슬로우 조인 · 고른 테이블의 조인으로 나누고
 * FK가 없는 조인은 점선으로 그린다.
 * 조인 선을 가리키거나 고르면 강조하고 다른 선은 흐리게 표시한다.
 */
export function ErdBottleneckMap(props: ErdBottleneckMapProps) {
  const { map, focusTableId, toolbar } = props
  // 락 범례는 실제로 락이 걸린 테이블이 있을 때만 둔다 (`{ held: 0, blocking: false }`만 있으면 숨김)
  const hasLocks = map.nodes.some(hasActiveLock)

  // 테이블을 고르면 그 테이블과 이웃 사이의 선(이웃끼리 이은 선 포함)만 그린다
  const shownLines = useMemo(() => {
    if (!focusTableId) return map.edges.length
    const ids = new Set([focusTableId])
    for (const join of map.edges) {
      if (join.source === focusTableId) ids.add(join.target)
      if (join.target === focusTableId) ids.add(join.source)
    }
    return map.edges.filter((join) => ids.has(join.source) && ids.has(join.target)).length
  }, [map, focusTableId])
  const lines = focusTableId
    ? `${focusTableId} 중심 / 선 ${map.edges.length}개 중 ${shownLines}개 / 빈 바탕을 누르면 전체 맵`
    : `선 ${map.edges.length}개`
  const hidden = hiddenTablesText(map.hiddenTables)

  return (
    // 실행계획 카드처럼 흰 상자 안에 연한 회색 바탕의 맵 영역을 따로 둔다 (2026-12-08)
    <section
      className="flex h-full flex-col gap-3 rounded-lg border border-result-line bg-white p-4"
      aria-label="ERD 맵"
    >
      {/*
        카드 제목은 두지 않는다. 페이지 제목이 이미 "ERD 맵"이라 같은 글이 두 번 보였다 (2026-12-08).
        머리에는 쓰는 쪽이 넘긴 도구 줄(스키마 수집 상태와 다시 수집)을 둔다.
      */}
      {toolbar && <header className="flex items-center gap-3">{toolbar}</header>}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border border-result-line bg-result-tint">
        <ReactFlowProvider>
          <JoinHoverProvider>
            <MapCanvas {...props} />
            <MapLegend map={map} hasLocks={hasLocks} />
          </JoinHoverProvider>
        </ReactFlowProvider>
        {/*
          왼쪽 아래 확대 버튼·안내(약 22rem)와 겹치지 않게 그 오른쪽에서 한 줄로만 쓴다.
          숨긴 테이블이 많으면 몇 개만 적고, 전체 목록은 마우스를 올리면 본다.
        */}
        <p className="pointer-events-none absolute right-3.5 bottom-3.5 left-[23rem] flex justify-end gap-1.5 text-[11px] whitespace-nowrap text-ink-secondary">
          <span className="shrink-0">{lines}</span>
          {hidden && (
            <span
              className="pointer-events-auto min-w-0 truncate before:mr-1.5 before:content-['/']"
              title={`등록 쿼리에 없어 숨긴 테이블: ${map.hiddenTables.join(', ')}`}
            >
              {hidden}
            </span>
          )}
        </p>
      </div>
    </section>
  )
}

/** 숨긴 테이블을 맵 아래 한 줄에 맞게 줄인다. 4개 이상이면 앞의 3개와 `외 N개` */
const HIDDEN_SHOWN = 3

function hiddenTablesText(tables: string[]) {
  if (tables.length === 0) return null
  const shown = tables.slice(0, HIDDEN_SHOWN).join(', ')
  const rest = tables.length - HIDDEN_SHOWN
  return `등록 쿼리에 없어 숨긴 테이블 ${tables.length}개: ${shown}${rest > 0 ? ` 외 ${rest}개` : ''}`
}

/** 범례의 선 견본 */
function LineSample({
  stroke,
  dashed = false,
}: {
  stroke: { stroke: string; strokeWidth: number; opacity: number }
  dashed?: boolean
}) {
  return (
    <span
      aria-hidden
      className="inline-block w-4"
      style={{
        borderTop: `${stroke.strokeWidth}px ${dashed ? 'dashed' : 'solid'} ${stroke.stroke}`,
        opacity: stroke.opacity,
      }}
    />
  )
}
