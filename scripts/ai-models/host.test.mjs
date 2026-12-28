import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const electron = createRequire(import.meta.url)('electron')
const testDir = path.join(root, 'build-runtime', 'ai-models-test')
const bundle = path.join(testDir, 'service-test.mjs')
const catalog = path.join(testDir, 'catalog.json')
const MARK = 'MARCADOR-SECRETO'
const GROQ_KEY = 'gsk_chaveFalsaDeTeste1234567890'
const CF_KEY = `${'ab12'.repeat(8)}:token-falso-de-teste-1234567890abcd`
const KEYS = [{ provider: 'groq', key: GROQ_KEY }, { provider: 'cloudflare', key: CF_KEY }]
const GROQ = 'groq:openai/gpt-oss-20b'
const CF = 'cloudflare:@cf/openai/gpt-oss-20b'
const dirs = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const newDir = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ia-')); dirs.push(dir); return dir }
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const children = []
after(async () => { for (const child of children) child.kill(); await sleep(200); for (const dir of dirs) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* Windows ainda segura o arquivo */ } } })

const childEnv = (dir, extra = {}) => ({
  SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production',
  FREEAPI_ENV_PATH: path.join(dir, 'nao-existe.env'), ATLAS_FAKE_LOG: path.join(dir, 'rede.txt'), ATLAS_FAKE_CATALOG: catalog, ATLAS_FAKE_MARK: MARK, ...extra,
})

async function start({ dir = newDir(), masterKey = 'cd'.repeat(32), keys = KEYS, sync = true, env = {} } = {}) {
  const child = spawn(electron, [bundle], { env: childEnv(dir, env), windowsHide: true })
  children.push(child)
  const messages = []
  let raw = ''
  child.stdout.on('data', (chunk) => {
    raw += chunk
    for (const line of String(chunk).split('\n')) if (line.startsWith('@@')) messages.push(JSON.parse(line.slice(2)))
  })
  child.stderr.on('data', (chunk) => { raw += chunk })
  const wait = async (type) => {
    for (let i = 0; i < 400; i += 1) {
      const found = messages.find((message) => message.t === type)
      if (found) return found
      if (child.exitCode !== null) break
      await sleep(50)
    }
    throw new Error(`sem ${type}; saída: ${raw.slice(0, 600)}`)
  }
  const token = crypto.randomBytes(32).toString('hex')
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`)
  send({ t: 'init', dbPath: path.join(dir, 'service.db'), masterKey, token, keys })
  const ready = await wait('ready')
  const synced = sync ? (send({ t: 'sync', id: 's' }), await wait('sync')) : null
  fs.writeFileSync(path.join(dir, 'rede.txt'), '')
  const call = (route, { method = 'GET', key = token, body } = {}) => fetch(`http://127.0.0.1:${ready.port}${route}`, {
    method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  })
  return {
    child, dir, ready, synced, wait, send, call, output: () => raw,
    chat: (model, extra = {}) => call('/v1/chat/completions', { method: 'POST', body: { model, max_tokens: 64, messages: [{ role: 'user', content: `diga OK ${MARK}` }], ...extra } }),
    network: () => fs.readFileSync(path.join(dir, 'rede.txt'), 'utf8').trim().split('\n').filter(Boolean),
    async stop() {
      const closed = new Promise((resolve) => child.once('exit', resolve))
      const began = Date.now()
      child.stdin.end()
      return { code: await closed, ms: Date.now() - began }
    },
  }
}

