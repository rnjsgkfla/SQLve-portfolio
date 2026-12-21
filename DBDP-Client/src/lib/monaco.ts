import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

/**
 * Monaco 에디터 설정. Monaco를 쓰는 컴포넌트에서 이 모듈을 import한다.
 *
 * - @monaco-editor/react는 기본으로 CDN에서 Monaco를 받으므로, 설치된 monaco-editor를 쓰도록 바꾼다.
 * - SQL 하이라이트만 쓰므로 언어별 worker 없이 기본 editor worker만 둔다.
 */
globalThis.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
}

/** SQL 에디터 색 (글자는 와이어프레임 v5, 현재 줄은 v7). 줄 번호 칸의 회색은 SqlEditor가 칠한다 */
monaco.editor.defineTheme('sqlve', {
  base: 'vs',
  inherit: true,
  // 기본 vs 테마에 언어별(.sql 등) 규칙이 있어 pgsql 토큰 이름(.sql 접미사)까지 적는다
  // 키워드 색은 포인트 컬러(--brand)다. Monaco는 CSS 변수를 못 읽어 값을 적는다. 포인트 컬러를 바꾸면 함께 바꾼다 (#193)
  rules: [
    { token: 'keyword.sql', foreground: '336791', fontStyle: 'bold' },
    { token: 'predefined.sql', foreground: '336791', fontStyle: 'bold' },
    { token: 'operator.sql', foreground: '336791', fontStyle: 'bold' },
    { token: 'string.sql', foreground: '6b7685' },
    { token: 'comment.sql', foreground: '8a93a0', fontStyle: 'italic' },
    { token: 'comment.quote.sql', foreground: '8a93a0', fontStyle: 'italic' },
    { token: 'number.sql', foreground: '0d1117' },
    { token: 'identifier.sql', foreground: '0d1117' },
    { token: 'delimiter.sql', foreground: '0d1117' },
    { token: 'delimiter.parenthesis.sql', foreground: '0d1117' },
  ],
  colors: {
    'editor.foreground': '#0d1117',
    'editor.background': '#ffffff',
    'editor.lineHighlightBackground': '#eef3f8',
    'editor.lineHighlightBorder': '#00000000',
    'editorLineNumber.foreground': '#b3bac4',
    'editorLineNumber.activeForeground': '#5b6472',
    'editorCursor.foreground': '#0d1117',
    'editorError.foreground': '#dc2626',
    'editor.placeholder.foreground': '#8a93a0',
    // 괄호는 일반 글자색 (와이어프레임에 괄호 색 구분 없음)
    'editorBracketHighlight.foreground1': '#0d1117',
    'editorBracketHighlight.foreground2': '#0d1117',
    'editorBracketHighlight.foreground3': '#0d1117',
  },
})

loader.config({ monaco })

export { monaco }
