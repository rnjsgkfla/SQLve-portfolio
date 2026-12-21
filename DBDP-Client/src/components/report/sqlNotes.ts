import type { ReportDetail } from '@/api/report'
import { formatSqlForDisplay } from '@/lib/sqlDisplay'

import { originalSql } from './reportFormat'
import { alignDiff, type DiffRow } from './sqlDiff'

/**
 * 후보 있음: 마주 보게 늘어놓은 줄과 변경 이유. 스키마에는 후보당 이유가 하나(`candidate.reason`)라
 * 줄마다 나누지 않고 SQL 위에 한 번 적는다(#217).
 */
export function compareSql(detail: ReportDetail) {
  const { report } = detail
  const candidate = report.rewrite.candidate
  if (!candidate) return null
  const rows = alignDiff(
    formatSqlForDisplay(originalSql(report)),
    formatSqlForDisplay(candidate.sql),
  )
  return {
    rows,
    /** 오른쪽 열 이름. 후보가 여러 개면 보고 있는 후보 (후보 B …) */
    label: detail.viewing?.label ?? '후보 A',
    reason: candidate.reason || null,
    removed: rows.filter((row) => row.left?.kind === 'removed').length,
    added: rows.filter((row) => row.right?.kind === 'added').length,
  }
}

/** 후보 없음: 현재 SQL의 줄. 병목은 실행계획 노드 기준이라 SQL 줄에 칠하지 않는다 */
export function plainSql({ report }: ReportDetail): DiffRow[] {
  return formatSqlForDisplay(originalSql(report))
    .split('\n')
    .map((text, index) => ({ left: { text, kind: 'same', no: index + 1 }, right: null }))
}
