/**
 * Monaco의 PostgreSQL 언어 정의. 타입 파일이 없어 쓰는 목록만 적어 둔다.
 * `monaco-editor` package.json의 `"./*"` exports로 `esm/vs/languages/definitions/pgsql/pgsql.js`를 가리킨다.
 */
declare module 'monaco-editor/languages/definitions/pgsql/pgsql' {
  export const language: {
    keywords: string[]
    operators: string[]
    builtinFunctions: string[]
    builtinVariables: string[]
  }
}
