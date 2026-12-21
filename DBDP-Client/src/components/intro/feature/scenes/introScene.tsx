import type { IntroFeatureId } from '../../introContent'
import { AnalyzeScene } from './analyzeScene'
import { MonitorScene } from './monitorScene'
import { ReportScene } from './reportScene'
import { VerifyScene } from './verifyScene'

/**
 * 소개 페이지의 기능 구간마다 그리는 장면. 실제 화면의 모양(대시보드, 실행계획 노드, 개선 후보 표, 보고서)을
 * 줄여서 다시 그린 것이고, 숫자는 모두 예시값이다. 꾸밈용이라 스크린리더에는 읽히지 않게 한다.
 *
 * 그려질 때 처음부터 한 번 재생된다. 부모가 구간이 화면에 들어온 뒤에 그린다.
 * 움직임 줄이기 설정이면 위치와 크기 변화는 끄고(MotionConfig) 끝난 장면을 보여 준다.
 */
export function IntroScene({ id }: { id: IntroFeatureId }) {
  return (
    <div
      aria-hidden
      className="w-full max-w-[520px] rounded-lg border border-result-line bg-white p-6 break-keep shadow-card [font-variant-ligatures:none]"
    >
      {id === 'monitor' && <MonitorScene />}
      {id === 'analyze' && <AnalyzeScene />}
      {id === 'verify' && <VerifyScene />}
      {id === 'report' && <ReportScene />}
    </div>
  )
}
