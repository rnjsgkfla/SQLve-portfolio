export interface TreemapRect<T> {
  item: T
  /** 위치와 크기 (전체를 1로 본 비율) */
  x: number
  y: number
  width: number
  height: number
}

/**
 * 면적이 값에 비례하는 사각형 배치 (squarified). 되도록 정사각형에 가깝게 나눈다.
 * `aspect`는 그릴 자리의 가로 ÷ 세로다. 값이 0 이하인 항목은 뺀다.
 */
export function layoutTreemap<T>(
  items: T[],
  valueOf: (item: T) => number,
  aspect: number,
): TreemapRect<T>[] {
  const sorted = items.filter((item) => valueOf(item) > 0).sort((a, b) => valueOf(b) - valueOf(a))
  const total = sorted.reduce((sum, item) => sum + valueOf(item), 0)
  if (total === 0) return []

  // 가로 aspect, 세로 1인 판에서 배치한 뒤 가로를 비율로 되돌린다
  const areas = sorted.map((item) => (valueOf(item) / total) * aspect)
  const result: TreemapRect<T>[] = []
  let x = 0
  let y = 0
  let width = aspect
  let height = 1
  let index = 0

  while (index < sorted.length) {
    const side = Math.min(width, height)
    let count = 1
    let sum = areas[index]
    let worst = ratio(areas.slice(index, index + 1), sum, side)
    while (index + count < sorted.length) {
      const nextSum = sum + areas[index + count]
      const next = ratio(areas.slice(index, index + count + 1), nextSum, side)
      if (next > worst) break
      worst = next
      sum = nextSum
      count += 1
    }

    const thickness = sum / side
    let offset = 0
    for (let step = 0; step < count; step += 1) {
      const length = areas[index + step] / thickness
      const rect =
        width >= height
          ? { x, y: y + offset, width: thickness, height: length }
          : { x: x + offset, y, width: length, height: thickness }
      result.push({
        item: sorted[index + step],
        x: rect.x / aspect,
        y: rect.y,
        width: rect.width / aspect,
        height: rect.height,
      })
      offset += length
    }
    if (width >= height) {
      x += thickness
      width -= thickness
    } else {
      y += thickness
      height -= thickness
    }
    index += count
  }
  return result
}

/** 한 줄에서 가장 길쭉한 칸의 가로세로 비 */
function ratio(areas: number[], sum: number, side: number) {
  const thickness = sum / side
  return Math.max(
    ...areas.map((area) => {
      const length = area / thickness
      return Math.max(length / thickness, thickness / length)
    }),
  )
}
