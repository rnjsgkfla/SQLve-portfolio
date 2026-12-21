import { useCallback } from 'react'
import { useQueries, type UseQueryResult } from '@tanstack/react-query'

import { useSchemaConnectionId } from './useDatabases'
import { type TableDetail, tableDetailQuery } from './useTableDetail'

/**
 * 맵에 그리는 테이블들의 상세를 한꺼번에 받아 둔다. ERD 맵의 4차(컬럼)에서 쓴다.
 *
 * 상세는 테이블마다 따로 받아야 해서(`GET /api/schema/tables/{name}`) 확대한 다음에 받으면
 * 컬럼이 한 박자 늦게 떠오른다. 맵을 여는 동안 미리 받아 두면 확대가 끊기지 않는다.
 * 스키마의 모든 테이블에 요청하므로 큰 DB에서는 요청 수가 늘어난다. 일괄 조회 API는 후속 과제다.
 * `useTableDetail`과 쿼리 키가 같아
 * 오른쪽 패널이 이미 받아 둔 테이블은 다시 받지 않는다.
 *
 * 실패한 테이블은 그냥 빠진다. 컬럼은 더 보여 주면 좋은 정보라, 못 받았다고 맵을 막지 않는다.
 *
 * `settled`는 모든 테이블의 응답이 끝났는지다(성공·실패 모두). 맵은 컬럼 수만큼 테이블
 * 자리를 미리 비워 두므로, 다 받기 전에 배치하면 상세가 하나씩 도착할 때마다 테이블이
 * 움직인다. 그래서 응답이 끝날 때까지 기다리되, 맵의 대기 한도를 넘으면 받은 상세만으로 배치한다.
 */
export function useTableDetails(databaseId: string | null, names: string[]) {
  // 고른 DB는 서비스 id다. 스키마 API는 연결 id만 받아 분석 연결(스테이징)로 바꾼다 (#183)
  const connectionId = useSchemaConnectionId(databaseId)
  const combine = useCallback(
    (results: UseQueryResult<TableDetail | null>[]) => {
      const byName = new Map<string, TableDetail>()
      results.forEach((result, index) => {
        if (result.data) byName.set(names[index], result.data)
      })
      return { byName, settled: results.every((result) => !result.isPending) }
    },
    [names],
  )
  return useQueries({
    queries: names.map((name) => ({
      ...tableDetailQuery(connectionId, name),
      // 맵을 여닫을 때마다 다시 받지 않도록 넉넉히 둔다. 스키마는 수집할 때만 바뀐다
      staleTime: 10 * 60 * 1000,
    })),
    combine,
  })
}
