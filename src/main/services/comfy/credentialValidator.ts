import {
  INTEGRATION_CREDENTIAL_STATUS_LABELS,
  type ComfyCredentialsValidationReport,
  type HuggingFaceCredentialValidation,
  type HuggingFaceModelAccessItem,
  type IntegrationCredentialStatus,
  type RunpodCredentialValidation,
} from '../../../shared/comfy'
import { LTX_2_5_MODEL_MANIFEST } from '../../../shared/ltx25Provisioning'
import { normalizeHfToken } from './ltx25AutoProvisioner'
import { RUNPOD_API_V2_BASE } from './runpod/RunpodClientV2'

type WhoAmIPayload = {
  name?: string
  auth?: {
    type?: string
    accessToken?: {
      role?: string
      fineGrained?: {
        canReadGatedRepos?: boolean
        global?: string[]
      }
    }
  }
}

function statusLabel(status: IntegrationCredentialStatus): string {
  return INTEGRATION_CREDENTIAL_STATUS_LABELS[status]
}

/**
 * Validação gratuita (sem download, sem Pod e sem créditos) do token Hugging Face e do acesso
 * real aos 6 modelos oficiais do LTX-2.5 (5 gated em `Lightricks/LTX-2.5` + 1 público em `Comfy-Org/gemma-4`).
 * Jamais expõe o token em respostas ou mensagens de erro.
 */
