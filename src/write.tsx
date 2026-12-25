import { Placeholder } from '@tiptap/extensions'
import { ListItem } from '@tiptap/extension-list'
import { EditorContent, useEditor, useEditorState, type ChainedCommands, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { BoldIcon, CheckIcon, CloudAlertIcon, Heading1Icon, Heading2Icon, ItalicIcon, ListIcon, ListOrderedIcon, PlayIcon, Redo2Icon, TriangleAlertIcon, Undo2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Header, IconButton } from '@/app'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Toggle } from '@/components/ui/toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { explain, Told } from '@/lib/api'
import { blocksOf, contentOf, nameOf } from '@/lib/compose'
import { close, doc, forget, openSaved, pages, title, view, write } from '@/lib/documents'
import { moveHeard, openProgress } from '@/lib/progress'
import type { Block } from '@/lib/text'
import { listenNext } from '@/workspace'

// Everything a page of text can hold, and nothing else: what you see here is what is kept.
const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [1, 2] }, blockquote: false, code: false, codeBlock: false, horizontalRule: false, link: false, listItem: false, strike: false, trailingNode: false, underline: false }),
  ListItem.extend({ content: 'paragraph' }), // no lists inside lists
  Placeholder.configure({ placeholder: 'Write or paste something, then press Listen' }),
]
const LOOKS = [
  'min-h-[60vh] py-8 text-base leading-7 wrap-anywhere! outline-none',
  '[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:tracking-tight',
  '[&_p]:my-3 [&_li>p]:my-1 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:ps-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:ps-6 [&_strong]:font-semibold [&>*:first-child]:mt-0',
  '[&_.is-editor-empty]:before:pointer-events-none [&_.is-editor-empty]:before:float-start [&_.is-editor-empty]:before:h-0 [&_.is-editor-empty]:before:text-muted-foreground [&_.is-editor-empty]:before:content-[attr(data-placeholder)]',
].join(' ')

/** There are no tables here, so each row becomes a line of its own, with its cells apart. */
const rowsToLines = (html: string) => html.replace(/<(\/?)tr\b[^>]*>/gi, '<$1p>').replace(/<\/t[dh]>/gi, ' ').replace(/<\/?(table|tbody|thead|tfoot|th|td)\b[^>]*>/gi, '')

const TOOLS = [
  { name: 'Title', Icon: Heading1Icon, on: (e: Editor) => e.isActive('heading', { level: 1 }), use: (c: ChainedCommands) => c.toggleHeading({ level: 1 }) },
  { name: 'Heading', Icon: Heading2Icon, on: (e: Editor) => e.isActive('heading', { level: 2 }), use: (c: ChainedCommands) => c.toggleHeading({ level: 2 }) },
  null,
  { name: 'Bold', Icon: BoldIcon, on: (e: Editor) => e.isActive('bold'), use: (c: ChainedCommands) => c.toggleBold() },
  { name: 'Italic', Icon: ItalicIcon, on: (e: Editor) => e.isActive('italic'), use: (c: ChainedCommands) => c.toggleItalic() },
  null,
  { name: 'Bulleted list', Icon: ListIcon, on: (e: Editor) => e.isActive('bulletList'), use: (c: ChainedCommands) => c.toggleBulletList() },
  { name: 'Numbered list', Icon: ListOrderedIcon, on: (e: Editor) => e.isActive('orderedList'), use: (c: ChainedCommands) => c.toggleOrderedList() },
]

function Toolbar({ editor }: { editor: Editor }) {
  const { on, undo, redo } = useEditorState({ editor, selector: ({ editor }) => ({ on: TOOLS.map((tool) => !!tool?.on(editor)), undo: editor.can().undo(), redo: editor.can().redo() }) })
  return (
    <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5" onMouseDown={(event) => event.preventDefault()}>
      {TOOLS.map((tool, i) => !tool ? <Separator key={i} orientation="vertical" className="mx-1.5 h-4! self-center!" /> : (
        <Tooltip key={i}>
          <TooltipTrigger asChild><span><Toggle size="sm" pressed={on[i]} aria-label={tool.name} onPressedChange={() => tool.use(editor.chain().focus()).run()}><tool.Icon /></Toggle></span></TooltipTrigger>
          <TooltipContent>{tool.name}</TooltipContent>
        </Tooltip>
      ))}
      <Separator orientation="vertical" className="mx-1.5 h-4! self-center!" />
      <IconButton size="icon-sm" label="Undo" disabled={!undo} onClick={() => editor.chain().focus().undo().run()}><Undo2Icon /></IconButton>
      <IconButton size="icon-sm" label="Redo" disabled={!redo} onClick={() => editor.chain().focus().redo().run()}><Redo2Icon /></IconButton>
    </div>
  )
}

