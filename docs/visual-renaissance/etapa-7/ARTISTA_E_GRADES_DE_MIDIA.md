# Atlas Studio — Visual Renaissance · Etapa 7: biblioteca do artista e grades de mídia

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Base `integ/beta-unified` @ `897e82e` (inalterada).

## 1. O que mudou

### Identidade do artista (`src/renderer/pages/ArtistIdentityPage.tsx`) — H9

| Antes | Depois |
|---|---|
| "Identidade Visual Permanente — Daniel de Jesus" + subtítulo com "CharacterSheet do cantor + BandSheet da banda" | "Identidade visual — Daniel de Jesus" + "Duas pranchas definem o artista: a do cantor e a da banda…" |
| Selos "Padrão Definitivo de Cadastro Visual (2 Pranchas)" e "Originais 100% preservados" | "Duas pranchas por artista" e "Originais preservados" |
| Regra de nomes `characterSheet.png` / `bandSheet.png` no texto principal | "Nomes de arquivo sugeridos", recolhido |
| "Política de Figurinos" em âmbar | "Figurinos:" em texto neutro (é regra, não alerta) |
| "Nome sugerido: CharacterSheet.png (nome livre)…" nas descrições das pranchas | Descrição do que a prancha contém, sem nome de arquivo |
| "Original: 1672×941px · Originais intocados" | "Original preservado" (dimensões na dica) |
| "OCR offline ativo (nomes/funções lidos)" | "Nomes lidos da prancha" |
| Caminho completo do disco em fonte mono (`C:\Projetos\…\artist-daniel-de-jesus\…png`) | Só o nome do arquivo; o caminho completo fica na dica |

### Grades de mídia

| Tela | Mudança |
|---|---|
| Referências (`StudioReferencesModule.tsx`) | Rodapé do cartão: o nome do modelo ("Nano Banana 2.1") vira "Gerada pelo Atlas" / "Arquivo oficial" / "A gerar", com o modelo na dica; "QC 95%" → "Qualidade 95%". |
| Storyboard (`StudioStoryboardModule.tsx`) | Rodapé do cartão: "Veo 3" / "LTX-2.3" → "Vídeo narrativo" / "Performance", com o motor na dica. A vista em lista continua mostrando o motor técnico. |

Os estados de mídia ("Arquivo não encontrado" × "Ainda não gerada") vêm da Etapa 4 e já valem nessas grades.

## 2. Capturas

`docs/visual-renaissance/etapa-7/capturas/` — 18 arquivos (9 combinações cena × resolução): identidade do artista (topo e rolagem),
Referências e Storyboard, com a escala do app. **Antes:** `etapa-1/capturas/fhd/41-biblioteca-artista-identidade*` e
`etapa-4/capturas/depois/*/23-*`, `*/24-*`.

## 3. Verificação

`npm run build` verde; Vitest `src/renderer` + `src/shared`: 118 arquivos, 856 testes, 0 falhas; ESLint nos arquivos alterados: sem
apontamentos. Nenhum teste dependia dos textos alterados.

## 4. Atenção para o próximo merge

O Codex voltou a trabalhar no `AtlasStudio-dev` (10 arquivos sem commit no momento desta etapa), incluindo
`StudioMediaProductionModule.tsx`, `StudioOverviewModule.tsx` e `studioDomain.ts`, que esta branch alterou nas Etapas 4 e 5. A Etapa 8
começa sincronizando com o que ele commitar. Os arquivos desta etapa não estão na lista dele.

## 5. Próxima etapa proposta (aguarda autorização)

**Etapa 8 — fechamento.**
1. Sincronizar de novo com a linha do Beta (merge local, resolvendo conflitos sem perder o trabalho do Codex).
2. Revisão de consistência nas 4 resoluções em todas as telas tocadas; ajustes finos.
3. Inter local — **só se você autorizar o download** (OFL, `rsms/inter` v4.1, ~0,7 MB).
4. Documento final consolidado (o que mudou, antes/depois por problema da auditoria, o que ficou de fora) e `ATLAS-STATUS` em dia.
5. Pacote pronto para avaliação de merge — sem merge, sem push, sem release.
