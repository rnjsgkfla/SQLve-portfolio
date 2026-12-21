/**
 * 소개 페이지에서 차례로 보여주는 기능. 실제 화면에 있는 기능만 넣는다.
 * 장면(그림)은 `feature/scenes/introScene.tsx`에서 `id`로 고른다.
 */
export const INTRO_FEATURES = [
  {
    id: 'monitor',
    label: '모니터링',
    title: '이상이 생기면\n바로 알려줘요',
    description:
      '대시보드에서 응답 시간과 락 대기를 실시간으로 지켜봐요.\n이상이 보이면 모니터링 에이전트가 장애를 감지해 DBA에게 알림을 보내요.',
    points: [
      'DB 지도에서 테이블마다 슬로우 비율과 락을 한눈에 봐요',
      '느린 쿼리는 버튼 하나로 SQL 분석에 넘겨요',
    ],
  },
  {
    id: 'analyze',
    label: 'SQL 분석',
    title: 'SQL 쿼리의\n병목을 발견해요',
    description:
      '작성 의도와 함께 SQL 쿼리를 넣으면\n실행계획과 튜닝 사례를 기반으로 병목 원인을 찾아요.',
    points: [
      '예상 실행계획과 실측 실행계획을 나눠서 보여줘요',
      '실행계획 노드를 시간 비중에 따라 색으로 구분해 한눈에 보여줘요',
    ],
  },
  {
    id: 'verify',
    label: '개선안 검증',
    title: '개선안을 실행해 보고\n전후를 비교해요',
    description:
      'DBA가 승인한 튜닝 사례를 참고해 SQL을 다시 쓴 후보를 만들고,\n원본과 결과가 같은지와 실행 시간이 얼마나 줄었는지 확인해요.',
    points: [
      '후보마다 실행 시간과 단축률을 나란히 보여줘요',
      '원본과 결과가 같은지 검증해 믿을 수 있는 후보를 가려내요',
    ],
  },
  {
    id: 'report',
    label: '보고서',
    title: '보고서 하나로\n요청하고 결정해요',
    description:
      '병목 진단부터 검증 결과까지 보고서로 만들어요.\nDBA는 보고서를 근거로 바로 결정하고 튜닝할 수 있어요.',
    points: [
      '요청 전부터 DBA 결정까지 상태가 남아요',
      'DBA가 승인한 튜닝은 사례로 쌓여 다음 개선안에 쓰여요',
    ],
  },
] as const

export type IntroFeature = (typeof INTRO_FEATURES)[number]
export type IntroFeatureId = IntroFeature['id']

/** 첫 화면의 흐름 띠. 서비스가 SQL 하나를 처리하는 순서 */
export const INTRO_FLOW = ['SQL 입력', '병목 진단', '개선안 검증', 'DBA 결정'] as const

/** 역할별로 하는 일. 개발자는 분석과 1차 확인, DBA는 운영 반영 전 최종 판단 */
export const INTRO_ROLES = [
  {
    role: '개발자',
    summary: '개발 단계에서 직접 분석하고 1차로 확인해요',
    items: [
      'SQL과 작성 의도를 넣고 병목을 진단해요',
      '실행계획에서 오래 걸린 단계를 찾아요',
      '진단 근거와 개선안을 보고서로 DBA에게 보내요',
    ],
  },
  {
    role: 'DBA',
    summary: '운영 반영 전에 최종 판단만 내려요',
    items: [
      '진단 근거와 검증 결과가 담긴 보고서를 받아요',
      '장애가 감지되면 알림과 장애 진단 보고서를 받아요',
      '승인, 반려, 보류, 조치 불필요, 튜닝 시작 중에 결정을 남겨요',
    ],
  },
] as const

export const INTRO_COMPONENTS = [
  { name: 'Client', role: 'React' },
  { name: 'Server', role: 'Spring Boot' },
  { name: 'Agent', role: 'FastAPI' },
  { name: 'Tools', role: 'MCP' },
] as const
