interface ImportMetaEnv {
  readonly VITE_API_PROXY_TARGET?: string
  readonly VITE_ENABLE_MSW?: 'true' | 'false'
  /** 시연용 배포 빌드에서 목 켜기 (백엔드에 없는 API만). Dockerfile 빌드 인자로 넣는다 */
  readonly VITE_DEMO_MOCK?: 'true' | 'false'
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
