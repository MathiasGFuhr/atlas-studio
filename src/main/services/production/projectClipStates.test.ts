import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { projectClipStates } from './projectClipStates'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

function write(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
}

describe('estado do clipe de cada projeto', () => {
  it('acha a montagem mais recente, o show com conteúdo e o vídeo exportado', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-state-'))
    roots.push(root)
    write(path.join(root, 'atlas-preview', 'velha', 'plan.json'), { id: 'velha', sourceProjectId: 'a', flowProjectId: 'f1', updatedAt: '2026-01-01' })
    write(path.join(root, 'atlas-preview', 'nova', 'plan.json'), { id: 'nova', sourceProjectId: 'a', updatedAt: '2026-02-01' })
    write(path.join(root, 'atlas-preview', 'quebrada', 'plan.json'), '{')
    write(path.join(root, 'live-director', 'b.json'), { projectId: 'b', references: [], concept: { title: 'x' } })
    write(path.join(root, 'live-director', 'c.json'), { projectId: 'c', references: [] })
    write(path.join(root, 'final.mp4'), 'video')

    const states = projectClipStates({
      userData: root,
      listEditorProjects: () => [{ id: 'e1', musicProjectId: 'c', lastExportPath: path.join(root, 'final.mp4') }],
    })

    expect(states.a).toEqual({ previewId: 'nova', liveShow: false, exported: false, step: { stage: 'scenes', manual: true } })
    expect(states.f1).toEqual({ previewId: 'velha', liveShow: false, exported: false, montageOf: 'a' })
    expect(states.b).toEqual({ previewId: null, liveShow: true, exported: false })
    expect(states.c).toEqual({ previewId: null, liveShow: false, exported: true })
  })

  it('diz a etapa da montagem mais recente, com os vídeos dela', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-state-'))
    roots.push(root)
    write(path.join(root, 'atlas-preview', 'm', 'plan.json'), { sourceProjectId: 'a', approvedRevision: 2, scenes: [{ images: [{}] }], updatedAt: '2026-01-01' })
    write(path.join(root, 'atlas-preview', 'm', 'video-production', 'state.json'), { revision: 2, status: 'running', scenes: [{ status: 'ready' }, { status: 'queued' }] })

    const states = projectClipStates({ userData: root, listEditorProjects: () => [] })

    expect(states.a.step).toEqual({ stage: 'videos', done: 1, total: 2 })
  })

  it('marca como pausado quando o plano está em andamento no disco mas sem worker ativo', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-state-'))
    roots.push(root)
    write(path.join(root, 'atlas-preview', 'm', 'plan.json'), {
      sourceProjectId: 'a',
      updatedAt: '2026-01-01',
      scenes: [{ id: 's1', images: [{ id: 'i1', inputRevision: 1 }], inputRevision: 1 }],
      automation: {
        status: 'frames',
        phase: 'frames',
        imageReview: { checking: { kind: 'scenes', done: 0, total: 1 }, scenes: {} },
      },
    })

    const stopped = projectClipStates({ userData: root, listEditorProjects: () => [], isAutomaticRunning: () => false })
    expect(stopped.a.step).toEqual({ stage: 'images', activity: 'checking', done: 0, total: 1, halt: 'paused' })

    const running = projectClipStates({ userData: root, listEditorProjects: () => [], isAutomaticRunning: (id) => id === 'm' })
    expect(running.a.step).toEqual({ stage: 'images', activity: 'checking', done: 0, total: 1 })
  })

  it('propaga a prontidão de publicação recebida para cada projeto', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-state-'))
    roots.push(root)
    write(path.join(root, 'final.mp4'), 'video')

    let seenExported: string[] = []
    const states = projectClipStates({
      userData: root,
      listEditorProjects: () => [{ id: 'e1', musicProjectId: 'exp', lastExportPath: path.join(root, 'final.mp4') }],
      readPublicationReadiness: (exportedIds) => {
        seenExported = [...exportedIds]
        return {
          exp: { hasTitle: false, hasThumbnail: false },
          other: { hasTitle: true, hasThumbnail: true },
        }
      },
    })

    expect(seenExported).toEqual(['exp'])
    expect(states.exp.exported).toBe(true)
    expect(states.exp.publication).toEqual({ hasTitle: false, hasThumbnail: false })
    expect(states.other.publication).toEqual({ hasTitle: true, hasThumbnail: true })
  })
})
