/**
 * 쿼리문에서 대상 테이블 이름을 뽑는다. 못 찾으면 null.
 *
 * `/queries/top` 응답에는 테이블 칸이 없어서 화면이 직접 뽑는다. 쿼리는 한 줄로 줄어 있고
 * 상수는 `$n`으로 바뀐 정규화 문장이라, 이름만 찾으면 되는 이 용도에는 충분하다.
 *
 * **첫 테이블 하나만 본다.** 조인이 걸린 쿼리는 테이블이 여럿이지만, 표의 한 칸에 다 적으면
 * 읽을 수 없고 "어느 테이블 쿼리인지" 가늠하는 데에는 기준 테이블이면 된다. 서브쿼리나
 * 괄호로 감싼 대상처럼 확실하지 않은 모양은 지어내지 않고 null로 둔다.
 *
 * 백엔드가 `TopQuery`에 테이블을 넣어 주면 이 함수를 지운다.
 */
export function tableOf(query: string): string | null {
  const match = query.match(TARGET)
  const name = match?.groups?.name
  if (!name) return null
  // 스키마를 붙여 쓴 이름(public.store_sales)은 뒷부분만 보여 준다. 따옴표는 떼고 보여 준다
  const last = name.startsWith('"') ? name : (name.split('.').at(-1) ?? name)
  return last.replaceAll('"', '') || null
}

/**
 * `FROM`·`JOIN`·`UPDATE`·`INSERT INTO`·`DELETE FROM` 바로 뒤의 이름.
 * 따옴표로 감싼 이름과 `스키마.테이블`을 함께 받고, `(`로 시작하는 서브쿼리는 맞지 않는다.
 */
const TARGET =
  /\b(?:from|join|update|into)\s+(?<name>"[^"]+"|[A-Za-z_][\w$]*(?:\.[A-Za-z_"][\w$"]*)?)/i
