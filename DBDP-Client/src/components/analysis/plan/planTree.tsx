import '@xyflow/react/dist/style.css'

import {
  getNodesBounds,
  getViewportForBounds,
  Handle,
  Position,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import type { PlanNode } from '@/api/types'
import { formatNodeTime, formatPercent } from '@/components/analysis/analysisFormat'
import { FlowZoomControl } from '@/components/common/flowZoomControl'

import {
  layoutPlan,
  PLAN_NODE_HEIGHT,
  PLAN_NODE_WIDTH,
  primaryNode,
  type PlanPositions,
} from './planLayout'
import { PlanNodeCard } from './planNodeCard'

/** 전체 맞춤의 가장자리 여백 (캔버스 크기 대비) */
const FIT_PADDING = 0.08
/** 전체 맞춤은 노드 원래 크기를 넘겨 확대하지 않는다. 수동 확대는 별도로 허용한다. */
const FIT_MAX_ZOOM = 1
/** 전체 맞춤 배율을 구하지 못했을 때 쓸 축소 한계 */
const FALLBACK_MIN_ZOOM = 0.45

type PlanNodeData = { node: PlanNode; estimated: boolean }
type PlanFlowNode = Node<PlanNodeData, 'plan'>

/**
 * 실행계획 노드 하나. 카드 모양은 `PlanNodeCard`가 맡는다.
 * 아래 칸은 대상 테이블과 `자체 시간 / 전체 대비 비중`이다.
 * 비중 50% 이상(병목)은 빨강, 20% 이상(주의)은 주황으로 칠한다(`node.issue`).
 * 고른 노드는 바깥에 파란 테두리를 두르고 `선택됨`을 붙인다.
 */
function PlanTreeNode({ data, selected }: NodeProps<PlanFlowNode>) {
  const { node, estimated } = data
  const tone = node.issue === 'TIME' ? 'bad' : node.issue === 'WARNING' ? 'warn' : 'base'
  return (
    <div className="relative" style={{ width: PLAN_NODE_WIDTH, height: PLAN_NODE_HEIGHT }}>
      <Handle type="target" position={Position.Left} className="opacity-0" isConnectable={false} />
      <Handle type="source" position={Position.Right} className="opacity-0" isConnectable={false} />
      {selected && (
        <>
          <span className="absolute -top-2 left-2 z-10 rounded-xs bg-result-pick-text px-1 text-[10px] leading-[14px] font-medium text-white">
            선택됨
          </span>
        </>
      )}
      <PlanNodeCard
        type={node.type}
        target={node.target}
        tone={tone}
        title={node.note ?? undefined}
        metric={
          estimated
            ? `비용 ${formatPercent(node.timePercent)}`
            : `${formatNodeTime(node.selfTimeMs)} / ${formatPercent(node.timePercent)}`
        }
      />
    </div>
  )
}

const nodeTypes = { plan: PlanTreeNode }

/** 왼쪽 아래 축소 / 배율(누르면 전체 맞춤) / 확대와 `병목 노드 보기` */
function PlanControls({ focusId, fitZoom }: { focusId: string | null; fitZoom: number | null }) {
  const { setCenter, getNode } = useReactFlow()

  function goToFocus() {
    if (!focusId) return
    const node = getNode(focusId)
    if (!node) return
    void setCenter(node.position.x + PLAN_NODE_WIDTH / 2, node.position.y + PLAN_NODE_HEIGHT / 2, {
      zoom: 1.2,
      duration: 300,
    })
  }

  return (
    <div className="absolute bottom-4 left-6 z-10 flex flex-wrap items-center gap-2.5">
      <FlowZoomControl
        fitZoom={fitZoom}
        fitOptions={{ padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM }}
      />
      {focusId && (
        <button
          type="button"
          className="h-8 rounded-sm border border-result-line bg-white px-7 text-xs font-medium text-result-ink hover:bg-result-tint"
          onClick={goToFocus}
        >
          병목 노드 보기
        </button>
      )}
      <span className="text-xs text-result-muted">⌘ + 스크롤로 확대, 드래그로 좌우 이동</span>
    </div>
  )
}

/** 오른쪽 위 범례. 예상 계획은 시간이 없어 칠하지 않는다고 적는다 */
function PlanLegend({ estimated }: { estimated: boolean }) {
  if (estimated) {
    return (
      <p className="absolute top-4 right-4 z-10 text-xs font-medium text-result-label">
        실측이 없는 예상 계획이라 %는 예상 비용 비중이고, 노드를 칠하지 않아요
      </p>
    )
  }
  return (
    <ul
      aria-label="노드 색 기준"
      className="absolute top-4 right-4 z-10 flex items-center gap-3.5 text-xs text-result-sub"
    >
      <li className="font-medium text-result-label">전체 실행시간 대비</li>
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden
          className="size-3 rounded-xs border-[1.5px] border-result-bad bg-result-bad-bg"
        />
        50% 이상
      </li>
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden
          className="size-3 rounded-xs border-[1.5px] border-result-warn bg-result-warn-bg"
        />
        20% 이상
      </li>
    </ul>
  )
}

interface PlanTreeProps {
  plan: PlanNode[]
  selectedNodeId: string | null
  onSelectNode: (nodeId: string) => void
  /** 예상 계획(실측 없음)이면 true. 노드 숫자와 범례가 바뀐다 */
  estimated?: boolean
}

function PlanCanvas({ plan, selectedNodeId, onSelectNode, estimated = false }: PlanTreeProps) {
  // 배치는 계획마다 한 번 계산한다. 결과에 어떤 계획의 것인지 함께 두어, 계획이 바뀌면 이전 배치를 쓰지 않는다
  const [layout, setLayout] = useState<
    { plan: PlanNode[]; positions: PlanPositions } | { plan: PlanNode[]; error: true } | null
  >(null)
  // 축소 한계를 전체 맞춤 배율로 맞추려면 캔버스 크기를 알아야 한다
  const [canvas, setCanvas] = useState({ width: 0, height: 0 })

  const measureRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    const update = () => setCanvas({ width: element.clientWidth, height: element.clientHeight })
    update()
    // jsdom 등 ResizeObserver가 없는 환경에서는 처음 크기만 쓴다
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    layoutPlan(plan)
      .then((positions) => {
        if (!cancelled) setLayout({ plan, positions })
      })
      .catch(() => {
        if (!cancelled) setLayout({ plan, error: true })
      })
    return () => {
      cancelled = true
    }
  }, [plan])

  const current = layout?.plan === plan ? layout : null
  const layoutError = current !== null && 'error' in current
  const positions = current !== null && 'positions' in current ? current.positions : null

  const nodes = useMemo<PlanFlowNode[]>(
    () =>
      positions
        ? plan.map((node) => ({
            id: node.id,
            type: 'plan' as const,
            position: positions[node.id] ?? { x: 0, y: 0 },
            // 크기를 함께 넘긴다. 없으면 getNodesBounds가 노드를 0 × 0으로 보고 축소 한계를 크게 잡는다
            width: PLAN_NODE_WIDTH,
            height: PLAN_NODE_HEIGHT,
            selected: node.id === selectedNodeId,
            className: 'result-plan-node',
            ariaLabel: `${node.type} ${node.target ?? ''}`,
            data: { node, estimated },
          }))
        : [],
    [plan, positions, selectedNodeId, estimated],
  )
  const edges = useMemo<Edge[]>(
    () =>
      plan
        .filter((node) => node.parentId !== null)
        .map((node) => ({
          id: `e-${node.id}`,
          source: node.parentId!,
          target: node.id,
          type: 'smoothstep',
          // ranksep 24px 안에서 양쪽 기본 offset(20px)이 엇갈리지 않도록 줄인다.
          pathOptions: { offset: 8, borderRadius: 4, stepPosition: 0.5 },
          // 다른 노드를 골라도 병목으로 들어가는 선은 빨강을 유지한다
          style: {
            stroke: node.issue === 'TIME' ? '#f04452' : '#c9cfd6',
            strokeWidth: 1.2,
          },
        })),
    [plan],
  )

  /** 전체 맞춤 배율. 축소는 여기까지만 허용한다. 캔버스 크기를 아직 모르면 null */
  const fitZoom = useMemo(() => {
    if (nodes.length === 0 || canvas.width === 0 || canvas.height === 0) return null
    const bounds = getNodesBounds(nodes)
    return getViewportForBounds(bounds, canvas.width, canvas.height, 0.1, FIT_MAX_ZOOM, FIT_PADDING)
      .zoom
  }, [nodes, canvas])

  if (layoutError) {
    return <p className="p-6 text-sm text-destructive">실행계획 배치를 계산하지 못했습니다.</p>
  }
  return (
    <div ref={measureRef} className="size-full">
      {!positions ? (
        <p className="p-6 text-sm text-result-muted">실행계획 배치를 계산하는 중…</p>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => onSelectNode(node.id)}
          onNodesChange={(changes) => {
            const selection = changes.find((change) => change.type === 'select' && change.selected)
            if (selection?.type === 'select') onSelectNode(selection.id)
          }}
          fitView
          fitViewOptions={{ padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM }}
          minZoom={fitZoom ?? FALLBACK_MIN_ZOOM}
          maxZoom={2.5}
          // 스크롤은 페이지 스크롤로 두고, ⌘(Windows는 Ctrl) + 스크롤일 때만 확대한다
          zoomOnScroll={false}
          zoomActivationKeyCode={['Meta', 'Control']}
          preventScrolling={false}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          proOptions={{ hideAttribution: true }}
        >
          <MiniMap<PlanFlowNode>
            pannable
            zoomable
            ariaLabel="실행계획 미니맵"
            className="hidden rounded-sm border border-result-line lg:block"
            nodeColor={(node) =>
              node.data.node.issue === 'TIME'
                ? '#f04452'
                : node.data.node.issue === 'WARNING'
                  ? '#f29111'
                  : '#c9cfd6'
            }
          />
          <PlanControls focusId={primaryNode(plan)?.id ?? null} fitZoom={fitZoom} />
        </ReactFlow>
      )}
    </div>
  )
}

/**
 * 실행계획 트리 (와이어프레임 v7 `Plan viewport`).
 * 노드를 누르면 아래 선택한 노드와 SQL 비교가 그 노드 기준으로 바뀐다.
 * 제목과 원본/후보 고르기는 감싸는 카드(`PlanComparison`)가 둔다.
 */
export function PlanTree(props: PlanTreeProps) {
  return (
    <div
      role="region"
      aria-label="실행계획"
      className="relative h-[520px] min-h-0 rounded-md border border-result-line bg-result-tint"
    >
      <PlanLegend estimated={props.estimated ?? false} />
      <ReactFlowProvider>
        <PlanCanvas {...props} />
      </ReactFlowProvider>
    </div>
  )
}
