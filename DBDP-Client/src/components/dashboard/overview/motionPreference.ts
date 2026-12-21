/** 움직임을 보여도 되는지. 움직임 줄이기 설정을 켰거나 matchMedia가 없는 환경(jsdom)이면 false */
export function prefersMotion() {
  return typeof window.matchMedia === 'function'
    ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}
