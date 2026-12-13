# AUD-V2 — Agente A1: Arquitetura / Segurança / IPC

Auditoria somente de leitura. Escopo: BrowserWindow/webPreferences, preload, handlers IPC (validação Zod vs. claim "23 canais validados"), credenciais, permissões de workspace, dependências (leitura estática), exceções não tratadas. Divergências AGENTS.md × código são registradas como achados.

Formato de achado: `AUD-V2-A1-NNN | Módulo | Severidade | Classificação | Arquivo+linha | Evidência | Causa | Impacto | Reprodução | Correção | Dependências | Testes`.

---

## Achados

### AUD-V2-A1-001 — Navegação principal (will-navigate) | P3 baixa | MELHORIA
- **Arquivo+linha:** `src/main/index.ts` (~linha 178–186, bloco `will-navigate`).
- **Evidência concreta:** `mainWindow.webContents.on('will-navigate', ...)` retorna sem `event.preventDefault()` para **qualquer** URL `file:` (`if (parsed.protocol === 'file:') return`), sem checagem de origem/caminho.
- **Causa:** a política de navegação permite implicitamente todo o filesystem via `file:` uma vez que o renderer seja induzido a navegar (ex.: link malicioso carregado no renderer, se outro defeito abrir a porta).
- **Impacto:** baixo na configuração atual (contextIsolation+sandbox, setWindowOpenHandler deny). Endurecimento de defesa em profundidade ausente.
- **Passos de reprodução:** leitura estática do código.
- **Correção recomendada:** restringir `file:` ao diretório `dist` do app (ou só `loadFile` controlado), mantendo `preventDefault` para o resto.
- **Dependências de correção:** nenhuma.
- **Testes necessários:** teste unitário do handler se extraído, ou teste E2E de navegação.

### AUD-V2-A1-002 — Resiliência renderer (render-process-gone) | P3 baixa | MELHORIA
- **Arquivo+linha:** `src/main/index.ts` (~linha 194–196).
- **Evidência concreta:** `mainWindow.webContents.on('render-process-gone', (_event, details) => { console.error(...) })` — apenas log; nenhuma recuperação (reload), diálogo nem reporte ao usuário.
- **Causa:** escopo do evento não cobre UX de falha.
- **Impacto:** janela fica em branco sem orientação ao usuário após crash do renderer; filas/orquestração em main continuam vivas, o que pode levar o usuário a crer que o app travou.
- **Passos de reprodução:** leitura estática.
- **Correção recomendada:** ao receber `render-process-gone`, tentar `mainWindow.webContents.reload()` com aviso ao usuário e log estruturado.
- **Dependências de correção:** nenhuma.
- **Testes necessários:** teste manual de crash de renderer (kill via taskkill da utility).

### AUD-V2-A1-003 — Superfície de exposição do preload | P3 baixa | MELHORIA
- **Arquivo+linha:** `src/preload/index.ts` (1968 linhas; `const api = {...}` exposto via contextBridge).
- **Evidência concreta:** dezenas de namespaces (projects, channels, tasks, videos, prompts, quickPrompts, antigravity, claude com `saveApiKey(apiKey)`, music, shorts, settings…) todos como wrappers `ipcRenderer.invoke`.
- **Causa:** crescimento incremental sem fachada reduzida por contexto/janela.
- **Impacto:** mitigado por contextIsolation:true + sandbox:true; risco é ampliação acidental de superfície se um canal novo for exposto sem validação.
- **Passos de reprodução:** leitura estática.
- **Correção recomendada:** manter inventário de canais (ipcRegistrationAudit.test.ts) e considerável agrupar por janela/ctx.
- **Dependências de correção:** nenhuma.
- **Testes necessários:** expansão do ipcRegistrationAudit.test.ts.

### AUD-V2-A1-004 — Linha de base webPreferences verificada (sem achado negativo) | informativo
- **Evidência concreta:** `src/main/index.ts` (~linhas 131–135), `src/main/splash.ts` (linhas 73–76) e `src/main/services/editor/motionTitleExportRenderer.ts` (linhas 433–437) usam `contextIsolation: true, nodeIntegration: false, sandbox: true`. Nenhum override de `webSecurity` encontrado até o momento.
- **Status:** baseline conforme AGENTS.md. Pendente: varredura completa dos 161 matches de webPreferences para exceções.

---

## Achados da segunda sessão (apêndice incremental, 12/12/2026)