type Draft = { name: string; blocks: Block[]; at: number }
function Sheet({ draft }: { draft: Draft }) {
  const [name, setName] = useState(draft.name), [first, setFirst] = useState(() => nameOf(draft.blocks))
  const [state, setState] = useState<'' | 'saving' | 'saved' | 'failed'>(''), [empty, setEmpty] = useState(!draft.blocks.length)
  const isNew = useRef(!doc.get()), timer = useRef(0), given = useRef(name)

  const editor = useEditor({
    extensions: EXTENSIONS, content: contentOf(draft.blocks), textDirection: 'auto', autofocus: !draft.blocks.length,
    editorProps: { attributes: { class: LOOKS, 'aria-label': 'Your text' }, transformPastedHTML: rowsToLines },
    onUpdate: () => later(),
    onCreate: ({ editor }) => { // the page that was open in the reader, not the top
      let left = draft.at
      if (draft.blocks.length) editor.state.doc.descendants((node, pos) => { if (node.isTextblock && left-- === 0) editor.chain().setTextSelection(pos + 1).focus().run() })
    },
  })
  const last = useRef(editor.state.doc)

  const later = () => {
    last.current = editor.state.doc
    setEmpty(!last.current.textContent.trim())
    setState('saving')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(keep, 500)
  }
  const keep = async () => {
    if (!timer.current) return
    clearTimeout(timer.current)
    timer.current = 0
    const blocks = blocksOf(last.current.toJSON()), before = pages.get(), called = given.current.trim() || nameOf(blocks)
    setFirst(nameOf(blocks))
    if (!doc.get() && !blocks.length) return setState('')
    try {
      const saved = write(`${called}.md`, blocks), { id } = doc.get()!
      if (location.hash === '#/write') history.replaceState(null, '', `#/write/${id}`) // so that a reload comes back to it
      else moveHeard(before)
      await saved
      await openProgress(id)
      if (!timer.current) setState('saved')
    } catch (error) {
      timer.current ||= -1 // still to be saved: leaving the page tries once more
      setState('failed')
      toast.error(`Your text is not saved. ${explain(error)}`, { id: 'write', duration: 10_000, action: { label: 'Try again', onClick: keep } })
    }
  }
  useEffect(() => {
    addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', keep)
      keep()
      const now = doc.get()
      if (isNew.current && now && !pages.get().some((page) => page.blocks.length)) forget(now.id).catch(console.error)
    }
  }, [])

  const leave = (listen: boolean) => {
    keep()
    listenNext.set(listen)
    let above = 0, page = 0 // the passages before the cursor, and the page they lead to
    editor.state.doc.nodesBetween(0, editor.state.selection.from, (node) => { if (node.isTextblock && node.textContent.trim()) above++ })
    while (page < pages.get().length - 1 && above > pages.get()[page].blocks.length) above -= pages.get()[page++].blocks.length
    location.hash = `#/d/${doc.get()!.id}${page && !listen ? `/${page}` : ''}`
  }
  return (
    <div className="flex h-dvh flex-col">
      <Header>
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem className="max-sm:hidden"><BreadcrumbLink href="#/">Library</BreadcrumbLink></BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden" />
            <BreadcrumbItem className="min-w-0 flex-1">
              <Input
                dir="auto" aria-label="Name" value={name} placeholder={first} className="h-8 max-w-sm truncate border-transparent bg-transparent px-2 text-foreground shadow-none hover:border-input dark:bg-transparent"
                onChange={(event) => { setName(event.target.value); given.current = event.target.value; later() }}
                onKeyDown={(event) => { if (event.key === 'Enter') editor.commands.focus() }}
              />
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <Button variant="outline" size="sm" disabled={empty} onClick={() => leave(false)}>Done</Button>
        <Button size="sm" disabled={empty} onClick={() => leave(true)}><PlayIcon data-icon="inline-start" className="fill-current" />Listen</Button>
      </Header>
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3">
        <Toolbar editor={editor} />
        <span role="status" className={`flex items-center gap-1.5 text-xs ${state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>
          {state === 'saving' ? <Spinner className="size-3.5" aria-hidden="true" /> : state === 'saved' ? <CheckIcon className="size-3.5" /> : state === 'failed' && <CloudAlertIcon className="size-3.5" />}
          <span className="max-sm:sr-only">{{ '': '', saving: 'Saving', saved: 'Saved in this browser', failed: 'Not saved' }[state]}</span>
        </span>
      </div>
      <ScrollArea className="min-h-0 flex-1"><EditorContent editor={editor} className="mx-auto max-w-2xl px-6" /></ScrollArea>
    </div>
  )
}

/** Where a text is written from nothing, or a text file is changed as a whole. */
export function Writer({ id }: { id?: string }) {
  const [draft, setDraft] = useState<Draft>(), [failed, setFailed] = useState('')
  useEffect(() => {
    const page = doc.get()?.id === id ? view.get() : 0
    close() // also ends the recording of passages that may be about to change
    if (!id) return setDraft({ name: '', blocks: [], at: 0 })
    openSaved(id).then(async () => {
      const now = doc.get()!, blocks = pages.get().flatMap((p) => p.blocks), name = title(now.name)
      if (now.kind !== 'text') throw new Told('Only your own texts and text files can be changed here. Other documents are edited passage by passage.')
      await openProgress(id)
      setDraft({ name: name === nameOf(blocks) ? '' : name, blocks, at: pages.get().slice(0, page).reduce((sum, p) => sum + p.blocks.length, 0) })
    }).catch((error) => { if (error.name !== 'AbortError') setFailed(explain(error)) })
  }, [])
  if (draft) return <Sheet draft={draft} />
  if (!failed) return <div className="flex h-dvh items-center justify-center"><Spinner /></div>
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      <Empty>
        <EmptyHeader><EmptyMedia variant="icon"><TriangleAlertIcon /></EmptyMedia><EmptyTitle>This text would not open</EmptyTitle><EmptyDescription>{failed}</EmptyDescription></EmptyHeader>
        <EmptyContent><Button asChild><a href="#/">Go to your library</a></Button></EmptyContent>
      </Empty>
    </div>
  )
}
