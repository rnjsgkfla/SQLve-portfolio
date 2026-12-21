import type { ErdMap, ErdTable } from '@/api/types'
import type { SchemaSnapshot, TableSummary } from '@/hooks/useSchema'
import type { TableDetail } from '@/hooks/useTableDetail'

export interface SchemaMergeResult {
  map: ErdMap
  /** 스키마 요약에 없어서 기존 값을 그대로 둔 테이블 (수집 뒤에 생긴 테이블 등) */
  missingInSchema: string[]
  /** 스키마에는 있지만 맵에 없는 테이블. 등록 쿼리에 나오지 않아 맵에서 뺀 테이블은 뺀다 */
  notInMap: string[]
}

/**
 * ERD 맵에 실제 스키마 값을 덮어쓴다. 부수 효과 없는 순수 함수다.
 *
 * 맵의 병목 지표(슬로우 쿼리 수, 조인 오차, 패턴, 관련 쿼리, shared_buffers 대비 크기, 팩트·차원)는
 * 스키마 API에 없어서 그대로 둔다. 스키마 API가 주는 값만 바꾼다.
 *
 * | 바꾸는 값     | 출처                    |
 * | ------------- | ----------------------- |
 * | 행 수         | `rowEstimate`           |
 * | 크기          | `totalBytes`            |
 * | 마지막 ANALYZE | `lastAnalyzedAt`        |
 *
 * 두 데이터는 **테이블 이름**으로 맞춘다. 한쪽에만 있는 테이블은 이렇게 다룬다.
 *
 * - 맵에만 있는 테이블: 기존 값을 그대로 두고 `missingInSchema`로 알린다. 스키마를 수집한 뒤에
 *   테이블이 생겼을 수 있어서, 비우기보다 이전 값을 보여 주는 쪽이 낫다.
 * - 스키마에만 있는 테이블: 맵은 등록 쿼리에 나온 테이블만 그리므로 새로 추가하지 않고
 *   `notInMap`으로만 알린다. 맵이 이미 "맵에서 뺀 테이블"로 밝힌 것(`hiddenTables`)은 뺀다.
 *
 * 스냅샷이 null이면(아직 수집 안 함) 맵을 그대로 돌려준다.
 *
 * 주의: 백엔드는 대상 DB가 하나로 고정이라 스키마 API에 `databaseId`가 없다. 여러 DB를 지원하게
 * 되면 고른 DB와 스냅샷이 같은 DB인지 확인해야 한다 (TODO(팀 확인): 백엔드 여러 DB 지원 계획).
 */
export function mergeSchemaIntoErdMap(
  map: ErdMap,
  snapshot: SchemaSnapshot | null | undefined,
): SchemaMergeResult {
  if (!snapshot?.tables) return { map, missingInSchema: [], notInMap: [] }

  const byName = new Map(snapshot.tables.map((table) => [table.name, table]))
  const missingInSchema: string[] = []

  const nodes = map.nodes.map((node) => {
    const summary = byName.get(node.id)
    if (!summary) {
      missingInSchema.push(node.id)
      return node
    }
    return {
      ...node,
      // ANALYZE 전이면 행 수를 모른다 (화면은 `행 수 모름`으로 표시)
      rows: summary.rowEstimate ?? null,
      bytes: summary.totalBytes ?? node.bytes,
      lastAnalyze: summary.lastAnalyzedAt ?? null,
    }
  })

  const mapNames = new Set(map.nodes.map((node) => node.id))
  const hidden = new Set(map.hiddenTables)
  const notInMap = snapshot.tables
    .map((table) => table.name)
    .filter((name): name is string => !!name && !mapNames.has(name) && !hidden.has(name))

  return { map: { ...map, nodes }, missingInSchema, notInMap }
}

