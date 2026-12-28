import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { formatPreviewError, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { AiProviderSelect } from './AiProviderSelect'
import { ImageReviewPanel } from './ImageReviewPanel'

vi.mock('../../lib/api', () => ({ getAtlasApi: () => ({}) }))

const providers = [
  { id: 'codex' as const, label: 'Codex', ready: true, message: 'Conectado' },
  { id: 'claude' as const, label: 'Claude', ready: true, message: 'Conectado' },
  { id: 'antigravity' as const, label: 'Antigravity', ready: false, message: 'Desconectado' },
]

const project = {
  id: 'p1',
  scenes: [{
    id: 's1', title: 'Cena 1', track: 'broll', start: 0, end: 4, imagePrompt: 'Road', videoPrompt: '', engine: 'flow',
    layoutId: 'l1', cameraId: 'c1', referenceIds: [], motion: [], locked: false, inputRevision: 1, chosenImageId: 'img1',
    generation: null, images: [{ id: 'img1', path: 'a.png', url: 'atlas-media://a.png', inputRevision: 1, createdAt: '2026-12-28T00:00:00Z' }],
  }],
} as unknown as PreviewProject

describe('seletor de IA do Atlas Preview', () => {
  it('aparece ao lado de Procurar repetidas no painel Conferir as imagens', () => {
    const picker = createElement(AiProviderSelect, { providers, value: 'claude', onChange: () => undefined })
    const html = renderToStaticMarkup(createElement(ImageReviewPanel, { project, aiPicker: picker, onFocusScene: () => undefined }))
    const pickerPos = html.indexOf('aria-label="IA do projeto"')
    const repeatPos = html.indexOf('Procurar repetidas')
    const reviewPos = html.indexOf('Revisar com IA')
    expect(pickerPos).toBeGreaterThan(-1)
    expect(repeatPos).toBeGreaterThan(pickerPos)
    expect(reviewPos).toBeGreaterThan(repeatPos)
    expect(html).toContain('Antigravity (desconectado)')
  })

  it('sinaliza quando a IA salva no projeto está desconectada mas existe outra conectada', () => {
    const html = renderToStaticMarkup(createElement(AiProviderSelect, { providers, value: 'antigravity', onChange: () => undefined }))
    expect(html).toContain('ap-ai-picker-warn')
    expect(html).not.toMatch(/<select[^>]*disabled/)
  })

  it('identifica Claude, Codex e Antigravity ao traduzir erro de limite de uso', () => {
    expect(formatPreviewError(new Error("Claude API error: You've hit your limit, resets at 18:00"))).toContain('O Claude atingiu o limite de uso')
    expect(formatPreviewError(new Error("Claude API error: You've hit your limit, resets at 18:00"))).toContain('Codex ou Antigravity')
    expect(formatPreviewError(new Error('Antigravity quota exceeded'))).toContain('O Antigravity atingiu o limite de uso')
  })
})
