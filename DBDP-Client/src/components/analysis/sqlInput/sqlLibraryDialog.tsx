import { ChevronRightIcon, FileCodeIcon, FolderIcon, SearchIcon } from 'lucide-react'
import { hotkeysCoreFeature, syncDataLoaderFeature } from '@headless-tree/core'
import { useTree } from '@headless-tree/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import {
  hasEmptyParameter,
  isAnalyzable,
  toDraft,
  type SqlLibraryFile,
  type SqlLibraryFolder,
} from '@/api/sqlLibrary'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { sqlLibraryDetailOptions, useSqlLibrary } from '@/hooks/useSqlLibrary'
import { cn } from '@/lib/utils'
import { useDatabaseStore } from '@/stores/databaseStore'

import { INPUT_BOX } from './inputStyles'
import { SqlCodeBlock } from './sqlCodeBlock'

interface SqlLibraryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * 고른 쿼리를 에디터에 채운다. 이름은 `폴더 / 쿼리 이름`.
   * 문장이 가려져 있으면(`sqlRef`가 있으면) 가린 문장을 보여 주고 참조로 분석한다
   */
  onLoad: (draft: { queryName: string; sql: string; sqlRef: string | null }) => void
}

/** 쿼리와 그 쿼리가 든 폴더 */
interface Picked {
  folder: string
  file: SqlLibraryFile
}

function pathLabel({ folder, file }: Picked) {
  return `${folder} / ${file.name}`
}

/**
 * SQL 불러오기 창 (#169). 왼쪽은 서비스 쿼리 폴더 트리, 오른쪽은 미리보기다.
 * 트리의 키보드 탐색(↑↓로 이동, →←로 펼치고 접기)과 접근성 역할은 headless-tree가 맡고 모양만 여기서 그린다.
 *
 * 트리(`/queries/tree`)에는 추천 값이 없다. 쿼리를 고르면 상세(`/queries/{id}`)를 불러 값 자리(`$1`, `$2`)를
 * 추천 값(`parameters[].literal`)으로 채워 미리보기와 에디터에 보여 준다. 상세가 오기 전에는 `$n` 문장을 보여 준다.
 * 에디터에 들어간 뒤 흐름(문법 검사 → 분석 실행)은 직접 쓴 SQL과 같고, 값은 에디터에서 고치면 된다.
 * 분석은 조회문만 받아서, 조회문이 아닌 쿼리는 흐리게 두고 불러오지 못하게 한다.
 */
