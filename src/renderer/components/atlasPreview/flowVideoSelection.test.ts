import { describe, expect, it } from 'vitest'
import {
  EMPTY_FLOW_VIDEO_ACCOUNT,
  flowVideoAccountStatusMessage,
  reconcileFlowVideoSelection,
  resolveInitialFlowVideoSelection,
} from './flowVideoSelection'

const NON_ADMIN_MODELS = [
  { id: 'Veo 3.1 - Lite', label: 'Veo 3.1 - Lite (com áudio)' },
  { id: 'Veo 3.1 - Fast', label: 'Veo 3.1 - Fast (com áudio)' },
  { id: 'Veo 3.1 - Quality', label: 'Veo 3.1 - Quality (com áudio)' },
]

const ADMIN_MODELS = [
  { id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]' },
  ...NON_ADMIN_MODELS,
]

describe('flowVideoSelection', () => {
  it('em conta comum com vários modelos exige marcar explicitamente quando nada foi salvo', () => {
    const state = resolveInitialFlowVideoSelection(null, NON_ADMIN_MODELS)
    expect(state).toEqual({
      selectedId: '',
      unavailableSavedModel: null,
      canConfirm: false,
    })
  })

  it('quando a conta tem apenas 1 modelo disponível, já deixa marcado', () => {
    const state = resolveInitialFlowVideoSelection(null, [NON_ADMIN_MODELS[1]!])
    expect(state).toEqual({
      selectedId: 'Veo 3.1 - Fast',
      unavailableSavedModel: null,
      canConfirm: true,
    })
  })

  it('em conta admin preserva o Lower Priority salvo quando disponível na conta', () => {
    const state = resolveInitialFlowVideoSelection('Veo 3.1 - Lite [Lower Priority]', ADMIN_MODELS)
    expect(state).toEqual({
      selectedId: 'Veo 3.1 - Lite [Lower Priority]',
      unavailableSavedModel: null,
      canConfirm: true,
    })
  })

  it('em conta comum avisa e bloqueia confirmação quando o clipe tinha Lower Priority salvo', () => {
    const state = resolveInitialFlowVideoSelection('Veo 3.1 - Lite [Lower Priority]', NON_ADMIN_MODELS)
    expect(state).toEqual({
      selectedId: '',
      unavailableSavedModel: 'Veo 3.1 - Lite [Lower Priority]',
      canConfirm: false,
    })

    // Assim que o usuário marca um modelo disponível da conta, a geração libera mantendo o aviso do anterior.
    const picked = reconcileFlowVideoSelection(
      'Veo 3.1 - Fast',
      'Veo 3.1 - Lite [Lower Priority]',
      NON_ADMIN_MODELS,
    )
    expect(picked).toEqual({
      selectedId: 'Veo 3.1 - Fast',
      unavailableSavedModel: 'Veo 3.1 - Lite [Lower Priority]',
      canConfirm: true,
    })
  })

  it('explica claramente quando o Flow não está conectado ou está ocupado', () => {
    expect(flowVideoAccountStatusMessage({ ...EMPTY_FLOW_VIDEO_ACCOUNT, loading: true })).toMatch(/Consultando/)
    expect(
      flowVideoAccountStatusMessage({ ...EMPTY_FLOW_VIDEO_ACCOUNT, connected: true, authenticated: true, busyWithRunningJob: true }),
    ).toMatch(/ocupado/)
    expect(
      flowVideoAccountStatusMessage({ ...EMPTY_FLOW_VIDEO_ACCOUNT, connected: false, authenticated: false }),
    ).toMatch(/Configurações/)
  })
})