export async function validateHuggingFaceLtx25Credentials(
  hfTokenRaw: string,
  fetchFn: typeof fetch = fetch,
): Promise<HuggingFaceCredentialValidation> {
  const checkedAt = new Date().toISOString()
  const token = normalizeHfToken(hfTokenRaw)
  if (!token) {
    return {
      configured: false,
      ok: false,
      status: 'not_configured',
      statusLabel: statusLabel('not_configured'),
      accountName: null,
      tokenType: null,
      modelsCheckedCount: 0,
      modelsAuthorizedCount: 0,
      models: [],
      message: 'Nenhum token Hugging Face (HF_TOKEN) configurado em Configurações → ComfyUI.',
      checkedAt,
    }
  }

  let accountName: string | null = null
  let tokenType: string | null = null
  let fineGrainedCannotReadGated = false

  try {
    const whoRes = await fetchFn('https://huggingface.co/api/whoami-v2', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    })

    if (whoRes.status === 401) {
      return {
        configured: true,
        ok: false,
        status: 'invalid_token',
        statusLabel: statusLabel('invalid_token'),
        accountName: null,
        tokenType: null,
        modelsCheckedCount: 0,
        modelsAuthorizedCount: 0,
        models: [],
        message:
          'O HF_TOKEN foi recusado pelo Hugging Face (HTTP 401). Gere um novo token Read em huggingface.co/settings/tokens.',
        checkedAt,
      }
    }

    if (whoRes.status === 403) {
      return {
        configured: true,
        ok: false,
        status: 'insufficient_permissions',
        statusLabel: statusLabel('insufficient_permissions'),
        accountName: null,
        tokenType: null,
        modelsCheckedCount: 0,
        modelsAuthorizedCount: 0,
        models: [],
        message: 'O HF_TOKEN não possui permissões suficientes na API do Hugging Face (HTTP 403).',
        checkedAt,
      }
    }

    if (whoRes.status >= 500 || !whoRes.ok) {
      return {
        configured: true,
        ok: false,
        status: 'service_unavailable',
        statusLabel: statusLabel('service_unavailable'),
        accountName: null,
        tokenType: null,
        modelsCheckedCount: 0,
        modelsAuthorizedCount: 0,
        models: [],
        message: `Serviço Hugging Face temporariamente indisponível (HTTP ${whoRes.status}).`,
        checkedAt,
      }
    }

    const whoJson = (await whoRes.json().catch(() => null)) as WhoAmIPayload | null
    accountName = typeof whoJson?.name === 'string' && whoJson.name.trim() ? whoJson.name.trim() : null
    tokenType = whoJson?.auth?.accessToken?.role?.trim() || whoJson?.auth?.type?.trim() || null
    if (
      tokenType === 'fineGrained' &&
      whoJson?.auth?.accessToken?.fineGrained?.canReadGatedRepos === false
    ) {
      fineGrainedCannotReadGated = true
    }
  } catch (err) {
    return {
      configured: true,
      ok: false,
      status: 'service_unavailable',
      statusLabel: statusLabel('service_unavailable'),
      accountName: null,
      tokenType: null,
      modelsCheckedCount: 0,
      modelsAuthorizedCount: 0,
      models: [],
      message: `Não foi possível conectar ao Hugging Face: ${err instanceof Error ? err.message : String(err)}`,
      checkedAt,
    }
  }

  // Validação gratuita via HEAD (sem baixar nenhum byte) de TODOS os 6 modelos oficiais do LTX-2.5
  const models: HuggingFaceModelAccessItem[] = await Promise.all(
    LTX_2_5_MODEL_MANIFEST.map(async (asset): Promise<HuggingFaceModelAccessItem> => {
      try {
        const res = await fetchFn(asset.url, {
          method: 'HEAD',
          redirect: 'manual',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15_000),
        })
        const ok = res.status >= 200 && res.status < 400
        return {
          id: asset.id,
          filename: asset.filename,
          hfRepo: asset.hfRepo,
          gated: asset.gated,
          ok,
          httpStatus: res.status,
          errorCode: ok ? null : res.headers.get('x-error-code') || `HTTP_${res.status}`,
        }
      } catch {
        return {
          id: asset.id,
          filename: asset.filename,
          hfRepo: asset.hfRepo,
          gated: asset.gated,
          ok: false,
          httpStatus: null,
          errorCode: 'NETWORK_ERROR',
        }
      }
    }),
  )

  const authorizedCount = models.filter((m) => m.ok).length
  if (authorizedCount === models.length) {
    return {
      configured: true,
      ok: true,
      status: 'connected_authorized',
      statusLabel: statusLabel('connected_authorized'),
      accountName,
      tokenType,
      modelsCheckedCount: models.length,
      modelsAuthorizedCount: authorizedCount,
      models,
      message: `Conectado${accountName ? ` como ${accountName}` : ''} — acesso autorizado aos ${authorizedCount}/${models.length} modelos oficiais LTX-2.5.`,
      checkedAt,
    }
  }

  const failed = models.filter((m) => !m.ok)
  const hasNetworkOr5xx = failed.some((m) => m.httpStatus == null || m.httpStatus >= 500)
  const has401 = failed.some((m) => m.httpStatus === 401)
  const has403 = failed.some((m) => m.httpStatus === 403)

  if (has401) {
    return {
      configured: true,
      ok: false,
      status: 'invalid_token',
      statusLabel: statusLabel('invalid_token'),
      accountName,
      tokenType,
      modelsCheckedCount: models.length,
      modelsAuthorizedCount: authorizedCount,
      models,
      message: `Hugging Face retornou HTTP 401 ao validar os modelos LTX-2.5 (${authorizedCount}/${models.length} autorizados).`,
      checkedAt,
    }
  }

  if (has403) {
    const isPermissionIssue =
      fineGrainedCannotReadGated ||
      failed.some((m) => /permission|scope|fine[-_]?grained|insufficient/i.test(String(m.errorCode ?? '')))
    const status: IntegrationCredentialStatus = isPermissionIssue
      ? 'insufficient_permissions'
      : 'license_pending'
    return {
      configured: true,
      ok: false,
      status,
      statusLabel: statusLabel(status),
      accountName,
      tokenType,
      modelsCheckedCount: models.length,
      modelsAuthorizedCount: authorizedCount,
      models,
      message: isPermissionIssue
        ? `Token autenticado${accountName ? ` (${accountName})` : ''}, mas sem permissão de leitura para repositórios gated (${authorizedCount}/${models.length} modelos). Habilite "Read access to contents of all public gated repos you can access" ou use um token Read.`
        : `Token autenticado${accountName ? ` (${accountName})` : ''}, mas a licença de Lightricks/LTX-2.5 está pendente (${authorizedCount}/${models.length} modelos). Aceite os termos em huggingface.co/Lightricks/LTX-2.5.`,
      checkedAt,
    }
  }

  const fallbackStatus: IntegrationCredentialStatus = hasNetworkOr5xx
    ? 'service_unavailable'
    : 'insufficient_permissions'
  return {
    configured: true,
    ok: false,
    status: fallbackStatus,
    statusLabel: statusLabel(fallbackStatus),
    accountName,
    tokenType,
    modelsCheckedCount: models.length,
    modelsAuthorizedCount: authorizedCount,
    models,
    message: `Nem todos os modelos LTX-2.5 responderam com acesso autorizado (${authorizedCount}/${models.length}).`,
    checkedAt,
  }
}

/**
 * Validação somente leitura (GET /v2/pods + GET /v2/network-volumes) da chave API do RunPod.
 * Nunca cria Pods, nunca liga GPUs e nunca consome créditos.
 */
