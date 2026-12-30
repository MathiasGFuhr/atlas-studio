import { describe, expect, it } from 'vitest'
import type { ProductionPublicationDraft } from '@shared/productionCenter'
import type { ReleaseTexts } from '@shared/releasePackage'
import { applyReleaseFillToCalendarForm, applyReleaseFillToDraft, buildReleaseFill } from './releaseAutoFill'

const emptyDraft: ProductionPublicationDraft = { title: '', description: '', tags: '', notes: 'Anotação manual' }
const texts: ReleaseTexts = {
  titles: [
    { title: 'I Missed My Exit on Purpose — Maggie Holloway', angle: 'identidade', reason: 'gancho da letra', strategy: 'identity' },
    { title: 'Leave That On The Radio | Maggie Holloway', angle: 'emoção', reason: 'clima do refrão', strategy: 'emotion' },
    { title: 'Why She Stayed In The Main Lane — Maggie Holloway', angle: 'curiosidade', reason: 'tensão leve', strategy: 'curiosity' },
  ],
  recommended: { title: 'Leave That On The Radio | Maggie Holloway', reason: 'mais natural' },
  description: 'Sun on the dash.\n\nABOUT THE SONG\nWindows down.',
  tags: 'Maggie Holloway, I Missed My Exit, driving song',
  provider: 'Codex',
  memoriesUsed: 0,
  generatedAt: '2026-12-30T01:00:00.000Z',
}

describe('Preenchimento automático da publicação', () => {
  it('preenche título recomendado, descrição e tags após gerar textos preservando notas da produção', () => {
    const patch = buildReleaseFill(texts, 'all')
    expect(patch).not.toBeNull()
    const { next, changed } = applyReleaseFillToDraft(emptyDraft, patch!)
    expect(changed).toBe(true)
    expect(next).toEqual({
      title: 'Leave That On The Radio | Maggie Holloway',
      description: texts.description,
      tags: texts.tags,
      notes: 'Anotação manual',
    })
  })

  it('ao abrir com pacote já pronto, preenche automaticamente apenas os campos vazios sem sobrescrever rascunho salvo', () => {
    const patch = buildReleaseFill(texts, 'initial')!
    const fromEmpty = applyReleaseFillToDraft(emptyDraft, patch)
    expect(fromEmpty.changed).toBe(true)
    expect(fromEmpty.next.title).toBe('Leave That On The Radio | Maggie Holloway')
    expect(fromEmpty.next.description).toBe(texts.description)
    expect(fromEmpty.next.tags).toBe(texts.tags)

    const partial: ProductionPublicationDraft = { title: 'Meu Título Editado', description: '', tags: '', notes: 'ok' }
    const fromPartial = applyReleaseFillToDraft(partial, patch)
    expect(fromPartial.changed).toBe(true)
    expect(fromPartial.next).toEqual({
      title: 'Meu Título Editado',
      description: texts.description,
      tags: texts.tags,
      notes: 'ok',
    })

    const saved: ProductionPublicationDraft = { title: 'Salvo', description: 'Desc salva', tags: 'tag salva', notes: 'ok' }
    const fromSaved = applyReleaseFillToDraft(saved, patch)
    expect(fromSaved.changed).toBe(false)
    expect(fromSaved.next).toBe(saved)
  })

  it('ao trocar o título escolhido na lista, atualiza o título e completa descrição e tags se estiverem vazios', () => {
    const patch = buildReleaseFill(texts, 'title', texts.titles[2]!.title)!
    const filled = applyReleaseFillToDraft(emptyDraft, patch)
    expect(filled.changed).toBe(true)
    expect(filled.next.title).toBe(texts.titles[2]!.title)
    expect(filled.next.description).toBe(texts.description)
    expect(filled.next.tags).toBe(texts.tags)

    const withEditedDesc: ProductionPublicationDraft = {
      title: 'Título anterior',
      description: 'Descrição editada à mão',
      tags: 'minha tag',
      notes: 'nota',
    }
    const swapped = applyReleaseFillToDraft(withEditedDesc, patch)
    expect(swapped.changed).toBe(true)
    expect(swapped.next).toEqual({
      title: texts.titles[2]!.title,
      description: 'Descrição editada à mão',
      tags: 'minha tag',
      notes: 'nota',
    })
  })

  it('ao gerar outra descrição, atualiza descrição e tags mantendo o título já preenchido', () => {
    const updatedTexts = { ...texts, description: 'Nova descrição', tags: 'novas tags' }
    const patch = buildReleaseFill(updatedTexts, 'description')!
    const existing: ProductionPublicationDraft = { title: 'Título escolhido', description: 'Antiga', tags: 'antigas', notes: 'nota' }
    const result = applyReleaseFillToDraft(existing, patch)
    expect(result.changed).toBe(true)
    expect(result.next).toEqual({
      title: 'Título escolhido',
      description: 'Nova descrição',
      tags: 'novas tags',
      notes: 'nota',
    })

    const fromEmpty = applyReleaseFillToDraft(emptyDraft, patch)
    expect(fromEmpty.next.title).toBe('Leave That On The Radio | Maggie Holloway')
    expect(fromEmpty.next.description).toBe('Nova descrição')
    expect(fromEmpty.next.tags).toBe('novas tags')
  })

  it('preenche também o formulário de vídeo do calendário respeitando o motivo da ação', () => {
    const generated = applyReleaseFillToCalendarForm({ title: '', description: '' }, buildReleaseFill(texts, 'all')!)
    expect(generated.changed).toBe(true)
    expect(generated.next).toEqual({ title: 'Leave That On The Radio | Maggie Holloway', description: texts.description })

    const existing = { title: 'Já salvo', description: 'Desc salva' }
    expect(applyReleaseFillToCalendarForm(existing, buildReleaseFill(texts, 'initial')!).changed).toBe(false)

    const picked = applyReleaseFillToCalendarForm(existing, buildReleaseFill(texts, 'title', texts.titles[0]!.title)!)
    expect(picked.next).toEqual({ title: texts.titles[0]!.title, description: 'Desc salva' })
  })
})
