type Listener = () => void

const listeners = new Set<Listener>()

/**
 * 세션이 끊겼다는 알림(401)을 받는다. 반환한 함수를 부르면 해제된다.
 *
 * 받는 쪽은 `RequireAuth`다. 여기서 화면을 직접 옮기지 않는 이유는 두 가지다.
 * - API 계층이 라우터·QueryClient를 알게 되면 `router.tsx`와 서로를 import하게 된다.
 * - 알림을 받아 `currentUser` 캐시를 비우면 `RequireAuth`가 그걸 보고 로그인으로 보낸다.
 *   보호 화면에 있을 때만 옮겨지므로, 로그인 화면에서 되돌림이 반복되지 않는다.
 */
export function onUnauthorized(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 401을 받은 요청의 경로를 넘겨 부른다 (`src/api/client.ts`, `src/api/request.ts`).
 *
 * 인증 API(`/api/auth/*`)의 401은 세션이 끊긴 게 아니라 그 요청 자체의 결과라서 알리지 않는다.
 * 로그인 실패는 폼이 문구로 보여 주고(`useLogin`), `GET /api/auth/me`의 401은
 * "아직 로그인하지 않음"이라 `useCurrentUser`가 null로 다룬다.
 */
export function notifyUnauthorized(url: string) {
  if (pathOf(url).startsWith('/api/auth/')) return
  // 해제 중에 목록이 바뀌어도 안전하도록 복사해서 돈다
  for (const listener of [...listeners]) listener()
}

/** 절대 주소든 상대 경로든 경로만 뽑는다. 주소를 읽을 수 없으면 원래 값을 그대로 본다 */
function pathOf(url: string) {
  try {
    return new URL(url, globalThis.location.origin).pathname
  } catch {
    return url
  }
}
