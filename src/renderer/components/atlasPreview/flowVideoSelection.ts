import {
  findAccountFlowVideoModel,
  type AccountFlowVideoModels,
  type FlowProviderModelOption,
} from '../../../shared/flowVideo'

export interface FlowVideoAccountState extends AccountFlowVideoModels {
  loading: boolean
  error: string | null
}

export const EMPTY_FLOW_VIDEO_ACCOUNT: FlowVideoAccountState = {
  models: [],
  discoveredLive: false,
  connected: false,
  authenticated: false,
  authHint: null,
  busyWithRunningJob: false,
  loading: false,
  error: null,
}

export interface FlowVideoSelectionState {
  /** Modelo atualmente marcado (sempre um ID presente em `models`, ou '' enquanto o usuário precisa marcar). */
  selectedId: string
  /** Modelo salvo anteriormente que não existe na conta conectada (ex.: Lower Priority em conta comum). */
  unavailableSavedModel: string | null
  /** True quando há um modelo disponível marcado e pronto para gerar. */
  canConfirm: boolean
}

/** Resolve qual modelo começa marcado ao abrir a confirmação de vídeo, nunca escolhendo modelos fora da conta atual. */
export function resolveInitialFlowVideoSelection(
  savedModel: string | null | undefined,
  models: readonly FlowProviderModelOption[],
): FlowVideoSelectionState {
  const saved = savedModel?.trim() || null
  if (models.length === 0) {
    return { selectedId: '', unavailableSavedModel: null, canConfirm: false }
  }
  if (saved) {
    const matched = findAccountFlowVideoModel(saved, models)
    if (matched) {
      return { selectedId: matched.id, unavailableSavedModel: null, canConfirm: true }
    }
    const only = models.length === 1 ? models[0]!.id : ''
    return { selectedId: only, unavailableSavedModel: saved, canConfirm: Boolean(only) }
  }
  if (models.length === 1) {
    return { selectedId: models[0]!.id, unavailableSavedModel: null, canConfirm: true }
  }
  return { selectedId: '', unavailableSavedModel: null, canConfirm: false }
}

/** Mantém a escolha do usuário se ela continuar disponível após uma atualização; caso contrário recalcula com segurança. */
export function reconcileFlowVideoSelection(
  currentSelectedId: string,
  savedModel: string | null | undefined,
  models: readonly FlowProviderModelOption[],
): FlowVideoSelectionState {
  const matchedCurrent = findAccountFlowVideoModel(currentSelectedId, models)
  if (matchedCurrent) {
    const saved = savedModel?.trim() || null
    const unavailableSavedModel = saved && !findAccountFlowVideoModel(saved, models) ? saved : null
    return { selectedId: matchedCurrent.id, unavailableSavedModel, canConfirm: true }
  }
  return resolveInitialFlowVideoSelection(savedModel, models)
}

/** Mensagem direta quando os modelos reais da conta Google Flow ainda não puderam ser listados. */
export function flowVideoAccountStatusMessage(account: FlowVideoAccountState): string {
  if (account.loading) return 'Consultando os modelos disponíveis na sua conta Google Flow…'
  if (account.error) return account.error
  if (account.busyWithRunningJob) {
    return 'O Google Flow está ocupado com outra geração agora. Aguarde concluir e clique em Atualizar para listar os modelos da sua conta.'
  }
  if (!account.connected || !account.authenticated) {
    return (
      account.authHint ||
      'Conecte e faça login na sua conta Google Flow em Configurações → Atlas Flow para listar os modelos disponíveis.'
    )
  }
  return 'Nenhum modelo de vídeo foi encontrado na sua conta Google Flow. Clique em Atualizar ou confira a conexão em Configurações.'
}
