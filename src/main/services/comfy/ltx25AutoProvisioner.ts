import {
  LTX_2_5_MODEL_MANIFEST,
  type ComfyEnsureModelsResult,
  type Ltx25ModelAsset,
} from '../../../shared/ltx25Provisioning'
import type { ComfyClient } from './ComfyClient'

export type Ltx25ProvisionClient = Pick<
  ComfyClient,
  'listModels' | 'queueManagerModelInstall' | 'startManagerQueue'
>

export type EnsureLtx25ModelsOptions = {
  hfToken: string
  fetchFn?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  pollIntervalMs?: number
  timeoutMs?: number
  onProgress?: (status: { present: number; total: number; missing: string[] }) => void
  log?: (event: string, data?: Record<string, unknown>) => void
}

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * Remove prefixo acidental `Bearer ` ou aspas externas de um token Hugging Face colado pelo usuário,
 * sem jamais alterar tokens `hf_...` já limpos.
 */
export function normalizeHfToken(raw: string): string {
  let token = (raw ?? '').trim()
  if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
    token = token.slice(1, -1).trim()
  }
  token = token.replace(/^Bearer\s+/i, '').trim()
  return token
}

export type HuggingFaceLtx25AccessCheck = {
  configured: boolean
  ok: boolean
  status: 'ready' | 'missing_token' | 'invalid_token' | 'license_or_permission_denied' | 'network_error'
  tokenLength: number
  startsWithHfPrefix: boolean
  whoamiStatus: number | null
  whoamiAccountName: string | null
  gatedRepoStatus: number | null
  hfErrorCode: string | null
  hfErrorMessage: string | null
  message: string
}

/**
 * Diagnóstico gratuito e seguro (sem jamais expor o token) de acesso ao repositório gated
 * `Lightricks/LTX-2.5` via `whoami-v2` + `HEAD` de 1 arquivo oficial.
 */
