import type { CurrentUser, MeResponse } from './types'

/**
 * 직무 코드 → 화면 표시 문구.
 * 백엔드 `MeResponse.role`은 `DBA` · `DEVELOPER` 둘이다(스펙 설명 기준).
 */
export const ROLE_LABELS: Record<string, string> = {
  DBA: 'DBA',
  DEVELOPER: '개발자',
}

/** 사용자 정보가 비어 있을 때 헤더에 보여 줄 문구 */
const UNKNOWN_NAME = '알 수 없음'

/**
 * 백엔드 응답(`MeResponse`)을 화면이 쓰는 모습(`CurrentUser`)으로 바꾼다.
 *
 * 생성 타입은 모든 필드가 선택(optional)이라 `user.name.slice(0, 1)`처럼 쓰는 화면이
 * 깨질 수 있다. 여기서 한 번만 메워, 화면에서는 비어 있는 경우를 다루지 않게 한다.
 *
 * 모르는 직무 코드는 코드 문자열을 그대로 보여 준다. 백엔드가 코드를 더했을 때
 * 빈칸이 되는 것보다 낫고, 표가 어긋난 것을 화면에서 바로 알 수 있다.
 */
export function toCurrentUser(me: MeResponse): CurrentUser {
  const roleCode = me.role ?? ''
  return {
    name: me.name ?? UNKNOWN_NAME,
    role: ROLE_LABELS[roleCode] ?? roleCode,
    roleCode,
    employeeNo: me.employeeNo ?? '',
    profileImageUrl: me.profileImageUrl ?? null,
  }
}
