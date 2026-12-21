import type {
  ConnectionInput,
  ConnectionRequest,
  DatabaseConnectionStatus,
  DatabaseEngine,
  DatabaseSummary,
  ServiceSummary,
} from './types'

/**
 * 접속 테스트 상태 → 화면 말.
 * `UNKNOWN`(아직 테스트 안 함)은 "끊김"이 아니라 "모름"이라 그대로 넘긴다.
 */
const STATUS: Record<string, DatabaseConnectionStatus> = {
  OK: 'CONNECTED',
  FAILED: 'DISCONNECTED',
  UNKNOWN: 'UNKNOWN',
}

/**
 * 고를 수 있는 DB인지. **접속 테스트가 실패한 연결(`DISCONNECTED`)만 막는다.**
 *
 * 등록 직후 연결은 `UNKNOWN`이다. 등록 전에 접속 테스트를 통과해야 저장할 수 있지만,
 * 그 테스트는 저장하지 않는 테스트(`POST /api/connections/test`)라 연결 행의 상태로 남지
 * 않기 때문이다. `UNKNOWN`까지 막으면 **방금 등록한 연결을 바로 쓸 수 없다.**
 *
 * 카드·헤더 선택·주소(`?db=`) 확인이 모두 이 함수를 쓴다. 따로 판단하면 카드는 눌리는데
 * 화면은 넘어가지 않는 식으로 어긋난다.
 */
export function isSelectableDatabase(status: DatabaseConnectionStatus) {
  return status !== 'DISCONNECTED'
}

/**
 * `GET /api/services`의 서비스 하나를 선택 화면의 카드(`DatabaseSummary`)로 바꾼다.
 *
 * 서비스 하나는 스테이징·운영 연결 한 쌍이다(DBDP-Server#183). 카드 숫자는 서버가 분석
 * 연결(스테이징) 기준으로 이미 최상위에 모아 준다.
 *
 * 생성 타입은 모든 필드가 선택(optional)이라 여기서 한 번만 메운다. **수집·측정 전을 뜻하는
 * null은 null로 남긴다.** 0으로 바꾸면 "테이블이 없다 / 개선할 게 없다"로 읽히지만 실제로는
 * "아직 모른다"다.
 */
export function toDatabaseSummary(summary: ServiceSummary): DatabaseSummary {
  const staging = toRoleStatus(summary.staging)
  const production = toRoleStatus(summary.production)
  const connectionIds = [
    summary.connectionId,
    summary.monitoringConnectionId,
    summary.staging?.connectionId,
    summary.production?.connectionId,
  ].filter((id): id is string => Boolean(id))
  return {
    id: summary.serviceId ?? summary.connectionId ?? '',
    connectionId: summary.connectionId ?? '',
    monitoringConnectionId: summary.monitoringConnectionId ?? summary.connectionId ?? '',
    connectionIds: [...new Set(connectionIds)],
    name: summary.name ?? '',
    serviceName: summary.staging?.database ?? summary.production?.database ?? '',
    description: summary.description ?? '',
    engine: (summary.engine as DatabaseEngine | undefined) ?? 'POSTGRESQL',
    engineVersion: summary.engineVersion ?? null,
    status: combineStatus(staging, production),
    staging,
    production,
    recentlyUsed: summary.recentlyUsed ?? false,
    tableCount: summary.tableCount ?? null,
    size: formatBytes(summary.totalBytes),
    slowQueryCount: summary.issueQueryCount ?? null,
    measuredAt: toDateOnly(summary.lastMeasuredAt),
  }
}

function toRoleStatus(
  connection: ServiceSummary['staging'] | null | undefined,
): DatabaseConnectionStatus | null {
  if (!connection) return null
  return STATUS[connection.status ?? ''] ?? 'UNKNOWN'
}

/**
 * 카드에 보일 상태 하나. 하나라도 끊기면 끊김(고를 수 없음), 있는 연결이 모두 연결됨이면 연결됨,
 * 그 밖은 모름. 예전에 한 건만 등록한 서비스는 있는 연결만 본다.
 */
function combineStatus(...roles: (DatabaseConnectionStatus | null)[]): DatabaseConnectionStatus {
  const present = roles.filter((role): role is DatabaseConnectionStatus => role !== null)
  if (present.length === 0) return 'UNKNOWN'
  if (present.includes('DISCONNECTED')) return 'DISCONNECTED'
  return present.every((role) => role === 'CONNECTED') ? 'CONNECTED' : 'UNKNOWN'
}

/**
 * 목록에서 id에 맞는 서비스를 찾는다. 서비스 id가 아니어도 그 서비스의 연결 id면 찾는다.
 * 서비스 단위로 바뀌기 전에 저장해 둔 선택값(연결 id)이나 분석 기록의 연결 id가 그런 경우다.
 */
export function findDatabase<T extends Pick<DatabaseSummary, 'id' | 'connectionIds'>>(
  items: readonly T[] | undefined,
  id: string | null | undefined,
): T | undefined {
  if (!items || !id) return undefined
  return (
    items.find((item) => item.id === id) ?? items.find((item) => item.connectionIds.includes(id))
  )
}

/** 크기를 사람이 읽는 문자열로 (`2254857830` → `2.1 GB`). 수집 전이면 null */
function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes == null) return null
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

/** 카드가 날짜만 보여 주므로 `2026-11-24T09:00:00+09:00` → `2026-11-24` */
function toDateOnly(at: string | null | undefined): string | null {
  if (!at) return null
  const parsed = new Date(at)
  if (Number.isNaN(parsed.getTime())) return null
  // 보는 사람의 시간대 기준 날짜. 측정 시각이 자정 근처면 UTC 기준과 하루 차이가 난다
  const [date] = parsed.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).split(' ')
  return date
}

/**
 * 등록 다이얼로그의 입력값을 요청 본문으로 바꾼다.
 *
 * 필드 이름이 모두 같아서 지금은 그대로 넘기는 것과 다름없지만, 폼 타입(`ConnectionInput`)과
 * 생성 타입(`ConnectionRequest`)이 갈라질 때 고칠 자리를 하나로 두려고 함수로 둔다.
 * `sslMode`는 **대문자**여야 한다(소문자로 보내면 400).
 */
export function toConnectionRequest(input: ConnectionInput): ConnectionRequest {
  return {
    name: input.name,
    host: input.host,
    port: input.port,
    database: input.database,
    username: input.username,
    password: input.password,
    sslMode: input.sslMode,
    environment: input.environment,
    description: input.description,
    // 비우면 보내지 않는다(이 연결만의 범위)
    ...(input.dbKey ? { dbKey: input.dbKey } : {}),
  }
}
