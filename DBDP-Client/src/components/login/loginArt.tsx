import '@xyflow/react/dist/style.css'

import {
  getSmoothStepPath,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { PLAN_NODE_WIDTH } from '@/components/analysis/plan/planLayout'
import { PlanNodeCard } from '@/components/analysis/plan/planNodeCard'

/** 커서 주변에서 그래프가 또렷해지는 원의 반지름(px) */
const LENS_RADIUS = 230
/** 수치 줄을 뺀 노드의 높이(px) */
const STEP_HEIGHT = 66
/** 노드가 화면 가장자리에서 이만큼(px) 안쪽에 있으면 다 보이고, 가까워질수록 흐려져 닿기 전에 사라진다 */
const FADE_RANGE = 48

/** 노드의 연결점이 테두리 밖으로 나와 있는 길이(px) */
const HANDLE_GAP = 4

/** 흐름 강조: 한 단계에서 다음 단계로 넘어가는 간격(초) */
const STEP_GAP = 0.7
/** 노드 하나가 강조됐다가 돌아오는 시간(초) */
const NODE_GLOW = 1
/** 선 하나가 그려졌다가 사라지는 시간(초) */
const EDGE_DRAW = 0.95
/** 마지막 단계까지 간 뒤 다시 시작하기까지 쉬는 시간(초) */
const REST = 3

/**
 * 배경에 깔 예시 실행계획. 테이블을 읽는 노드에서 시작해 조인, 정렬, 집계를 거쳐 결과가 나가는 쪽으로
 * 왼쪽에서 오른쪽으로 간다. 내용은 꾸밈용으로 지어낸 것이다.
 * 자리(x, y)는 화면 한가운데를 (0, 0)으로 둔 노드 왼쪽 위 좌표(px)다. 가운데 로그인 카드(폭 450)에서
 * 옆으로 100px쯤 띄우고 카드 위아래 빈 곳도 쓴다. 좌우를 맞추지 않는다.
 * 대상 칸에는 테이블 이름이나, 조인·정렬·집계에 쓰는 컬럼을 넣는다.
 * [id, 종류, 대상, 순서, x, y]
 */
type Step = [string, string, string, number, number, number]
const STEPS: Step[] = [
  ['orders', 'Seq Scan', 'orders', 0, -630, -205],
  ['users', 'Index Scan', 'users', 0, -600, 80],
  ['join', 'Hash Join', 'user_id', 1, -430, -75],
  ['sort', 'Sort', 'created_at', 2, -255, -400],
  ['items', 'Index Scan', 'items', 2, -205, 334],
  ['merge', 'Merge Join', 'order_id', 3, 85, -400],
  ['aggregate', 'Aggregate', 'status', 4, 325, -235],
  ['payments', 'Seq Scan', 'payments', 4, 345, 45],
  ['limit', 'Limit', '20 rows', 5, 505, -105],
]
/** 연결: [앞 노드, 다음 노드] */
const FLOW: [string, string][] = [
  ['orders', 'join'],
  ['users', 'join'],
  ['join', 'sort'],
  ['join', 'items'],
  ['sort', 'merge'],
  ['items', 'merge'],
  ['merge', 'aggregate'],
  ['merge', 'payments'],
  ['aggregate', 'limit'],
  ['payments', 'limit'],
]
const ORDER = new Map(STEPS.map(([id, , , order]) => [id, order]))
const LAST_ORDER = Math.max(...ORDER.values())
/** 강조가 처음부터 끝까지 한 번 지나가고 쉬는 데 걸리는 시간(초) */
const CYCLE = LAST_ORDER * STEP_GAP + NODE_GLOW + REST

type StepNode = Node<{ type: string; target: string; order: number; animated: boolean }, 'step'>
type StepEdge = Edge<{ order: number; opacity: number; animated: boolean }, 'step'>

/** 실행계획 노드 카드(수치 줄 없음)에 차례가 오면 켜지는 테두리를 덧씌운다 */
function StepNodeView({ data }: NodeProps<StepNode>) {
  const { type, target, order, animated } = data
  return (
    <div className="relative" style={{ width: PLAN_NODE_WIDTH }}>
      <Handle type="target" position={Position.Left} className="opacity-0" isConnectable={false} />
      <Handle type="source" position={Position.Right} className="opacity-0" isConnectable={false} />
      <PlanNodeCard type={type} target={target} tone="base" />
      {animated && (
        <motion.span
          className="absolute inset-0 rounded-sm shadow-[0_0_0_2px_var(--color-brand),0_0_0_7px_rgb(51_103_145/0.18)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 0] }}
          transition={{
            duration: NODE_GLOW,
            times: [0, 0.3, 1],
            ease: 'easeOut',
            delay: order * STEP_GAP,
            repeat: Infinity,
            repeatDelay: CYCLE - NODE_GLOW,
          }}
        />
      )}
    </div>
  )
}

/** 실행계획과 같은 꺾은선. 차례가 오면 앞 노드에서 다음 노드 쪽으로 진한 선이 그려졌다가 사라진다 */
function StepEdgeView({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<StepEdge>) {
  const [path] = getSmoothStepPath({
    // 연결점 크기만큼 뜨는 틈을 없애 선이 노드 테두리에 닿게 한다
    sourceX: sourceX - HANDLE_GAP,
    sourceY,
    targetX: targetX + HANDLE_GAP,
    targetY,
    sourcePosition,
    targetPosition,
    offset: 8,
    borderRadius: 4,
    stepPosition: 0.5,
  })
  return (
    <g style={{ opacity: data?.opacity ?? 1 }}>
      {/* 선 색은 SQL 분석 화면의 실행계획과 같다. */}
      <path d={path} fill="none" stroke="#c9cfd6" strokeWidth={1.2} />
      {data?.animated && (
        <motion.path
          d={path}
          fill="none"
          stroke="#336791"
          strokeWidth={2.2}
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [1, 1, 0] }}
          transition={{
            duration: EDGE_DRAW,
            times: [0, 0.6, 1],
            ease: 'easeInOut',
            delay: data.order * STEP_GAP + 0.2,
            repeat: Infinity,
            repeatDelay: CYCLE - EDGE_DRAW,
          }}
        />
      )}
    </g>
  )
}