/** 쿼리 지표가 없는 빈 맵. 등록 쿼리가 없는 DB도 스키마만으로 ERD를 그릴 때 바탕으로 쓴다 */
export function emptyErdMap(database: string): ErdMap {
  return {
    database,
    // 슬로우 쿼리가 없으므로 기준값은 화면 문구에만 쓰인다
    slowThresholdMs: 1000,
    registeredQueries: 0,
    slowQueries: 0,
    edgeLegend: { high: 1, mid: 1 },
    nodes: [],
    edges: [],
    hiddenTables: [],
  }
}

/** 쿼리에 나오지 않은 테이블 노드. 쿼리 지표는 모두 0이다 */
function schemaOnlyTable(
  name: string,
  summary: TableSummary | undefined,
  detail: TableDetail | undefined,
): ErdTable {
  // 다른 테이블을 둘 이상 가리키면 사건이 쌓이는 팩트로 본다 (배치에만 쓴다)
  const parents = new Set((detail?.foreignKeys ?? []).map((fk) => fk.refTable))
  return {
    id: name,
    rows: summary?.rowEstimate ?? null,
    bytes: summary?.totalBytes ?? 0,
    memoryRatio: 0,
    role: parents.size >= 2 ? 'fact' : 'dimension',
    registeredQueries: 0,
    slowQueries: 0,
    timeoutQueries: 0,
    slowTimeSec: 0,
    slowTimeShare: 0,
    lastAnalyze: summary?.lastAnalyzedAt ?? null,
    deadTupleRatio: 0,
    patterns: [],
    relatedSlowQueries: [],
  }
}

/**
 * ERD 맵에 스키마의 **모든 테이블과 FK**를 채운다 (2026-12-08, 화면 목적이 "DBA가 ERD를 빠르게
 * 파악"으로 바뀜). 쿼리에서 만든 맵은 등록 쿼리가 읽은 테이블과 조인만 있어서, 쿼리에 안 나온
 * 테이블과 그 FK가 빠진다.
 *
 * - 맵에 없는 스키마 테이블을 쿼리 지표 0인 노드로 더한다
 * - 테이블 상세의 FK 중 맵에 아직 선이 없는 두 테이블 사이에 FK 선을 더한다 (쿼리 지표 0)
 * - 쿼리 지표(슬로우 비율 색, 오차 라벨, 관련 슬로우 쿼리)는 맵에 있던 그대로 둔다
 *
 * FK는 테이블 상세(`details`)에만 있어서, 상세를 못 받은 테이블의 FK는 그리지 못한다.
 */
export function withSchemaTables(
  map: ErdMap,
  snapshot: SchemaSnapshot | null | undefined,
  details: Map<string, TableDetail>,
): ErdMap {
  if (!snapshot?.tables) return map
  const summaries = new Map(snapshot.tables.map((table) => [table.name, table]))
  const drawn = new Set(map.nodes.map((node) => node.id))
  const added = snapshot.tables
    .map((table) => table.name)
    .filter((name): name is string => !!name && !drawn.has(name))
    .map((name) => schemaOnlyTable(name, summaries.get(name), details.get(name)))
  const nodes = [...map.nodes, ...added]
  const ids = new Set(nodes.map((node) => node.id))

  const pair = (a: string, b: string) => [a, b].sort().join('\u0000')
  const linked = new Set(map.edges.map((edge) => pair(edge.source, edge.target)))
  const edges = [...map.edges]
  for (const node of nodes) {
    for (const fk of details.get(node.id)?.foreignKeys ?? []) {
      const parent = fk.refTable
      if (!parent || parent === node.id || !ids.has(parent)) continue
      const key = pair(node.id, parent)
      if (linked.has(key)) continue
      linked.add(key)
      edges.push({
        source: node.id,
        target: parent,
        fk: true,
        fkColumns: [`${node.id}(${(fk.columns ?? []).join(', ')})→${parent}`],
        joinQueries: 0,
        slowJoinQueries: 0,
        maxQError: 1,
        worst: null,
        conditions: [],
      })
    }
  }

  return { ...map, nodes, edges, hiddenTables: map.hiddenTables.filter((name) => !ids.has(name)) }
}
