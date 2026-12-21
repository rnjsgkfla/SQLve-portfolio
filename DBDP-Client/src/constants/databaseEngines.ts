import type { DatabaseEngine } from '@/api/types'

/** 화면에 보여 줄 DB 엔진 이름 */
export const DATABASE_ENGINE_LABELS: Record<DatabaseEngine, string> = {
  POSTGRESQL: 'PostgreSQL',
  MYSQL: 'MySQL',
  MARIADB: 'MariaDB',
}

/**
 * `PostgreSQL 18`처럼 엔진과 버전을 붙여 쓴다.
 *
 * 버전은 **접속 테스트 전이면 null**이다(`ServiceSummary.engineVersion`). 그대로 넣으면
 * 화면에 `PostgreSQL null`이 보이므로, 값이 있을 때만 붙인다.
 */
export function formatEngine(engine: DatabaseEngine, version: string | null) {
  const label = DATABASE_ENGINE_LABELS[engine]
  return version ? `${label} ${version}` : label
}
