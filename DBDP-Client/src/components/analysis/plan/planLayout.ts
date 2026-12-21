import type { PlanNode } from '@/api/types'

/** 노드 크기 (와이어프레임 v7 실행계획 노드) */
export const PLAN_NODE_WIDTH = 108
export const PLAN_NODE_HEIGHT = 84

export type PlanPositions = Record<string, { x: number; y: number }>

/** dagre로 루트를 왼쪽에 두고 자식을 오른쪽으로 배치한다. */
export async function layoutPlan(nodes: PlanNode[]): Promise<PlanPositions> {
  const { default: dagre } = await import('@dagrejs/dagre')
  const graph = new dagre.graphlib.Graph()
    .setDefaultEdgeLabel(() => ({}))
    .setGraph({ rankdir: 'LR', ranksep: 24, nodesep: 28, marginx: 12, marginy: 20 })
  const ids = new Set(nodes.map((node) => node.id))
  for (const node of nodes) {
    graph.setNode(node.id, { width: PLAN_NODE_WIDTH, height: PLAN_NODE_HEIGHT })
  }
  for (const node of nodes) {
    if (node.parentId !== null && ids.has(node.parentId)) graph.setEdge(node.parentId, node.id)
  }
  dagre.layout(graph)
  return Object.fromEntries(
    nodes.map((node) => {
      const position = graph.node(node.id)
      return [
        node.id,
        { x: position.x - PLAN_NODE_WIDTH / 2, y: position.y - PLAN_NODE_HEIGHT / 2 },
      ]
    }),
  )
}

/** 병목 노드: 우선 확인 순서가 가장 빠른 노드. 병목 표시가 없으면 자기 시간이 가장 긴 노드 */
export function primaryNode(nodes: PlanNode[]): PlanNode | null {
  if (nodes.length === 0) return null
  const flagged = nodes.filter((node) => node.priority !== null)
  if (flagged.length > 0) {
    return flagged.reduce((a, b) => (a.priority! <= b.priority! ? a : b))
  }
  return nodes.reduce((a, b) => (a.selfTimeMs >= b.selfTimeMs ? a : b))
}