### AUD-V2-A1-005 — Credenciais Supabase em texto puro no disco | P2 | COMPROVADO
- **Arquivo+linha:** `src/main/services/supabase/atlasSupabase.ts:12–56` (funções `getAtlasSupabase` e `createFileAuthStorage`).
- **Evidência concreta:** `createFileAuthStorage(path.join(getUserDataPath(), 'supabase-account.json'))` persiste a sessão Supabase (access token + refresh token) como JSON **em texto puro**; `write()` usa `fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })`. `mode: 0o600` **não tem efeito no NTFS/Windows** (Node ignora permissões POSIX nesse FS). O projeto usa `safeStorage`/DPAPI corretamente em `src/main/services/creativeEngine/stockMediaSecretStore.ts` (import em :15 e comentário "Persistência segura (DPAPI / Electron safeStorage)"), evidenciando que a disciplina existe mas não foi aplicada aqui.
- **Causa:** adapter de storage customizado do `@supabase/supabase-js` implementado só com `fs`, sem encapsular o valor com `safeStorage.encryptString` antes de gravar.
- **Impacto:** qualquer processo sob o mesmo usuário Windows lê os tokens e os reutiliza até expirarem/serem revogados (autoRefreshToken=true mantém o refresh token vivo indefinidamente). Mitigação existente: ACL padrão do NTFS restringe a outro usuário, mas não a processos do mesmo usuário (incluindo malware/script).
- **Passos de reprodução:** autenticar no app e abrir `%APPDATA%\<app>\supabase-account.json` — JSON legível com `access_token`/`refresh_token`.
- **Correção recomendada:** usar `safeStorage.encryptString(JSON.stringify(data))` (base64) no `write()` e `safeStorage.decryptString` no `read()`, com fallback/rotação para arquivos legados em claro; alinhar com o padrão de `stockMediaSecretStore.ts`.
- **Dependências de correção:** nenhuma; seguro e local.
- **Testes necessários:** teste unitário do adapter (round-trip encrypt/decrypt) + verificação de que arquivo antigo em claro é migrado.

### AUD-V2-A1-006 — Divergência documental: "23 canais validados por Zod" | P3 | COMPROVADO (MELHORIA)
- **Arquivo+linha:** `docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md:74` (claim "23 canais validados por Zod no main process") vs. contagens reais medidas nesta auditoria: `src/main/ipc/handlers.ts` = **224** `ipcMain.handle`; `flowStudioHandlers.ts` = **61**; `aiStudioHandlers.ts` = **75**; `editorHandlers.ts` = **33**; `creativeRuntimeHandlers.ts` = **14** (total ≈ 407 só nesse diretório). `docs/qa-master/01_INVENTARIO_E_ARQUITETURA.md:4` já registra "423 canais IPC / 394 handlers".
- **Evidência concreta:** greps com contagem explícita acima; o claim "23 canais" aparece também no QWEN.md §3 ("23 canais validados por Zod").
- **Causa:** documento mestre não foi atualizado após o crescimento incremental dos handlers.
- **Impacto:** auditoria/developers subestimam a superfície IPC em ~18×; risco de decisões de segurança baseadas em número errado.
- **Passos de reprodução:** comparar linha 74 do Mestre com `grep -c ipcMain.handle` por arquivo.
- **Correção recomendada:** atualizar Mestre/QWEN.md para apontar para o inventário do qa-master como fonte única e verdade, em vez de fixar contagem.
- **Dependências:** nenhuma.
- **Testes:** o `ipcRegistrationAudit.test.ts` existente serve de trava de regressão se a contagem for automatizada.

### AUD-V2-A1-007 — Cobertura Zod assimétrica entre arquivos de handlers IPC | P3 | COMPROVADO (MELHORIA)
- **Evidência concreta:** `aiStudioHandlers.ts` importa `zod` (:3) e usa `.parse/.safeParse` exaustivamente; `handlers.ts` (224 canais), `editorHandlers.ts`, `flowStudioHandlers.ts` e `creativeRuntimeHandlers.ts` **não importam zod** (grep "from 'zod'" → 0 matches nos três últimos; em handlers.ts o import não existe). Esses arquivos validam de forma manual/TypeScript — ex.: `editorHandlers.ts:298` (`IPC.editor.list` sem validação de payload, não exige), `editorHandlers.ts:306` (`(_e, id: string)` com `String(id ?? '')` defensivo), `flowStudioHandlers.ts:40–44` (`input ?? {}` defensivos).
- **Causa:** os arquivos mais novos (aiStudio) adotaram Zod na borda; os legados usaram checagens manuais.
- **Impacto:** inconsistência de disciplina de validação na borda IPC; tipos TS não validam em runtime (renderer é qualquer coisa após um comprometimento de UI). Impacto real mitigado por contextIsolation+sandbox, mas é exatamente o tipo de superfície que o claim "validados por Zod" prometia.
- **Correção recomendada:** migrar bordas legadas para Zod gradualmente, usando o aiStudioHandlers.ts como modelo e o audit test como trava.
- **Testes:** IPC-registry audit já existente + testes de payload malformado por namespace.

