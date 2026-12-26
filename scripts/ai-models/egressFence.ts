/**
 * Cerca de rede: o serviço só alcança o catálogo assinado e, durante um pedido,
 * o endereço de conversa do provedor escolhido. Todo o resto falha antes de sair.
 */
export type FencedProvider = 'groq' | 'cloudflare'

const ALLOWED: Readonly<Record<FencedProvider, readonly RegExp[]>> = {
  groq: [/^POST https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions$/, /^GET https:\/\/api\.groq\.com\/openai\/v1\/models$/],
  cloudflare: [/^POST https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1\/chat\/completions$/],
}
const CATALOG = 'GET https://api.freellmapi.co/v1/latest'

export function installEgressFence(getActive: () => FencedProvider | null): void {
  const send = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null
    const url = new URL(request ? request.url : String(input))
    const target = `${(init?.method ?? request?.method ?? 'GET').toUpperCase()} ${url.origin}${url.pathname}`
    const active = getActive()
    const allowed = target === CATALOG || (active !== null && ALLOWED[active].some((rule) => rule.test(target)))
    if (!allowed) throw new Error('ATLAS_EGRESS_BLOCKED')
    // Redirecionamento não é seguido: poderia levar o pedido a outro endereço.
    return send(input, { ...init, redirect: 'manual' })
  }) as typeof fetch
}