const nodeTypes = { step: StepNodeView }
const edgeTypes = { step: StepEdgeView }

/**
 * 화면 크기에 맞춰 노드와 선을 만든다. 화면이 좁아져 가장자리에 가까워진 노드는 흐려지다가
 * 잘리기 전에 사라지고, 그 노드에 이어진 선도 같이 사라진다.
 */
function buildFlow(width: number, height: number, animated: boolean) {
  const centerX = width / 2
  const centerY = height / 2
  const opacity = new Map<string, number>()
  const nodes: StepNode[] = STEPS.map(([id, type, target, order, x, y]) => {
    const margin = Math.min(
      centerX + x,
      centerX - (x + PLAN_NODE_WIDTH),
      centerY + y,
      centerY - (y + STEP_HEIGHT),
    )
    const visible = Math.max(0, Math.min(1, margin / FADE_RANGE))
    opacity.set(id, visible)
    return {
      id,
      type: 'step',
      position: { x: centerX + x, y: centerY + y },
      width: PLAN_NODE_WIDTH,
      height: STEP_HEIGHT,
      style: { opacity: visible },
      data: { type, target, order, animated },
    }
  })
  const edges: StepEdge[] = FLOW.map(([source, target]) => ({
    id: `e-${source}-${target}`,
    source,
    target,
    type: 'step',
    data: {
      order: ORDER.get(source) ?? 0,
      opacity: Math.min(opacity.get(source) ?? 0, opacity.get(target) ?? 0),
      animated,
    },
  }))
  return { nodes, edges }
}

/**
 * 로그인 화면 배경: 예시 실행계획을 SQL 분석 화면과 같은 노드 카드(`PlanNodeCard`)와 선으로 화면 전체에 깐다.
 * 평소에는 바탕색 막을 덮어 흐리고 색 없이 보이고, 커서 주변만 막이 걷혀 또렷해진다.
 * 왼쪽 끝에서 오른쪽 끝까지 노드와 선이 차례로 한 번씩 강조되고, 잠시 쉰 뒤 되풀이한다.
 * 화면이 좁아지면 가장자리의 노드부터 흐려져 사라진다. 잘린 채로 보이는 노드는 없다.
 * 움직임 줄이기를 켠 사용자에게는 강조가 없고, 걷히는 자리가 커서를 바로 따라간다.
 * 꾸밈용이라 조작과 스크린리더에서 뺀다.
 */
export function LoginArt() {
  const still = useReducedMotion() ?? false
  const frameRef = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const flow = useMemo(() => buildFlow(frame.width, frame.height, !still), [frame, still])

  useLayoutEffect(() => {
    const element = frameRef.current
    if (!element) return
    const observer = new ResizeObserver(() =>
      setFrame({ width: element.clientWidth, height: element.clientHeight }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const pointerX = useMotionValue(0)
  const pointerY = useMotionValue(0)
  const radius = useMotionValue(0)
  const follow = still ? { duration: 0 } : { stiffness: 140, damping: 22, mass: 0.6 }
  const x = useSpring(pointerX, follow)
  const y = useSpring(pointerY, follow)
  const size = useSpring(radius, still ? { duration: 0 } : { stiffness: 120, damping: 24 })
  const mask = useMotionTemplate`radial-gradient(circle ${size}px at ${x}px ${y}px, transparent 0%, transparent 35%, black 100%)`

  useEffect(() => {
    function move(event: PointerEvent) {
      // 화면 밖에서 처음 들어올 때는 멀리서 날아오지 않게 바로 그 자리에서 열린다
      if (radius.get() === 0) {
        x.jump(event.clientX)
        y.jump(event.clientY)
      }
      pointerX.set(event.clientX)
      pointerY.set(event.clientY)
      radius.set(LENS_RADIUS)
    }
    const leave = () => radius.set(0)
    window.addEventListener('pointermove', move)
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [pointerX, pointerY, radius, x, y])

  return (
    <div
      ref={frameRef}
      aria-hidden
      inert
      className="pointer-events-none absolute inset-0 select-none"
    >
      {frame.width > 0 && (
        <ReactFlowProvider>
          <ReactFlow
            nodes={flow.nodes}
            edges={flow.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            // 노드 자리를 화면 좌표로 직접 잡으므로 확대나 이동 없이 그대로 그린다
            viewport={{ x: 0, y: 0, zoom: 1 }}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            panOnDrag={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
            proOptions={{ hideAttribution: true }}
          />
        </ReactFlowProvider>
      )}
      <motion.div
        className="absolute inset-0 bg-result-canvas/70 backdrop-grayscale"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      />
    </div>
  )
}