### AUD-V2-A1-008 — `bypassCSP: true` no registro do scheme atlas-media | P3 | MELHORIA
- **Arquivo+linha:** `src/main/services/media/atlasMediaProtocol.ts` (bloco `protocol.registerSchemesAsPrivileged`).
- **Evidência concreta:** o scheme `atlas-media` é registrado com `bypassCSP: true`; a CSP do renderer index.html lista `atlas-media:` em img-src/media-src de qualquer forma.
- **Causa:** necessário para servir mídia sem CORP?; o efeito é neutralizar a CSP do documento para recursos desse scheme.
- **Impacto:** baixo hoje — o handler do scheme tem allowlist de raízes + 404 deny (ver 009). Mas `bypassCSP` é um endurecedor global desligado para esse scheme; se um dia o scheme passar a servir HTML/JS arbitrário, a CSP não protege.
- **Correção recomendada:** avaliar remoção do `bypassCSP`; se necessário para streams de mídia, documentar o motivo e restringir mimeTypes.
- **Testes:** smoke de mídia (preview local, editor) após mudança.

### AUD-V2-A1-009 — Path traversal no scheme atlas-media:// — SEM DEFEITO | informativo
- **Evidência concreta:** `atlasMediaProtocol.ts` (286 linhas, leitura integral) resolve o caminho via query `?p=`, aplica allowlist de raízes e `isInsideRoot`, com deny → 404. `src/main/services/media/localImageUrl.ts:isInside` usa `path.relative` com checagem de containment correta e allowlist de extensões {.png,.jpg,.jpeg,.gif,.webp}.
- **Status:** verificado, sem defeito. Nota menor: `isInsideRoot` compara em minúsculas ambos os lados (inofensivo no Windows, mas conceitualmente lossy em FS case-sensitive).

### AUD-V2-A1-010 — Credenciais Supabase embutidas no bundle (publishable key) | P3 | SUSPEITA
- **Arquivo+linha:** `src/main/services/quickPrompts/supabaseConfig.ts:7–8` (`BUILTIN_SUPABASE_URL`, `BUILTIN_SUPABASE_ANON_KEY = 'sb_publishable_...'`).
- **Evidência concreta:** chave publishable embutida por design do Supabase (client-safe); segurança real depende de **RLS habilitado nas tabelas** do projeto `pmtosnlabrmxhpuqqgan`.
- **Motivo de SUSPEITA:** auditoria A1 é read-only sem tocar o serviço; RLS não foi verificado contra o backend. Se alguma tabela pública do catálogo de prompts tiver RLS desabilitado com policies permissivas de escrita, anon key + URL embutidas permitem escrita/leitura por qualquer um.
- **Correção recomendada:** conferir no dashboard do Supabase que RLS está habilitado em todas as tabelas expostas e que políticas de escrita exigem autenticação; registrar resultado em docs.
- **Testes:** consulta anônima (curl) às tabelas do catálogo simulando o app.

### AUD-V2-A1-011 — postinstall faz string-patch em node_modules (fragilidade de supply-chain) | P3 | MELHORIA
- **Arquivo+linha:** `scripts/patch-electron-plugin.mjs` (arquivo inteiro) invocado por `package.json` → `"postinstall": "node scripts/patch-electron-plugin.mjs"`.
- **Evidência concreta:** o script lê `node_modules/vite-plugin-electron/dist/index.mjs`, busca a função `treeKillSync` por **string literal exata** e a substitui (try/catch no `execSync` do taskkill). Tem guarda de idempotência e, se a needle não for encontrada após atualização da dependência, apenas `console.warn('[patch-electron-plugin] pattern not found — skip')` e sai — o bug do treeKillSync volta silenciosamente.
- **Causa:** patch de dependência de terceiros sem mecanismo de verificação de integridade (sem `patch-package`/fork versionado).
- **Impacto:** (a) atualização de `vite-plugin-electron` quebra o patch silenciosamente; (b) padrão string-patch de node_modules é frágil sob reinstall/hoisting; (c) `ffmpeg-static` baixa binário em install-time (nota de supply-chain, aceito pelo projeto).
- **Correção recomendada:** migrar para `patch-package` com hash do patch, ou abrir issue/PR a montante e remover o patch quando corrigido; falhar (exit 1) em vez de warn quando o needle sumir, para não regredir silenciosamente.
- **Testes:** `npm ci` limpo + build; teste do treeKillSync em Windows após restart.