export function SqlLibraryDialog({ open, onOpenChange, onLoad }: SqlLibraryDialogProps) {
  // 상세를 기다리는 동안 창을 닫았는지 응답이 온 뒤에 보려고, 지금 열림 상태를 따로 둔다
  const openRef = useRef(open)
  useEffect(() => {
    openRef.current = open
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
       * 세로로 쌓는 flex다. 기본 grid는 안쪽 내용(긴 SQL 한 줄)만큼 칸이 넓어져 창보다 커지고,
       * 그러면 목록 너비가 흔들리고 아래 버튼이 창 밖으로 밀린다(#241). 화면이 낮으면 가운데 칸만 줄인다
       */}
      <DialogContent className="flex max-h-[calc(100svh-4rem)] flex-col gap-0 overflow-hidden rounded-lg p-0 shadow-modal sm:max-w-[960px]">
        {/* 창을 닫으면 안쪽이 사라져, 다시 열 때 처음 상태로 시작한다 */}
        <LibraryBody
          onLoad={(draft) => {
            // 불러오는 중에 취소나 Esc로 닫았으면 늦게 온 응답으로 에디터를 채우지 않는다
            if (!openRef.current) return
            onLoad(draft)
            onOpenChange(false)
          }}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function LibraryBody({
  onLoad,
  onCancel,
}: {
  onLoad: SqlLibraryDialogProps['onLoad']
  onCancel: () => void
}) {
  const serviceId = useDatabaseStore((state) => state.selectedDatabaseId)
  const queryClient = useQueryClient()
  const [picked, setPicked] = useState<Picked | null>(null)
  const [loading, setLoading] = useState(false)

  /** 고른 쿼리를 불러온다. 상세를 받아 값 자리(`$n`)를 추천 값으로 채운다. 미리보기에서 이미 받았으면 다시 묻지 않는다 */
  async function load(target = picked) {
    if (!target || !serviceId || !isAnalyzable(target.file) || loading) return
    setLoading(true)
    try {
      const detail = await queryClient.fetchQuery(
        sqlLibraryDetailOptions(serviceId, target.file.id),
      )
      const draft = toDraft(detail)
      if (!draft) {
        toast.error('이 쿼리는 문장을 볼 수 없어 불러올 수 없어요')
        return
      }
      onLoad({ queryName: pathLabel(target), ...draft })
    } catch {
      toast.error('쿼리를 불러오지 못했어요. 다시 시도해 주세요')
    } finally {
      setLoading(false)
    }
  }

  return (
    <PickStep
      serviceId={serviceId}
      picked={picked}
      loading={loading}
      onPick={setPicked}
      onLoad={(target) => void load(target)}
      onCancel={onCancel}
    />
  )
}

/** 트리 한 줄. 뿌리, 폴더, 쿼리 */
type Node =
  | { kind: 'root'; children: string[] }
  | { kind: 'folder'; name: string; children: string[] }
  | { kind: 'file'; folder: string; file: SqlLibraryFile }

const ROOT_ID = 'root'
const folderId = (name: string) => `folder:${name}`

/** 폴더 목록을 트리에서 찾을 수 있게 id → 줄로 펼친다. 검색어가 있으면 맞는 파일과 그 폴더만 남긴다 */
function toNodes(folders: SqlLibraryFolder[], keyword: string) {
  const nodes = new Map<string, Node>()
  const roots: string[] = []
  for (const folder of folders) {
    const files = keyword
      ? folder.files.filter(
          (file) =>
            file.name.toLowerCase().includes(keyword) || file.sql.toLowerCase().includes(keyword),
        )
      : folder.files
    if (keyword && files.length === 0) continue
    const id = folderId(folder.name)
    roots.push(id)
    nodes.set(id, { kind: 'folder', name: folder.name, children: files.map((file) => file.id) })
    for (const file of files) nodes.set(file.id, { kind: 'file', folder: folder.name, file })
  }
  nodes.set(ROOT_ID, { kind: 'root', children: roots })
  return nodes
}

function PickStep({
  serviceId,
  picked,
  loading,
  onPick,
  onLoad,
  onCancel,
}: {
  serviceId: string | null
  picked: Picked | null
  loading: boolean
  onPick: (picked: Picked) => void
  onLoad: (picked?: Picked) => void
  onCancel: () => void
}) {
  const { data, isPending, isError, refetch } = useSqlLibrary(serviceId)
  // 고른 쿼리의 상세. 미리보기에 추천 값을 채운 문장을 보여 준다
  const detail = useQuery({
    ...sqlLibraryDetailOptions(serviceId ?? '', picked?.file.id ?? ''),
    enabled: serviceId !== null && picked !== null && isAnalyzable(picked.file),
  })
  const [search, setSearch] = useState('')
  const keyword = search.trim().toLowerCase()
  const nodes = useMemo(() => toNodes(data ?? [], keyword), [data, keyword])
  const folderIds = (nodes.get(ROOT_ID) as { children: string[] }).children

  // 처음에는 고른 파일의 폴더, 없으면 첫 폴더를 펼쳐 둔다. 검색 중에는 맞는 폴더를 모두 펼친다
  const [expanded, setExpanded] = useState<string[] | null>(null)
  const firstFolder = picked ? folderId(picked.folder) : folderIds[0]
  // useTree는 렌더마다 설정을 다시 받아, 같은 내용이라도 새 배열이면 트리를 다시 만든다. 그래서 묶어 둔다
  const expandedItems = useMemo(
    () => (keyword ? folderIds : (expanded ?? (firstFolder ? [firstFolder] : []))),
    [keyword, folderIds, expanded, firstFolder],
  )
  const [focusedItem, setFocusedItem] = useState<string | null>(picked?.file.id ?? null)

  const tree = useTree<Node>({
    rootItemId: ROOT_ID,
    getItemName: (item) => {
      const node = item.getItemData()
      return node.kind === 'file' ? node.file.name : node.kind === 'folder' ? node.name : ''
    },
    isItemFolder: (item) => item.getItemData().kind !== 'file',
    dataLoader: {
      getItem: (id) => nodes.get(id) ?? { kind: 'root', children: [] },
      getChildren: (id) => {
        const node = nodes.get(id)
        return node && node.kind !== 'file' ? node.children : []
      },
    },
    state: { expandedItems, focusedItem },
    setExpandedItems: (next) => {
      const ids = typeof next === 'function' ? next(expandedItems) : next
      if (ids.join() !== expandedItems.join()) setExpanded(ids)
    },
    setFocusedItem: (next) => {
      const id = typeof next === 'function' ? next(focusedItem) : next
      // 트리가 같은 값을 다시 넣는 일이 있어, 바뀔 때만 반영한다 (안 그러면 렌더가 끝없이 돈다)
      if (id === focusedItem) return
      setFocusedItem(id)
      // Finder처럼 키보드로 옮겨도 그 파일을 고른 것으로 보고 미리보기를 바꾼다
      const node = id ? nodes.get(id) : undefined
      if (node?.kind === 'file' && node.file.id !== picked?.file.id) {
        onPick({ folder: node.folder, file: node.file })
      }
    },
    onPrimaryAction: (item) => {
      const node = item.getItemData()
      if (node.kind === 'file' && node.file.id !== picked?.file.id) {
        onPick({ folder: node.folder, file: node.file })
      }
    },
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
  })

  // 목록이나 검색 결과가 바뀌면 트리를 다시 만든다
  useEffect(() => tree.rebuildTree(), [tree, nodes, keyword])

  return (
    <>
      <DialogHeader className="shrink-0 gap-1 border-b border-line px-6 pt-5 pb-4">
        <DialogTitle className="text-lg font-bold text-result-ink">SQL 불러오기</DialogTitle>
        <DialogDescription className="text-sm text-result-sub">
          폴더에서 분석할 쿼리를 고르세요.
        </DialogDescription>
        <label className={cn(INPUT_BOX, 'mt-3 flex h-10 items-center gap-2 px-3.5')}>
          <SearchIcon className="size-4 shrink-0 text-ink-tertiary" aria-hidden />
          <input
            type="search"
            aria-label="쿼리 검색"
            placeholder="쿼리 이름이나 SQL로 검색"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full min-w-0 bg-transparent text-sm leading-5 text-ink outline-none placeholder:text-ink-tertiary"
          />
        </label>
      </DialogHeader>

      {/*
       * 긴 쿼리 이름이 말줄임표로 잘리면 경계를 끌어 목록을 넓혀 볼 수 있게 한다 (#202).
       * 처음 너비는 260px로 두어 미리보기에 자리를 더 준다(#241). 이름이 잘리면 끌어서 넓힌다
       * 묶음은 라이브러리가 인라인으로 `height: 100%`를 넣어 클래스로 높이를 줄 수 없어, 바깥 칸에 높이를 둔다
       */}
      <div className="h-100 min-h-0 w-full min-w-0 shrink">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel
            id="query-list"
            defaultSize={260}
            minSize={200}
            maxSize="70"
            className="min-h-0 overflow-y-auto bg-input-panel py-2"
          >
            {isPending && <p className="px-4 py-2 text-xs text-result-label">불러오는 중…</p>}
            {isError && (
              <div className="flex flex-col items-start gap-2 px-4 py-2 text-xs text-result-sub">
                목록을 불러오지 못했어요.
                <Button size="sm" variant="outline" onClick={() => void refetch()}>
                  다시 시도
                </Button>
              </div>
            )}
            {data && folderIds.length === 0 && (
              <p className="px-4 py-2 text-xs text-result-label">
                {keyword ? '찾는 쿼리가 없어요' : '불러올 쿼리가 없어요'}
              </p>
            )}
            <div {...tree.getContainerProps('쿼리')} className="outline-none">
              {tree.getItems().map((item) => {
                const node = item.getItemData()
                if (node.kind === 'root') return null
                const selected = node.kind === 'file' && picked?.file.id === node.file.id
                // 조회문이 아니면 분석할 수 없어 흐리게 둔다. 미리보기는 볼 수 있다
                const muted = node.kind === 'file' && !isAnalyzable(node.file)
                return (
                  <button
                    {...item.getProps()}
                    key={item.getId()}
                    type="button"
                    aria-selected={selected}
                    onDoubleClick={() =>
                      node.kind === 'file' && onLoad({ folder: node.folder, file: node.file })
                    }
                    onKeyDown={(event) => {
                      // 화면 포커스가 늦게 따라올 수 있어, 트리가 기억하는 포커스 줄을 기준으로 한다
                      const focused = tree.getFocusedItem().getItemData()
                      if (event.key === 'Enter' && focused.kind === 'file') {
                        event.preventDefault()
                        onLoad({ folder: focused.folder, file: focused.file })
                      }
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 py-1.5 pr-4 text-left outline-none hover:bg-surface-selected focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset',
                      node.kind === 'folder' ? 'pl-3' : 'pl-9',
                      selected && 'bg-surface-selected',
                    )}
                  >
                    {node.kind === 'folder' ? (
                      <>
                        <ChevronRightIcon
                          className={cn(
                            'size-3.5 shrink-0 text-ink-tertiary transition-transform',
                            item.isExpanded() && 'rotate-90',
                          )}
                          aria-hidden
                        />
                        <FolderIcon className="size-4 shrink-0 text-result-sub" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                          {node.name}
                        </span>
                        <span className="shrink-0 text-xs text-result-label">
                          {node.children.length}
                        </span>
                      </>
                    ) : (
                      <>
                        <FileCodeIcon
                          className={cn(
                            'size-4 shrink-0',
                            muted ? 'text-ink-tertiary' : 'text-result-sub',
                          )}
                          aria-hidden
                        />
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate font-mono text-[13px]',
                            muted ? 'text-ink-tertiary' : 'text-ink',
                          )}
                        >
                          {node.file.name}
                        </span>
                      </>
                    )}
                  </button>
                )
              })}
            </div>
          </ResizablePanel>

          <ResizableHandle aria-label="목록 너비 조절" className="bg-line" />

          <ResizablePanel
            id="preview"
            minSize={280}
            className="flex min-h-0 flex-col bg-white"
            aria-label="미리보기"
          >
            {picked ? (
              <>
                <PreviewNote
                  picked={picked}
                  truncated={detail.data?.truncated ?? false}
                  emptyParameter={detail.data ? hasEmptyParameter(detail.data) : false}
                />
                <SqlCodeBlock
                  // 상세가 오면 추천 값을 채운 문장, 그 전에는 트리의 `$n` 문장
                  sql={(detail.data && toDraft(detail.data)?.sql) ?? picked.file.sql}
                  className="flex-1 rounded-none border-0 [&_[data-line-number]]:bg-white"
                />
              </>
            ) : (
              <p className="px-5 py-4 text-xs text-result-label">쿼리를 고르면 SQL이 여기 보여요</p>
            )}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      <DialogFooter className="mx-0 mb-0 shrink-0 items-center gap-2 border-t border-line bg-white px-6 py-3.5 sm:justify-between">
        <div className="min-w-0">{picked && <PathBadge picked={picked} />}</div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onCancel}>
            취소
          </Button>
          <Button
            disabled={!picked || !isAnalyzable(picked.file) || loading}
            onClick={() => onLoad()}
            className="bg-result-body text-white hover:bg-result-ink"
          >
            {loading ? '불러오는 중…' : '불러오기'}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

/** 미리보기 위 안내. 분석할 수 없는 쿼리, 잘린 문장, 값을 못 채운 자리를 알린다 */
function PreviewNote({
  picked,
  truncated,
  emptyParameter,
}: {
  picked: Picked
  truncated: boolean
  emptyParameter: boolean
}) {
  const note = !isAnalyzable(picked.file)
    ? '조회문(SELECT)만 분석할 수 있어요'
    : truncated
      ? '500자에서 잘린 문장이라 분석이 실패할 수 있어요'
      : emptyParameter
        ? '추천 값을 못 찾은 자리($n)가 있어요. 불러온 뒤 값을 넣어 주세요'
        : null
  if (!note) return null
  return (
    <p
      role="note"
      className="border-b border-line bg-result-warn-bg px-5 py-2 text-xs text-result-warn-text"
    >
      {note}
    </p>
  )
}

/** `폴더 › 쿼리` 경로. 쿼리 이름을 진하게 둔다 */
function PathBadge({ picked }: { picked: Picked }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-xs border border-line bg-input-panel px-2 py-1 font-mono text-xs">
      {/* 화면 읽기 프로그램에는 `폴더 / 파일` 한 줄로 읽힌다 */}
      <span className="sr-only">{pathLabel(picked)}</span>
      <FolderIcon className="size-3.5 shrink-0 text-result-sub" aria-hidden />
      <span className="shrink-0 text-result-sub" aria-hidden>
        {picked.folder}
      </span>
      <ChevronRightIcon className="size-3 shrink-0 text-ink-tertiary" aria-hidden />
      <FileCodeIcon className="size-3.5 shrink-0 text-brand" aria-hidden />
      <span className="min-w-0 truncate font-semibold text-ink" aria-hidden>
        {picked.file.name}
      </span>
    </span>
  )
}
