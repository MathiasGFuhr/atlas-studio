import type { LucideIcon } from 'lucide-react'
import {
  Blend,
  Bot,
  Captions,
  Code2,
  Film,
  Mic2,
  Music2,
  ShieldCheck,
  Sparkles,
  Type,
  Wand2,
} from 'lucide-react'

export type EditorLibraryTool =
  | 'media'
  | 'ai'
  | 'remotion'
  | 'audio'
  | 'text'
  | 'effects'
  | 'transitions'
  | 'animations'
  | 'captions'
  | 'lipsync'
  | 'watermark'

export const EDITOR_LIBRARY_TOOLS: Array<{
  id: EditorLibraryTool
  label: string
  panelTitle: string
  Icon: LucideIcon
  hint: string
}> = [
  {
    id: 'media',
    label: 'Mídia',
    panelTitle: 'Mídia',
    Icon: Film,
    hint: 'Vídeos e imagens do projeto',
  },
  {
    id: 'ai',
    label: 'Editar IA',
    panelTitle: 'Editar com IA',
    Icon: Bot,
    hint: 'Editar com IA (escolher Claude, Codex, Antigravity ou Local)',
  },
  {
    id: 'remotion',
    label: 'Remotion',
    panelTitle: 'Remotion',
    Icon: Code2,
    hint: 'Composições de vídeo React/TSX criadas pela IA ou por código',
  },
  {
    id: 'audio',
    label: 'Áudio',
    panelTitle: 'Áudio',
    Icon: Music2,
    hint: 'Músicas e faixas de áudio',
  },
  {
    id: 'text',
    label: 'Texto',
    panelTitle: 'Texto',
    Icon: Type,
    hint: 'Biblioteca de 338 títulos animados Music Motion',
  },
  {
    id: 'effects',
    label: 'Efeitos',
    panelTitle: 'Efeitos',
    Icon: Sparkles,
    hint: 'Efeitos visuais e atmosfera',
  },
  {
    id: 'transitions',
    label: 'Transições',
    panelTitle: 'Transições',
    Icon: Blend,
    hint: 'Passagens entre clipes',
  },
  {
    id: 'animations',
    label: 'Animação',
    panelTitle: 'Animação',
    Icon: Wand2,
    hint: 'Entrada, saída e combinação',
  },
  {
    id: 'captions',
    label: 'Legendas',
    panelTitle: 'Legendas',
    Icon: Captions,
    hint: 'Legendas automáticas sincronizadas',
  },
  {
    id: 'lipsync',
    label: 'Lipsync',
    panelTitle: 'Lipsync',
    Icon: Mic2,
    hint: 'Vídeos gerados na pasta lipsync',
  },
  {
    id: 'watermark',
    label: 'Marca',
    panelTitle: "Marca d'água",
    Icon: ShieldCheck,
    hint: "Marca d'água e logotipo do projeto",
  },
]

export const EDITOR_LIBRARY_TOOL_TITLE: Record<EditorLibraryTool, string> = Object.fromEntries(
  EDITOR_LIBRARY_TOOLS.map((tool) => [tool.id, tool.panelTitle]),
) as Record<EditorLibraryTool, string>
