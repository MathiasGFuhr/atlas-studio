# 06 — Manifesto de Backups, Rollback e Promoção Dev → Beta Unificado

**Data:** 2026-12-05 · **Diretório raiz de backup:** `D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\`

---

## 1. Inventário de Backups Verificados

| Artefato | Caminho | Integridade / Checksum |
|---|---|---|
| Git bundle Dev (baseline inicial `bad9e07`) | `backup\git\AtlasStudio-dev.bundle` | `git bundle verify` OK |
| Git bundle Dev (`f1fdce6`) | `backup\git\AtlasStudio-dev-f1fdce6.bundle` | `git bundle verify` OK |
| Git bundle Repo Principal + 9 worktrees + stash | `backup\git\AtlasStudio-main-and-worktrees.bundle` | `git bundle verify` OK |
| SQLite Piloto (snapshot G0 via `node:sqlite backup()`) | `backup\sqlite\atlas-studio-piloto.db` | `27.504.640 B` · SHA-256 `E383E76C1FEED43E3595E16790282DFE875D5B85E7A65B0CED7129B02F0D624A` · `integrity_check = ok`, `0` FK errors |
| SQLite Piloto (snapshot pré-promoção Beta) | `pre-promotion-sqlite\atlas-studio-pre-promo.db` | SHA-256 `E383E76C1FEED43E3595E16790282DFE875D5B85E7A65B0CED7129B02F0D624A` (idêntico — 0 mutações durante auditoria) |
| Launchers, recibos FlowPilot e manifesto `D:\Canais Youtube` | `backup\launchers\`, `backup\flowpilot\`, `backup\media-manifest\` | `18.013` arquivos (`197,48 GB`) inventariados sem alteração |

---

## 2. Registro da Promoção Local Dev → Beta Unificado

- **Origem:** `D:\Projetos\AtlasStudio-dev` (branch `codex/desenvolvimento-local`, commit `9e0d0c3`)
- **Destino:** `D:\Projetos\AtlasStudio-wt-unified` (branch `integ/beta-unified`, anterior `6b266ae` → promovido `9e0d0c3` via `git merge --ff-only`, **sem `git push`**)
- **Pré-condições verificadas antes do merge:**
  - `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db.owner.lock` ausente (Beta fechado).
  - FlowPilot (`127.0.0.1:47820/health`) com `activeLanes: 0`, `queuedCount: 0`.
  - Backup pré-promoção do SQLite concluído (`PRE_PROMO_BACKUP_OK`).
  - Nenhuma migração destrutiva de schema (`v75` preservado; 0 novas migrações).
- **Portão pós-promoção executado em `D:\Projetos\AtlasStudio-wt-unified`:**
  1. `npm.cmd run typecheck`: **PASS** (0 erros)
  2. `npm.cmd run lint`: **PASS** (0 erros)
  3. `npm.cmd run build` (inclui `build-ai-studio-mcp.mjs`): **PASS** (`dist/`, `dist-electron/main.js`, `preload.cjs`, `atlas-ai-studio-mcp.mjs`)
  4. `node scripts/check-build-freshness.mjs`: **`{"fresh":true,"reason":"ok","commit":"9e0d0c3","builtAt":"2026-12-05T02:49:54.120Z"}`**
  5. Smoke isolado Electron (`boot-check.mjs`, porta `19487`, `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`): **`usableMs: 5027`**, `errors: []`, tela de login funcional.
  6. 5 novas suítes de regressão Wave A–H reexecutadas diretamente no worktree Beta.
  7. Instalação Oficial verificada pós-promoção: SHA-256 `66D5ED2975264BC1BD1C7984E28E33E22FC9DD3918E3F1B58CB49023B3701DEF` (intocada).

---

## 3. Procedimento de Rollback Seguro (Caso Necessário)

1. Feche completamente o Atlas Studio (Beta Unificado) e confirme ausência de `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db.owner.lock` e de jobs ativos em `http://127.0.0.1:47820/health`.
2. Para reverter o código do Beta Unificado à revisão operacional anterior (`6b266ae`) e recompilar:
   ```powershell
   Set-Location -LiteralPath 'D:\Projetos\AtlasStudio-wt-unified'
   git reset --hard 6b266ae
   node scripts/build-ai-studio-mcp.mjs
   npm.cmd run build
   node scripts/check-build-freshness.mjs
   ```
3. Somente se necessário restaurar o SQLite (nenhuma migração nova foi introduzida nesta rodada — schema permanece `v75`):
   ```powershell
   Copy-Item -LiteralPath 'D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\pre-promotion-sqlite\atlas-studio-pre-promo.db' `
             -Destination 'D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db' -Force
   ```
4. Não execute downgrade de schema caso futuras migrações acima de `v75` existam; reconcilie eventuais jobs externos antes de restaurar snapshot anterior.
