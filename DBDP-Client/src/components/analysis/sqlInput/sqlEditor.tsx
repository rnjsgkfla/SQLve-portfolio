import Editor, { type OnMount } from '@monaco-editor/react'
import { useEffect, useRef } from 'react'

import { monaco } from '@/lib/monaco'

import type { SqlErrorMark } from './sqlCheck'

const MARKER_OWNER = 'sqlve-syntax'

interface SqlEditorProps {
  value: string
  onChange: (value: string) => void
  /**
   * 오류 위치. 있으면 그 부분에 빨간 밑줄을 긋는다.
   * 클라이언트 문법 검사(`checkSql`)와 서버 접수 오류(`toSqlErrorView`의 `mark`)가 같은 모양이라
   * 어느 쪽이든 그대로 넘긴다.
   */
  errorMark: SqlErrorMark | null
  /**
   * 오류에 딸린 설명(PostgreSQL HINT). 밑줄에 마우스를 올리면 메시지 아래에 함께 보인다.
   * 서버 오류에만 있다.
   */
  errorHint?: string | null
  /** ⌘ ↵ (Windows: Ctrl + Enter) */
  onRun: () => void
  /** 분석이 도는 동안, 상수를 가린 쿼리는 읽기만 한다 */
  readOnly?: boolean
  /** 읽기만 할 때 고치려 하면 보여 줄 이유 */
  readOnlyReason?: string
}

type EditorInstance = Parameters<OnMount>[0]

/** Monaco SQL 에디터. 문법 검사와 서버 접수 오류 위치에 밑줄을 긋는다. */
export function SqlEditor({
  value,
  onChange,
  errorMark,
  errorHint,
  onRun,
  readOnly = false,
  readOnlyReason = '분석이 끝나거나 취소한 뒤에 고칠 수 있습니다.',
}: SqlEditorProps) {
  const editorRef = useRef<EditorInstance | null>(null)
  // Monaco 명령은 마운트 때 한 번 등록하므로 최신 콜백을 ref로 넘긴다
  const onRunRef = useRef(onRun)
  useEffect(() => {
    onRunRef.current = onRun
  }, [onRun])

  const handleMount: OnMount = (editor) => {
    editorRef.current = editor
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => onRunRef.current())
    editor.focus()
  }

  useEffect(() => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model) return

    if (!errorMark) {
      monaco.editor.setModelMarkers(model, MARKER_OWNER, [])
      return
    }

    const start = model.getPositionAt(errorMark.position)
    const end = model.getPositionAt(errorMark.position + errorMark.length)
    monaco.editor.setModelMarkers(model, MARKER_OWNER, [
      {
        severity: monaco.MarkerSeverity.Error,
        // HINT는 줄을 띄워 메시지 아래에 붙인다 (마우스를 올렸을 때 한 덩어리로 읽히지 않게)
        message: errorHint ? `${errorMark.message}\n\nHINT: ${errorHint}` : errorMark.message,
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
      },
    ])
    editor.setPosition(start)
    editor.revealLineInCenterIfOutsideViewport(start.lineNumber)
    editor.focus()
  }, [errorMark, errorHint])

  return (
    <div
      className="relative min-h-0 flex-1 [&_.monaco-editor_.margin]:bg-[linear-gradient(to_right,var(--color-input-panel)_52px,var(--color-line)_52px,var(--color-line)_53px,white_53px)]!"
      data-testid="sql-editor"
    >
      <Editor
        language="pgsql"
        theme="sqlve"
        value={value}
        onChange={(next) => onChange(next ?? '')}
        onMount={handleMount}
        loading={null}
        options={{
          readOnly,
          readOnlyMessage: { value: readOnlyReason },
          placeholder: '-- SQL을 직접 작성하거나 붙여넣으세요.\n-- SELECT 문을 분석할 수 있습니다.',
          // 결과 화면의 SQL 코드 뷰어와 같은 글꼴을 쓴다 (index.css의 --font-mono)
          fontFamily:
            "'JetBrains Mono Variable', 'Pretendard Variable', ui-monospace, SFMono-Regular, Menlo, monospace",
          // 와이어프레임 v7: 13px / 줄 높이 21px, 첫 줄은 위에서 13px
          fontSize: 13,
          lineHeight: 21,
          padding: { top: 13, bottom: 13 },
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          renderLineHighlight: 'line',
          bracketPairColorization: { enabled: false },
          matchBrackets: 'never',
          // 줄 번호 칸(52px)과 글자 사이를 15px 띄운다. 회색 칸과 경계선은 아래 래퍼 클래스가 칠한다
          lineNumbersMinChars: 4,
          lineDecorationsWidth: 37,
          glyphMargin: false,
          folding: false,
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
          automaticLayout: true,
          tabSize: 2,
          wordWrap: 'off',
          contextmenu: false,
          quickSuggestions: false,
          suggestOnTriggerCharacters: false,
          wordBasedSuggestions: 'off',
        }}
      />
    </div>
  )
}
