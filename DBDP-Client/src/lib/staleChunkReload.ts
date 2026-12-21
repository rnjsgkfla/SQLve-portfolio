/**
 * 배포 뒤 예전 조각 파일을 못 불러올 때 한 번만 새로고침한다.
 *
 * 새 배포 이미지에는 그 빌드의 `/assets`만 있으므로, 배포 전에 열어 둔 탭에서 처음 여는
 * 지연 로딩 화면(SQL 편집기, 실행계획·ERD 배치의 elkjs)은 예전 파일 이름을 찾다가 404가 난다.
 * Vite는 이때 `vite:preloadError`를 보낸다(https://vite.dev/guide/build#load-error-handling).
 * 새로고침하면 새 `index.html`과 새 파일 이름을 받는다.
 *
 * 같은 탭에서 짧은 시간 안에 또 실패하면(서버 문제 등) 새로고침을 반복하지 않고 오류를 그대로 둔다.
 */
export const STALE_CHUNK_RELOAD_KEY = 'dbdp:stale-chunk-reload-at'
export const STALE_CHUNK_RELOAD_WINDOW_MS = 60_000

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

/** 새로고침했으면 true. 최근에 이미 새로고침했으면 false(오류를 그대로 둔다). */
export function reloadOnceForStaleChunk(
  storage: Storage,
  reload: () => void,
  now: number = Date.now(),
): boolean {
  const last = Number(storage.getItem(STALE_CHUNK_RELOAD_KEY))
  if (Number.isFinite(last) && last > 0 && now - last < STALE_CHUNK_RELOAD_WINDOW_MS) return false
  storage.setItem(STALE_CHUNK_RELOAD_KEY, String(now))
  reload()
  return true
}

/** 앱 시작 때 한 번 부른다. */
export function installStaleChunkReload(target: Window = window): void {
  target.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForStaleChunk(target.sessionStorage, () => target.location.reload())) {
      event.preventDefault() // 새로고침하므로 오류를 던지지 않는다
    }
  })
}