export async function diagnoseHuggingFaceLtx25Access(
  hfToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<HuggingFaceLtx25AccessCheck> {
  const token = normalizeHfToken(hfToken)
  if (!token) {
    return {
      configured: false,
      ok: false,
      status: 'missing_token',
      tokenLength: 0,
      startsWithHfPrefix: false,
      whoamiStatus: null,
      whoamiAccountName: null,
      gatedRepoStatus: null,
      hfErrorCode: null,
      hfErrorMessage: null,
      message: 'Nenhum HF_TOKEN cadastrado em Configurações → ComfyUI.',
    }
  }

  const startsWithHfPrefix = token.startsWith('hf_')
  const probeUrl = LTX_2_5_MODEL_MANIFEST[0]!.url
  let whoamiStatus: number | null = null
  let whoamiAccountName: string | null = null

  try {
    const whoRes = await fetchFn('https://huggingface.co/api/whoami-v2', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    })
    whoamiStatus = whoRes.status
    if (whoRes.ok) {
      const payload = (await whoRes.json().catch(() => null)) as { name?: string } | null
      whoamiAccountName = typeof payload?.name === 'string' && payload.name.trim() ? payload.name.trim() : null
    }
  } catch (err) {
    return {
      configured: true,
      ok: false,
      status: 'network_error',
      tokenLength: token.length,
      startsWithHfPrefix,
      whoamiStatus: null,
      whoamiAccountName: null,
      gatedRepoStatus: null,
      hfErrorCode: null,
      hfErrorMessage: err instanceof Error ? err.message : String(err),
      message: `Não foi possível consultar o Hugging Face: ${err instanceof Error ? err.message : String(err)}`,
    }
  }

  if (whoamiStatus === 401) {
    return {
      configured: true,
      ok: false,
      status: 'invalid_token',
      tokenLength: token.length,
      startsWithHfPrefix,
      whoamiStatus,
      whoamiAccountName: null,
      gatedRepoStatus: null,
      hfErrorCode: 'InvalidToken',
      hfErrorMessage: 'Invalid credentials in Authorization header',
      message:
        'O HF_TOKEN salvo neste perfil foi recusado pelo Hugging Face (HTTP 401 — token inválido, expirado ou revogado). Gere um novo token Read em huggingface.co/settings/tokens e atualize em Configurações → ComfyUI.',
    }
  }

  try {
    const headRes = await fetchFn(probeUrl, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    })
    const gatedRepoStatus = headRes.status
    const hfErrorCode = headRes.headers.get('x-error-code')
    const hfErrorMessage = headRes.headers.get('x-error-message')

    if ((gatedRepoStatus >= 200 && gatedRepoStatus < 400) || gatedRepoStatus === 302) {
      return {
        configured: true,
        ok: true,
        status: 'ready',
        tokenLength: token.length,
        startsWithHfPrefix,
        whoamiStatus,
        whoamiAccountName,
        gatedRepoStatus,
        hfErrorCode: null,
        hfErrorMessage: null,
        message: `Acesso ao repositório gated Lightricks/LTX-2.5 validado${whoamiAccountName ? ` (conta ${whoamiAccountName})` : ''}.`,
      }
    }

    return {
      configured: true,
      ok: false,
      status: gatedRepoStatus === 401 ? 'invalid_token' : 'license_or_permission_denied',
      tokenLength: token.length,
      startsWithHfPrefix,
      whoamiStatus,
      whoamiAccountName,
      gatedRepoStatus,
      hfErrorCode,
      hfErrorMessage,
      message:
        `Token Hugging Face autenticado${whoamiAccountName ? ` (${whoamiAccountName})` : ''}, mas o acesso a Lightricks/LTX-2.5 retornou HTTP ${gatedRepoStatus}` +
        `${hfErrorCode ? ` (${hfErrorCode})` : ''}. Confirme a aceitação da licença em huggingface.co/Lightricks/LTX-2.5 e, se for token Fine-grained, habilite leitura de repositórios públicos gated.`,
    }
  } catch (err) {
    return {
      configured: true,
      ok: false,
      status: 'network_error',
      tokenLength: token.length,
      startsWithHfPrefix,
      whoamiStatus,
      whoamiAccountName,
      gatedRepoStatus: null,
      hfErrorCode: null,
      hfErrorMessage: err instanceof Error ? err.message : String(err),
      message: `Falha de rede ao testar Lightricks/LTX-2.5: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

/**
 * Converte um link `/resolve/main/...` do Hugging Face na URL pré-assinada do CDN (302 Location),
 * permitindo que o ComfyUI-Manager no Pod baixe modelos gated (`Lightricks/LTX-2.5`) sem precisar
 * ter `HF_TOKEN` configurado nas variáveis de ambiente do container.
 */
export async function resolveHuggingFaceSignedUrl(
  url: string,
  hfToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const token = normalizeHfToken(hfToken)
  let current = url
  for (let hop = 0; hop < 4; hop += 1) {
    const headers: Record<string, string> = {}
    if (token && /^https:\/\/([^/]+\.)?huggingface\.co\//i.test(current)) {
      headers.Authorization = `Bearer ${token}`
    }
    const response = await fetchFn(current, {
      method: 'HEAD',
      redirect: 'manual',
      headers,
      signal: AbortSignal.timeout(20_000),
    })

    if (response.status === 401 || response.status === 403) {
      const hfCode = response.headers.get('x-error-code')
      const hfMsg = response.headers.get('x-error-message')
      const detail = [hfCode, hfMsg].filter(Boolean).join(': ')
      throw new Error(
        `O Hugging Face recusou o acesso ao modelo (${response.status}${detail ? ` — ${detail}` : ''}). Confira o HF_TOKEN e aceite a licença em huggingface.co/Lightricks/LTX-2.5.`,
      )
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) break
      const resolved = new URL(location, current).toString()
      // Assim que sair do domínio huggingface.co (ex.: *.cdn.hf.co / cas-bridge), a URL já está assinada.
      if (!/^https:\/\/([^/]+\.)?huggingface\.co\//i.test(resolved)) {
        return resolved
      }
      current = resolved
      continue
    }

    if (response.ok) return current
    throw new Error(`Falha ao resolver URL do modelo no Hugging Face (HTTP ${response.status}).`)
  }
  return current
}

export async function listMissingLtx25Models(
  client: Pick<ComfyClient, 'listModels'>,
  manifest: readonly Ltx25ModelAsset[] = LTX_2_5_MODEL_MANIFEST,
): Promise<{ present: Ltx25ModelAsset[]; missing: Ltx25ModelAsset[] }> {
  const folders = [...new Set(manifest.map((item) => item.folder))]
  const byFolder = new Map<string, string[]>()
  await Promise.all(
    folders.map(async (folder) => {
      const listed = await client.listModels(folder)
      byFolder.set(folder, listed)
    }),
  )

  const present: Ltx25ModelAsset[] = []
  const missing: Ltx25ModelAsset[] = []
  for (const item of manifest) {
    const listed = byFolder.get(item.folder) ?? []
    const found = listed.some(
      (entry) => entry === item.filename || entry.endsWith(`/${item.filename}`) || entry.endsWith(`\\${item.filename}`),
    )
    if (found) present.push(item)
    else missing.push(item)
  }
  return { present, missing }
}

/**
 * Garante que os 6 modelos do LTX 2.5 estejam instalados no Pod:
 * 1) Confere `GET /models/{pasta}`; se todos já estiverem lá, retorna em milissegundos.
 * 2) Para os ausentes, gera URLs pré-assinadas no Hugging Face com `hfToken` e enfileira no ComfyUI-Manager.
 * 3) Dispara a fila do Manager e aguarda até todos aparecerem em `GET /models/{pasta}` (quando `wait=true`).
 */
export async function ensureLtx25ModelsInstalled(
  client: Ltx25ProvisionClient,
  options: EnsureLtx25ModelsOptions & { waitForCompletion?: boolean },
): Promise<ComfyEnsureModelsResult> {
  const total = LTX_2_5_MODEL_MANIFEST.length
  const initial = await listMissingLtx25Models(client)
  if (initial.missing.length === 0) {
    return {
      ok: true,
      alreadyPresent: total,
      queued: 0,
      total,
      missing: [],
      message: `Todos os ${total} componentes do LTX 2.5 já estão prontos no Pod.`,
    }
  }

  const hfToken = normalizeHfToken(options.hfToken)
  if (!hfToken && initial.missing.some((m) => m.gated)) {
    return {
      ok: false,
      alreadyPresent: initial.present.length,
      queued: 0,
      total,
      missing: initial.missing.map((m) => m.filename),
      message: `Faltam ${initial.missing.length}/${total} modelos LTX 2.5 no Pod. Salve o Token Hugging Face (HF_TOKEN) em Configurações → ComfyUI para baixar sozinho.`,
    }
  }

  const fetchFn = options.fetchFn ?? fetch
  options.log?.('comfy.ltx25.provision.start', {
    alreadyPresent: initial.present.length,
    missing: initial.missing.map((m) => m.filename),
  })

  for (const asset of initial.missing) {
    const signedUrl = await resolveHuggingFaceSignedUrl(asset.url, hfToken, fetchFn)
    await client.queueManagerModelInstall({
      name: asset.name,
      type: asset.folder,
      base: 'LTX-2.5',
      save_path: asset.folder,
      description: 'LTX 2.5 auto-provisioned by Atlas Studio',
      reference: `https://huggingface.co/${asset.hfRepo}`,
      filename: asset.filename,
      url: signedUrl,
    })
  }

  await client.startManagerQueue()

  if (options.waitForCompletion === false) {
    return {
      ok: true,
      alreadyPresent: initial.present.length,
      queued: initial.missing.length,
      total,
      missing: initial.missing.map((m) => m.filename),
      message: `Download de ${initial.missing.length} componente(s) LTX 2.5 iniciado no Pod (${initial.present.length}/${total} já presentes).`,
    }
  }

  const sleep = options.sleep ?? defaultSleep
  const pollMs = options.pollIntervalMs ?? 5_000
  const deadline = Date.now() + (options.timeoutMs ?? 25 * 60_000)

  options.onProgress?.({
    present: initial.present.length,
    total,
    missing: initial.missing.map((m) => m.filename),
  })

  while (Date.now() <= deadline) {
    await sleep(pollMs)
    const check = await listMissingLtx25Models(client)
    options.onProgress?.({
      present: check.present.length,
      total,
      missing: check.missing.map((m) => m.filename),
    })
    if (check.missing.length === 0) {
      options.log?.('comfy.ltx25.provision.done', { total })
      return {
        ok: true,
        alreadyPresent: initial.present.length,
        queued: initial.missing.length,
        total,
        missing: [],
        message: `Todos os ${total} componentes do LTX 2.5 foram baixados e estão prontos!`,
      }
    }
  }

  const finalCheck = await listMissingLtx25Models(client)
  return {
    ok: finalCheck.missing.length === 0,
    alreadyPresent: initial.present.length,
    queued: initial.missing.length,
    total,
    missing: finalCheck.missing.map((m) => m.filename),
    message:
      finalCheck.missing.length === 0
        ? `Todos os ${total} componentes do LTX 2.5 estão prontos!`
        : `Tempo esgotado aguardando download no Pod. Ainda faltam: ${finalCheck.missing.map((m) => m.filename).join(', ')}.`,
  }
}
