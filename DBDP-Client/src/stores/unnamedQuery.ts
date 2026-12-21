/**
 * 이름 없이 분석한 쿼리에 붙이는 이름: `261210_1`, `261210_2`… (금일 날짜 `YYMMDD` + 순번).
 *
 * 전에는 `이름 없는 쿼리 01`이었는데, 날짜가 들어 있지 않아 목록에 쌓이면 서로 구분이 되지 않았다.
 * 실제로 배포 환경에 `이름 없는 쿼리 01`이 날짜만 다른 채로 여러 건 남아 있다.
 *
 * 순번은 **같은 날 안에서만** 이어지고 날짜가 바뀌면 1부터 다시 센다. 새로고침해도 이어지도록
 * 브라우저에 적어 두지만, 브라우저마다 따로 세므로 사람이 다르면 같은 이름이 나올 수 있다.
 * 보고서를 가리키는 진짜 식별자는 백엔드가 붙이는 보고서 번호(`RPT-1210-003`)다.
 */

const STORAGE_KEY = 'sqlve.unnamedQuery'

/** 금일 날짜 `YYMMDD`. 보고서 시각 표시와 같은 한국 시간 기준이다 */
export function queryDate(now: Date = new Date()) {
  // sv-SE 로캘은 `YYYY-MM-DD` 형식으로 나온다
  const [year, month, day] = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).split('-')
  return `${year.slice(2)}${month}${day}`
}

interface Counter {
  date: string
  count: number
}

/** 사생활 보호 모드나 저장 공간을 막은 브라우저에서는 읽기·쓰기가 모두 실패할 수 있다 */
function read(): Counter | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (saved === null || typeof saved !== 'object') return null
    const { date, count } = saved as Partial<Counter>
    return typeof date === 'string' && typeof count === 'number' ? { date, count } : null
  } catch {
    return null
  }
}

function write(counter: Counter) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(counter))
  } catch {
    // 저장하지 못해도 이름은 붙인다. 다음 분석이 같은 번호를 쓸 뿐이다
  }
}

/** 다음 이름을 만들고 순번을 하나 올린다 */
export function nextUnnamedName(now: Date = new Date()) {
  const date = queryDate(now)
  const saved = read()
  const count = saved?.date === date ? saved.count + 1 : 1
  write({ date, count })
  return `${date}_${count}`
}