export async function validateRunpodCredentials(
  apiKeyRaw: string,
  options?: {
    networkVolumeName?: string
    fetchFn?: typeof fetch
    baseUrl?: string
  },
): Promise<RunpodCredentialValidation> {
  const checkedAt = new Date().toISOString()
  const apiKey = (apiKeyRaw ?? '').trim()
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      status: 'not_configured',
      statusLabel: statusLabel('not_configured'),
      httpStatus: null,
      podsCount: null,
      networkVolumesCount: null,
      atlasVolumeFound: false,
      atlasVolumeSummary: null,
      message: 'Nenhuma chave da API do RunPod configurada em Configurações → ComfyUI.',
      checkedAt,
    }
  }

  const fetchFn = options?.fetchFn ?? fetch
  const base = (options?.baseUrl ?? RUNPOD_API_V2_BASE).replace(/\/+$/, '')
  const expectedVolName = (options?.networkVolumeName ?? 'AtlasStudio-LTX25').trim().toLowerCase()

  try {
    const podsRes = await fetchFn(`${base}/v2/pods`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12_000),
    })

    if (podsRes.status === 401) {
      return {
        configured: true,
        ok: false,
        status: 'invalid_token',
        statusLabel: statusLabel('invalid_token'),
        httpStatus: 401,
        podsCount: null,
        networkVolumesCount: null,
        atlasVolumeFound: false,
        atlasVolumeSummary: null,
        message: 'A chave da API do RunPod foi recusada (HTTP 401 — inválida ou revogada).',
        checkedAt,
      }
    }

    if (podsRes.status === 403) {
      return {
        configured: true,
        ok: false,
        status: 'insufficient_permissions',
        statusLabel: statusLabel('insufficient_permissions'),
        httpStatus: 403,
        podsCount: null,
        networkVolumesCount: null,
        atlasVolumeFound: false,
        atlasVolumeSummary: null,
        message: 'A chave do RunPod está autenticada, mas sem permissões suficientes para gerenciar Pods (HTTP 403).',
        checkedAt,
      }
    }

    if (podsRes.status >= 500 || !podsRes.ok) {
      return {
        configured: true,
        ok: false,
        status: 'service_unavailable',
        statusLabel: statusLabel('service_unavailable'),
        httpStatus: podsRes.status,
        podsCount: null,
        networkVolumesCount: null,
        atlasVolumeFound: false,
        atlasVolumeSummary: null,
        message: `API do RunPod indisponível no momento (HTTP ${podsRes.status}).`,
        checkedAt,
      }
    }

    const podsJson = (await podsRes.json().catch(() => null)) as { pods?: unknown[] } | unknown[] | null
    const podsArr = Array.isArray(podsJson)
      ? podsJson
      : Array.isArray((podsJson as { pods?: unknown[] } | null)?.pods)
        ? (podsJson as { pods: unknown[] }).pods
        : []

    let networkVolumesCount: number | null = null
    let atlasVolumeFound = false
    let atlasVolumeSummary: string | null = null

    try {
      const volRes = await fetchFn(`${base}/v2/network-volumes`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10_000),
      })
      if (volRes.ok) {
        const volJson = (await volRes.json().catch(() => null)) as
          | { networkVolumes?: Array<{ id?: string; name?: string; size?: number; dataCenter?: string }> }
          | Array<{ id?: string; name?: string; size?: number; dataCenter?: string }>
          | null
        const vols = Array.isArray(volJson)
          ? volJson
          : Array.isArray(volJson?.networkVolumes)
            ? volJson.networkVolumes
            : []
        networkVolumesCount = vols.length
        const match = vols.find((v) => String(v.name ?? '').trim().toLowerCase() === expectedVolName)
        if (match) {
          atlasVolumeFound = true
          atlasVolumeSummary = `${match.name ?? 'AtlasStudio-LTX25'} (${match.size ?? '?'} GB · ${match.dataCenter ?? 'DC'})`
        }
      }
    } catch {
      /* consulta opcional de volumes */
    }

    return {
      configured: true,
      ok: true,
      status: 'connected_authorized',
      statusLabel: statusLabel('connected_authorized'),
      httpStatus: 200,
      podsCount: podsArr.length,
      networkVolumesCount,
      atlasVolumeFound,
      atlasVolumeSummary,
      message: `RunPod conectado e autorizado (${podsArr.length} Pod(s)${atlasVolumeSummary ? ` · Volume ${atlasVolumeSummary}` : ''}).`,
      checkedAt,
    }
  } catch (err) {
    return {
      configured: true,
      ok: false,
      status: 'service_unavailable',
      statusLabel: statusLabel('service_unavailable'),
      httpStatus: null,
      podsCount: null,
      networkVolumesCount: null,
      atlasVolumeFound: false,
      atlasVolumeSummary: null,
      message: `Não foi possível alcançar a API do RunPod: ${err instanceof Error ? err.message : String(err)}`,
      checkedAt,
    }
  }
}

export async function validateComfyIntegrationCredentials(input: {
  runpodApiKey: string
  hfToken: string
  networkVolumeName?: string
  fetchFn?: typeof fetch
}): Promise<ComfyCredentialsValidationReport> {
  const checkedAt = new Date().toISOString()
  const [runpod, huggingFace] = await Promise.all([
    validateRunpodCredentials(input.runpodApiKey, {
      networkVolumeName: input.networkVolumeName,
      fetchFn: input.fetchFn,
    }),
    validateHuggingFaceLtx25Credentials(input.hfToken, input.fetchFn),
  ])
  return {
    checkedAt,
    runpod,
    huggingFace,
    allReadyForLtx25: runpod.ok && huggingFace.ok,
  }
}
