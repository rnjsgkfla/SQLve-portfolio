import { INTRO_FEATURES } from '../introContent'
import { FeatureSection } from './featureSection'

/** 기능 네 구간. 첫 화면의 `기능 살펴보기`가 `#features`로 내려온다 */
export function FeatureList() {
  return (
    <div id="features" className="scroll-mt-16">
      {INTRO_FEATURES.map((feature, i) => (
        <FeatureSection key={feature.id} feature={feature} index={i} reverse={i % 2 === 1} />
      ))}
    </div>
  )
}
