import { lazy, Suspense, useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  CHAT_DOCK_DEFAULT_HEIGHT,
  CHAT_DOCK_DEFAULT_WIDTH,
  clampChatDockSize,
  normalizeChatDockSize,
  type ChatDockSize,
} from '@shared/chat/chatDockSize'
import { getAtlasApi } from '../../lib/api'
import { onAtlasChatOpen } from '../../lib/chatEvents'
import {
  getFabBottomClearance,
  subscribeFabBottomClearance,
} from '../../lib/fabClearance'
import { cn } from '../../lib/utils'

const ChatPage = lazy(() => import('../../pages/ChatPage').then((m) => ({ default: m.ChatPage })))

type ResizeEdge = 'left' | 'top' | 'corner'

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight }
}

function applyDrag(
  edge: ResizeEdge,
  origin: ChatDockSize & { x: number; y: number },
  clientX: number,
  clientY: number,
  bottomClearance = 0,
): ChatDockSize {
  const nextWidth =
    edge === 'top' ? origin.width : origin.width + (origin.x - clientX)
  const nextHeight =
    edge === 'left' ? origin.height : origin.height + (origin.y - clientY)
  return clampChatDockSize(nextWidth, nextHeight, viewportSize(), bottomClearance)
}

export function ChatDock() {
  const api = getAtlasApi()
  const [open, setOpen] = useState(false)
  const [launchProjectId, setLaunchProjectId] = useState<string | null>(null)
  const [launchConversationId, setLaunchConversationId] = useState<string | null>(null)
  const consumeLaunch = useCallback(() => { setLaunchProjectId(null); setLaunchConversationId(null) }, [])
  const [bottomClearance, setBottomClearance] = useState(() =>
    typeof window === 'undefined' ? 0 : getFabBottomClearance(),
  )
  const [size, setSize] = useState<ChatDockSize>(() =>
    clampChatDockSize(
      CHAT_DOCK_DEFAULT_WIDTH,
      CHAT_DOCK_DEFAULT_HEIGHT,
      {
        width: typeof window === 'undefined' ? 1440 : window.innerWidth,
        height: typeof window === 'undefined' ? 900 : window.innerHeight,
      },
      typeof window === 'undefined' ? 0 : getFabBottomClearance(),
    ),
  )
  const [dragging, setDragging] = useState<ResizeEdge | null>(null)
  const sizeRef = useRef(size)
  const clearanceRef = useRef(bottomClearance)
  const dragOriginRef = useRef<(ChatDockSize & { x: number; y: number }) | null>(null)
  const draggingRef = useRef<ResizeEdge | null>(null)
  const userSizedRef = useRef(false)
  sizeRef.current = size
  clearanceRef.current = bottomClearance

  const persistSize = useCallback(
    (next: ChatDockSize) => {
      void api.settings.update({
        chatPanelWidth: next.width,
        chatPanelHeight: next.height,
      })
    },
    [api],
  )

  useEffect(() => {
    return onAtlasChatOpen((detail) => {
      setLaunchProjectId(detail.projectId ?? null)
      setLaunchConversationId(detail.conversationId ?? null)
      setOpen(true)
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    void api.settings.get().then((settings) => {
      if (cancelled) return
      if (!userSizedRef.current) {
        setSize(
          normalizeChatDockSize(
            settings.chatPanelWidth,
            settings.chatPanelHeight,
            viewportSize(),
            clearanceRef.current,
          ),
        )
      }
    })
    return () => {
      cancelled = true
    }
  }, [api])

  useEffect(() => {
    function syncClearanceAndSize() {
      const clearance = getFabBottomClearance()
      clearanceRef.current = clearance
      setBottomClearance(clearance)
      setSize((current) =>
        clampChatDockSize(current.width, current.height, viewportSize(), clearance),
      )
    }
    syncClearanceAndSize()
    return subscribeFabBottomClearance(syncClearanceAndSize)
  }, [])

  useEffect(() => {
    function onResize() {
      setSize((currentSize) =>
        clampChatDockSize(currentSize.width, currentSize.height, viewportSize(), clearanceRef.current),
      )
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [])

  useEffect(() => {
    if (!dragging) return
    const previousUserSelect = document.body.style.userSelect
    const previousCursor = document.body.style.cursor
    document.body.style.userSelect = 'none'
    document.body.style.cursor =
      dragging === 'left' ? 'ew-resize' : dragging === 'top' ? 'ns-resize' : 'nwse-resize'
    return () => {
      document.body.style.userSelect = previousUserSelect
      document.body.style.cursor = previousCursor
    }
  }, [dragging])

  function beginResize(edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      width: sizeRef.current.width,
      height: sizeRef.current.height,
    }
    draggingRef.current = edge
    userSizedRef.current = true
    setDragging(edge)
  }

  function onResizeMove(edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) {
    const origin = dragOriginRef.current
    if (!origin || draggingRef.current !== edge) return
    const next = applyDrag(edge, origin, event.clientX, event.clientY, clearanceRef.current)
    sizeRef.current = next
    setSize(next)
  }

  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    draggingRef.current = null
    setDragging(null)
    dragOriginRef.current = null
    persistSize(sizeRef.current)
  }

  function resetSize() {
    const next = clampChatDockSize(
      CHAT_DOCK_DEFAULT_WIDTH,
      CHAT_DOCK_DEFAULT_HEIGHT,
      viewportSize(),
      clearanceRef.current,
    )
    userSizedRef.current = true
    sizeRef.current = next
    setSize(next)
    persistSize(next)
  }

  if (!open) {
    return null
  }

  const panelBottom = 16 + bottomClearance

  return (
    <div
      className={cn(
        'atlas-pop [--pop-origin:bottom_right] fixed right-4 z-[44] flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-bg shadow-popover',
        dragging ? 'select-none' : null,
      )}
      style={{ width: size.width, height: size.height, bottom: panelBottom }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Redimensionar largura do chat"
        className={cn(
          'absolute inset-y-2 left-0 z-10 w-2 cursor-ew-resize touch-none select-none rounded-full',
          dragging === 'left' || dragging === 'corner' ? 'bg-accent/35' : 'bg-transparent hover:bg-border-strong',
        )}
        onPointerDown={(event) => beginResize('left', event)}
        onPointerMove={(event) => onResizeMove('left', event)}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionar altura do chat"
        className={cn(
          'absolute inset-x-2 top-0 z-10 h-2 cursor-ns-resize touch-none select-none rounded-full',
          dragging === 'top' || dragging === 'corner' ? 'bg-accent/35' : 'bg-transparent hover:bg-border-strong',
        )}
        onPointerDown={(event) => beginResize('top', event)}
        onPointerMove={(event) => onResizeMove('top', event)}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      <div
        role="separator"
        aria-label="Redimensionar chat"
        className={cn(
          'absolute left-0 top-0 z-20 h-3.5 w-3.5 cursor-nwse-resize touch-none select-none rounded-tl-xl',
          dragging === 'corner' ? 'bg-accent/40' : 'bg-transparent hover:bg-border-strong',
        )}
        onPointerDown={(event) => beginResize('corner', event)}
        onPointerMove={(event) => onResizeMove('corner', event)}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-xs text-muted">
              Carregando assistente...
            </div>
          }
        >
          <ChatPage
            variant="dock"
            launchProjectId={launchProjectId}
            launchConversationId={launchConversationId}
            onClose={() => setOpen(false)}
            onLaunchConsumed={consumeLaunch}
            onResetSize={resetSize}
          />
        </Suspense>
      </div>
    </div>
  )
}