test('só atende a rota de conversa, com a senha da sessão', async () => {
  const service = await start()
  assert.equal((await service.call('/v1/chat/completions', { method: 'POST', key: 'errada', body: { model: GROQ, messages: [] } })).status, 401)
  for (const route of ['/', '/api/keys', '/v1/models', '/api/ping']) assert.equal((await service.call(route)).status, 404, route)
  for (const model of ['auto', 'openai/gpt-oss-20b', 'groq/openai/gpt-oss-20b', 'gemini:x']) assert.equal((await service.chat(model)).status, 400, model)
  assert.equal((await service.chat(GROQ, { messages: [{ role: 'user', content: [{ type: 'image_url' }] }] })).status, 400)
  assert.equal((await service.chat(GROQ, { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.jpg' } }] }] })).status, 400)
  assert.deepEqual(service.network(), [])
  assert.equal((await service.chat('groq:qwen/qwen3.8-27b', {
    tools: [{ type: 'function', function: { name: 'get_timeline', description: 'Lê timeline', parameters: { type: 'object', properties: {} } } }],
    tool_choice: 'auto',
    messages: [
      { role: 'system', content: 'Diretor' },
      { role: 'user', content: [{ type: 'text', text: 'Veja' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA==' } }] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_timeline', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', name: 'get_timeline', content: '{"ok":true}' },
    ],
  })).status, 200)
  service.send({ t: 'models', id: 'm', provider: 'groq' })
  assert.ok((await service.wait('models')).models.includes('openai/gpt-oss-20b'))
  assert.equal((await service.stop()).code, 0)
})

test('o catálogo não liga nenhum provedor e chave não enviada some', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const platforms = (dir) => { const db = new DatabaseSync(path.join(dir, 'service.db'), { readOnly: true }); const rows = db.prepare('SELECT platform FROM api_keys ORDER BY platform').all().map((row) => row.platform); db.close(); return rows }
  const first = await start()
  assert.equal(first.synced.ok, true)
  assert.ok(first.synced.catalogVersion)
  await first.stop()
  assert.deepEqual(platforms(first.dir), ['cloudflare', 'groq'])
  const second = await start({ dir: first.dir, keys: [KEYS[0]], sync: false })
  assert.equal(second.ready.catalogVersion, first.synced.catalogVersion)
  assert.equal((await second.chat(CF)).ok, false)
  assert.deepEqual(second.network(), [])
  await second.stop()
  assert.deepEqual(platforms(first.dir), ['groq'])
})

test('falha em um provedor nunca chega ao outro', async () => {
  for (const [failing, model, other] of [['groq', GROQ, 'cloudflare'], ['cloudflare', CF, 'groq']]) {
    const service = await start({ env: { ATLAS_FAKE_MODE: '500', ATLAS_FAKE_FAIL: failing } })
    const reply = await service.chat(model)
    assert.equal(reply.status, 502)
    assert.equal((await reply.json()).error.code, 'upstream_failed')
    assert.ok(service.network().length > 0)
    assert.ok(service.network().every((line) => !line.includes(other)), service.network().join())
    await service.stop()
  }
})

test('sucesso informa quem respondeu e sai só pelo endereço de conversa', async () => {
  const GOOGLE_KEY = ['AIzaSy', 'FakeGoogleKey', '0000000000000000'].join('')
  const MISTRAL_KEY = ['chave', 'falsa', 'teste', 'mistral', '00000000'].join('-')
  const OR_KEY = ['sk-or-v1-', 'fake-openrouter-', '000000000000'].join('')
  const CEREBRAS_KEY = ['csk-', 'fake-cerebras-test-', '0000000000'].join('')
  const SAMBANOVA_KEY = ['sambanova', 'fake', 'test', '000000000000'].join('-')
  const service = await start({
    keys: [
      ...KEYS,
      { provider: 'google', key: GOOGLE_KEY },
      { provider: 'mistral', key: MISTRAL_KEY },
      { provider: 'openrouter', key: OR_KEY },
      { provider: 'cerebras', key: CEREBRAS_KEY },
      { provider: 'sambanova', key: SAMBANOVA_KEY },
    ],
  })
  const cases = [
    [GROQ, 'groq/openai/gpt-oss-20b', 'POST api.groq.com/openai/v1/chat/completions'],
    ['cerebras:qwen-3.8-27b', 'cerebras/qwen-3.8-27b', 'POST api.cerebras.ai/v1/chat/completions'],
    ['sambanova:gemma-4-31B-it', 'sambanova/gemma-4-31B-it', 'POST api.sambanova.ai/v1/chat/completions'],
    [CF, 'cloudflare/@cf/openai/gpt-oss-20b', `POST api.cloudflare.com/client/v4/accounts/${'ab12'.repeat(8)}/ai/v1/chat/completions`],
    ['google:gemini-3.5-flash-lite', 'google/gemini-3.5-flash-lite', 'POST generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'],
    ['mistral:ministral-8b-latest', 'mistral/ministral-8b-latest', 'POST api.mistral.ai/v1/chat/completions'],
    ['openrouter:nvidia/nemotron-3.5-lightning:free', 'openrouter/nvidia/nemotron-3.5-lightning:free', 'POST openrouter.ai/api/v1/chat/completions'],
  ]
  for (const [model, via, destination] of cases) {
    fs.writeFileSync(path.join(service.dir, 'rede.txt'), '')
    const reply = await service.chat(model)
    assert.equal(reply.status, 200, model)
    assert.equal(reply.headers.get('x-routed-via'), via, model)
    assert.equal((await reply.json()).usage.total_tokens, 18, model)
    assert.deepEqual(service.network(), [destination], model)
  }
  await service.stop()
})

test('provedores diretos funcionam sem catálogo e devolvem status real do provedor', async () => {
  const CEREBRAS_KEY = ['csk-', 'fake-cerebras-direct-', '00000000'].join('')
  const SAMBANOVA_KEY = ['sambanova', 'direct', 'test', '0000000000'].join('-')
  const okService = await start({
    sync: false,
    keys: [{ provider: 'cerebras', key: CEREBRAS_KEY }, { provider: 'sambanova', key: SAMBANOVA_KEY }],
    env: { ATLAS_FAKE_CATALOG: '' },
  })
  assert.equal(okService.ready.catalogVersion, null)
  const r1 = await okService.chat('cerebras:gpt-oss-120b')
  assert.equal(r1.status, 200)
  assert.equal(r1.headers.get('x-routed-via'), 'cerebras/gpt-oss-120b')
  assert.equal(r1.headers.get('x-atlas-upstream'), '200')
  const r2 = await okService.chat('sambanova:gpt-oss-120b')
  assert.equal(r2.status, 200)
  assert.equal(r2.headers.get('x-routed-via'), 'sambanova/gpt-oss-120b')
  assert.equal(r2.headers.get('x-atlas-upstream'), '200')
  await okService.stop()

  const errExpected = { 401: [502, 'provider_authentication_failed', '401', null], 429: [429, 'rate_limit_exceeded', '429', '120'], redirect: [502, 'upstream_failed', '302', null] }
  for (const [mode, [status, code, upstream, retryAfter]] of Object.entries(errExpected)) {
    const svc = await start({
      sync: false,
      keys: [{ provider: 'cerebras', key: CEREBRAS_KEY }],
      env: { ATLAS_FAKE_CATALOG: '', ATLAS_FAKE_MODE: mode },
    })
    const reply = await svc.chat('cerebras:gpt-oss-120b')
    assert.equal(reply.status, status, mode)
    assert.equal((await reply.json()).error.code, code, mode)
    assert.equal(reply.headers.get('x-atlas-upstream'), upstream, mode)
    assert.equal(reply.headers.get('retry-after'), retryAfter, mode)
    await svc.stop()
  }
})

test('devolve recusa, limite, rede e estimativa de forma reconhecível', async () => {
  const expected = { 401: [502, 'provider_authentication_failed'], 429: [429, 'rate_limit_exceeded'], net: [502, 'upstream_failed'], redirect: [502, undefined] }
  await Promise.all(Object.entries(expected).map(async ([mode, [status, code]]) => {
    const service = await start({ env: { ATLAS_FAKE_MODE: mode } })
    const reply = await service.chat(GROQ)
    assert.equal(reply.status, status, mode)
    assert.equal((await reply.json()).error.code, code, mode)
    if (mode === '429') assert.equal(reply.headers.get('retry-after'), '120')
    assert.ok(service.network().every((line) => line.includes('api.groq.com')), service.network().join())
    await service.stop()
  }))
  const service = await start({ env: { ATLAS_FAKE_MODE: 'nousage' } })
  assert.equal((await (await service.chat(GROQ)).json()).usage.estimated, true)
  await service.stop()
})

test('informa o que o provedor respondeu, sem pausa inventada pelo serviço', async () => {
  const expected = { ok: ['200', null], 429: ['429', '120'], '429sem': ['429', null], 403: ['403', null], 500: ['500', null], net: ['0', null] }
  await Promise.all(Object.entries(expected).map(async ([mode, [upstream, retryAfter]]) => {
    const service = await start({ env: { ATLAS_FAKE_MODE: mode } })
    // Falhar uma vez não pode impedir o pedido seguinte de sair.
    for (const attempt of [1, 2]) {
      const reply = await service.chat(GROQ)
      await reply.text()
      assert.equal(reply.headers.get('x-atlas-upstream'), upstream, `${mode} ${attempt}`)
      assert.equal(reply.headers.get('retry-after'), retryAfter, `${mode} ${attempt}`)
    }
    assert.equal(service.network().filter((line) => line.startsWith('POST')).length, 2, mode)
    await service.stop()
  }))
  const service = await start({ keys: [KEYS[0]] })
  assert.equal((await service.chat(CF)).headers.get('x-atlas-upstream'), null)
  await service.stop()
})

test('atende um pedido por vez', async () => {
  const service = await start({ env: { ATLAS_FAKE_MODE: 'slow' } })
  const first = service.chat(GROQ)
  await sleep(300)
  assert.equal((await service.chat(CF)).status, 409)
  assert.equal((await first).status, 200)
  await service.stop()
})

test('não guarda pedido, resposta, erro nem chave', async () => {
  for (const mode of ['ok', '500', '401']) {
    const masterKey = crypto.randomBytes(32).toString('hex')
    const service = await start({ masterKey, env: { ATLAS_FAKE_MODE: mode } })
    await (await service.chat(GROQ)).text()
    await sleep(1800)
    const check = (when) => {
      const files = fs.readdirSync(service.dir).filter((name) => name.startsWith('service.db'))
      assert.ok(files.length > 0)
      const bytes = Buffer.concat(files.map((name) => fs.readFileSync(path.join(service.dir, name))))
      for (const secret of [MARK, GROQ_KEY, CF_KEY.split(':')[1], masterKey]) {
        assert.equal(bytes.includes(secret), false, `${mode} ${when}: ${secret.slice(0, 8)} no banco`)
        assert.equal(service.output().includes(secret), false, `${mode} ${when}: ${secret.slice(0, 8)} na saída`)
      }
    }
    check('aberto')
    await service.stop()
    check('fechado')
  }
})

test('sem internet e sem catálogo fica pronto, mas sem modelos', async () => {
  const service = await start({ env: { ATLAS_FAKE_CATALOG: '' } })
  assert.equal(service.ready.catalogVersion, null)
  assert.deepEqual([service.synced.ok, service.synced.catalogVersion], [false, null])
  await service.stop()
})

test('encerra quando a entrada fecha e quando o Atlas é morto à força', async () => {
  const service = await start({ sync: false })
  const { code, ms } = await service.stop()
  assert.equal(code, 0)
  assert.ok(ms < 2000, `${ms} ms`)

  const dir = newDir()
  const parentFile = path.join(dir, 'pai.mjs')
  fs.writeFileSync(parentFile, `import { spawn } from 'node:child_process'
const child = spawn(${JSON.stringify(electron)}, [${JSON.stringify(bundle)}], { env: process.env, windowsHide: true })
child.stdin.write(${JSON.stringify(`${JSON.stringify({ t: 'init', dbPath: path.join(dir, 'service.db'), masterKey: 'ef'.repeat(32), token: 't', keys: [] })}\n`)})
child.stdout.on('data', (chunk) => { if (String(chunk).includes('"ready"')) console.log('PID ' + child.pid) })
setInterval(() => {}, 1000)`)
  const parent = spawn(process.execPath, [parentFile], { env: childEnv(dir), windowsHide: true })
  const pid = await new Promise((resolve, reject) => { parent.stdout.on('data', (chunk) => resolve(Number(/PID (\d+)/.exec(String(chunk))?.[1]))); setTimeout(() => reject(new Error('pai não iniciou')), 15_000).unref() })
  assert.ok(alive(pid))
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(parent.pid), '/F'])
  else parent.kill('SIGKILL')
  for (let i = 0; i < 40 && alive(pid); i += 1) await sleep(50)
  assert.equal(alive(pid), false)
})
