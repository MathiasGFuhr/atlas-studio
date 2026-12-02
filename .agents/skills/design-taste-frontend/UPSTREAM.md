# Upstream Provenance & Audit — Taste Skill (`design-taste-frontend`)

- **Official repository:** https://github.com/Leonxlnx/taste-skill
- **Skill name:** `design-taste-frontend`
- **Upstream version:** `2.5.1`
- **Pinned commit SHA:** `952435f63acece7d2fcb4b4d3c1786c1c43603e0`
- **License:** MIT (preserved verbatim in `LICENSE`)
- **Installed scope:** Project-scoped in `.agents/skills/design-taste-frontend/` (zero impact on `package.json`, `dist/`, or `dist-electron/`).

## Audit Summary (Windows + Codex + Electron)

1. **Dependencies:** Zero external npm dependencies. Included scripts (`scripts/copy-lint.mjs`, `scripts/shoot.mjs`) use Node built-ins only (`node:fs`, `node:path`, `node:os`, `node:http`, `node:zlib`, `node:child_process`, `node:url`), validated on Windows with Node 24.19.0 (`node --check` passed).
2. **Why `assets/` (1,594 files / 32.94 MB) and landing-page scripts were excluded:**
   - The full upstream repository ships 32.94 MB of marketing-site assets (`assets/photos/` Wikimedia cafe/bakery/hotel stock images, `assets/objects/`, `assets/icons/`, `starter.html`, `system.css`) and website generators (`start.mjs`, `gate.mjs`, `consistency.mjs`) tailored to standalone company landing pages.
   - Excluding those avoids bloating the Atlas Studio repository and prevents agents from replacing the approved **Atlas Noir** design system (`DESIGN.md` / `globals.css`) or turning Electron desktop screens into marketing landing pages.
3. **Why the upstream Claude `Stop:` bash hook was removed from `SKILL.md`:**
   - The upstream `SKILL.md` frontmatter declares a POSIX `sh` `Stop:` hook (`for f in ... exec node "$f" --hook claude`) intended for Claude Code marketing-site gates. Removing it prevents shell errors on Windows/Codex and keeps `.agents/skills/impeccable/` as the project's deterministic post-edit detector hook.
4. **Compatibility verified:**
   - **Codex CLI:** discovers `.agents/skills/design-taste-frontend/SKILL.md` natively (`$design-taste-frontend`).
   - **Antigravity / Claude Code / Cursor:** discover `.agents/skills/design-taste-frontend/SKILL.md` directly from project scope.
   - **Windows PowerShell:** pure markdown references + Node ESM scripts (`copy-lint.mjs` and `shoot.mjs` with `win32` Chrome/Edge detection).
