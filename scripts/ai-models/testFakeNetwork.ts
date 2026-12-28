import fs from 'node:fs'

const { ATLAS_FAKE_MODE: mode = 'ok', ATLAS_FAKE_FAIL: failing = '', ATLAS_FAKE_LOG: log = '', ATLAS_FAKE_CATALOG: catalog = '', ATLAS_FAKE_MARK: mark = '' } = process.env
const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  fs.appendFileSync(log, `${init?.method ?? 'GET'} ${url.hostname}${url.pathname}\n`)
  if (url.hostname === 'api.freellmapi.co') {
    if (!catalog) throw new TypeError('fetch failed')
    return new Response(fs.readFileSync(catalog), { headers: { 'x-catalog-signature': fs.readFileSync(`${catalog}.sig`, 'utf8') } })
  }
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 1500))
  const active = failing && !url.hostname.includes(failing) ? 'ok' : mode
  if (active === '401') return json(401, { error: { message: `Invalid API Key ${mark}` } })
  if (active === '429') return json(429, { error: { message: `Rate limit ${mark}` } }, { 'retry-after': '120' })
  if (active === '429sem') return json(429, { error: { message: `Too many requests ${mark}` } })
  if (active === '403') return json(403, { error: { message: `model access not permitted ${mark}` } })
  if (active === '500') return json(500, { error: { message: `boom ${mark}` } })
  if (active === 'net') throw new TypeError('fetch failed')
  if (active === 'redirect') return new Response(null, { status: 302, headers: { location: 'https://example.com/' } })
  if (url.hostname === 'generativelanguage.googleapis.com') {
    return json(200, {
      candidates: [{ content: { role: 'model', parts: [{ text: `OK ${mark}` }] }, finishReason: 'STOP' }],
      ...(active === 'nousage' ? {} : { usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 } }),
    })
  }
  return json(200, {
    id: 'x', object: 'chat.completion', created: 1, model: 'openai/gpt-oss-20b',
    choices: [{ index: 0, message: { role: 'assistant', content: `OK ${mark}` }, finish_reason: 'stop' }],
    ...(active === 'nousage' ? {} : { usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } }),
  })
}) as typeof fetch
