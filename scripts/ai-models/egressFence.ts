/**
 * Cerca de rede: o serviço só alcança o catálogo assinado e, durante um pedido,
 * o endereço de conversa do provedor escolhido. Todo o resto falha antes de sair.
 */
export type FencedProvider = 'groq' | 'cerebras' | 'sambanova' | 'cloudflare' | 'google' | 'mistral' | 'openrouter'

const ALLOWED: Readonly<Record<FencedProvider, readonly RegExp[]>> = {
  groq: [/^POST https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions$/, /^GET https:\/\/api\.groq\.com\/openai\/v1\/models$/],
  cerebras: [/^POST https:\/\/api\.cerebras\.ai\/v1\/chat\/completions$/],
  sambanova: [/^POST https:\/\/api\.sambanova\.ai\/v1\/chat\/completions$/],
  cloudflare: [/^POST https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1\/chat\/completions$/],
  google: [/^POST https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/[A-Za-z0-9._-]+:generateContent$/],
  mistral: [/^POST https:\/\/api\.mistral\.ai\/v1\/chat\/completions$/],
  openrouter: [/^POST https:\/\/openrouter\.ai\/api\/v1\/chat\/completions$/],
}
/** O que o provedor respondeu ao pedido de conversa. `status` 0: saiu, mas não houve resposta. */
export interface Upstream {
  status: number
  retryAfter: string | null
}
const CATALOG = 'GET https://api.freellmapi.co/v1/latest'

export function installEgressFence(getActive: () => FencedProvider | null, onUpstream: (upstream: Upstream) => void): void {
  const send = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null
    const url = new URL(request ? request.url : String(input))
    const target = `${(init?.method ?? request?.method ?? 'GET').toUpperCase()} ${url.origin}${url.pathname}`
    const active = getActive()
    const allowed = target === CATALOG || (active !== null && ALLOWED[active].some((rule) => rule.test(target)))
    if (!allowed) throw new Error('ATLAS_EGRESS_BLOCKED')
    // Redirecionamento não é seguido: poderia levar o pedido a outro endereço.
    const options: RequestInit = { ...init, redirect: 'manual' }
    if (!target.startsWith('POST ')) return send(input, options)
    onUpstream({ status: 0, retryAfter: null })
    const response = await send(input, options)
    onUpstream({ status: response.status, retryAfter: response.headers.get('retry-after') })
    return response
  }) as typeof fetch
}