### AUD-V2-A1-012 — CSP do worker HTML do motion title export mais fraca que a do app | P3 | MELHORIA
- **Arquivo+linha:** `src/main/services/editor/motionTitleExportRenderer.ts` (HTML embutido gerado para o worker; CSP ~linha 147: `script-src 'self' 'unsafe-inline'`, `default-src ... file:`; bridge `__atlasMotionBridge` exposto em :119).
- **Evidência concreta:** o HTML do worker usa `'unsafe-inline'` em script-src e `file:` em default-src — mais permissivo que o `index.html` principal (`script-src 'self'` estrito). O bridge expõe `writeFrame(jobIndex, frameBytes)` sem validação de jobIndex no preload do worker (validação deve estar no main; não verificada a fundo nesta sessão).
- **Causa:** HTML gerado como string tem CSP escrita à mão, divergindo da CSP do app principal.
- **Impacto:** baixo (contextIsolation:true, sandbox:true em :433–437; payload injetado com `JSON.stringify`); é inconsistência de defesa em profundidade.
- **Correção recomendada:** remover `'unsafe-inline'` movendo o inline script para arquivo/arquivo-blob com nonce, e alinhar default-src com o app.
- **Testes:** export de título motion com o worker íntegro.

### Verificações positivas desta sessão (sem achado negativo)
- **CSP do renderer principal EXISTE:** `index.html` raiz tem meta CSP com `script-src 'self'` estrito (resolves SUSPEITA anterior de "app sem CSP"). Notas menores: `connect-src` com curingas de porta (`ws://127.0.0.1:*`, `http://localhost:*`) e img-src aceitando hosts externos (`flagcdn.com`, `*.supabase.co`) — aceitável, registrado.
- **Baseline webPreferences:** `contextIsolation: true, nodeIntegration: false, sandbox: true` em index.ts, splash.ts e motion worker (:433–437).
- **setWindowOpenHandler deny** presente (herdado de 001/004).
- **`accountService.getSession()`** (src/main/services/account/accountService.ts, 134 linhas): não persiste segredos próprios; `persistLocalProfile` grava apenas {accountName, accountEmail}. Sem vazamento de token para o renderer a partir desse arquivo.
- **Contagens IPC medidas nesta sessão:** handlers.ts=224, aiStudioHandlers.ts=75, flowStudioHandlers.ts=61, editorHandlers.ts=33, creativeRuntimeHandlers.ts=14 (total 407).
- **npm audit / lockfile review: NÃO EXECUTADO** (exige rede; `package-lock.json` existe no repositório — revisar em sessão com rede).
- **atlas-media path traversal:** sem defeito (009).

---

## Análise em andamento (checkpoint)

- [x] Preload superfície (achado 003)
- [x] Handlers IPC: contagens por arquivo medidas (224/75/61/33/14); Zod assimétrico registrado (007); claim "23 canais" divergente (006)
- [ ] ipcRegistrationAudit.test.ts — leitura detalhada de cobertura (pendiente, não bloqueante)
- [x] Credenciais: Supabase plaintext (005), publishable key/RLS SUSPEITA (010), safeStorage/DPAPI usado corretamente em stockMediaSecretStore.ts
- [x] paths.ts / path traversal: atlas-media sem defeito (009)
- [x] CSP: presente no renderer principal; worker mais fraca (012); bypassCSP registrado (008)
- [x] package.json (postinstall patch 011; ffmpeg-static download; audit não executado)
- [ ] eval/Function/dynamic require no renderer (não varrido — pendiente não bloqueante)
- [ ] Resumo final A1 consolidado (este apêndice cumpre parcialmente)

*Checkpoint 2: achados 005–012 registrados por append nesta sessão; 001–004 preservados verbatim. Nenhum código-fonte modificado.*