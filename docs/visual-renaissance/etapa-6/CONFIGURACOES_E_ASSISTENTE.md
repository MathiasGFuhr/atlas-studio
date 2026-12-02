# Atlas Studio — Visual Renaissance · Etapa 6: Configurações e assistente sem jargão

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Base `integ/beta-unified` @ `897e82e` (inalterada).

## 1. O que mudou

### Configurações (`src/renderer/pages/SettingsPage.tsx`) — H7

| Mudança | Detalhe |
|---|---|
| Seções navegáveis | Barra fixa no topo: **Geral · Integrações de IA · Produção · Sistema · Avançado**. Cada seção tem título serifado e uma frase do que contém. |
| Agrupamento | Geral: Áreas, Introdução, Conta. Integrações de IA: Codex, Antigravity. Produção: Projeto, Geração de imagens. Sistema: Atualizações. |
| **Avançado recolhido** | ComfyUI/RunPod (chave de API, URL do pod, token Hugging Face, nós do workflow, Network Volume, cenas na fila) e "Execução silenciosa & diagnóstico" ficam em "Mostrar configurações avançadas", fechado por padrão. Link direto: `#/configuracoes?secao=avancado` abre o bloco e rola até ele. |
| Instalação do Antigravity | O comando `irm … \| iex` (e o de limpeza) fica em "Como instalar pelo terminal", recolhido. |
| Links preservados | `?secao=ia` (cartão do Codex, destaque) e `?secao=atualizacoes` continuam funcionando; nenhum cartão foi reescrito, só reagrupado. |

### Assistente "Nova produção" (`StudioCreationWizardModal.tsx`) — H10, U2, U5

| Mudança | Detalhe |
|---|---|
| Modal maior | `max-w-4xl` → `max-w-5xl`. |
| "Suno Style ou gênero musical" → **"Estilo musical"** | O exemplo do campo continua o mesmo. |
| Codex fora da escolha | O cartão desabilitado "Codex (OpenAI) · Em integração" virou uma nota discreta ("aparece aqui quando a integração estiver pronta"); o Antigravity ocupa a largura toda. |
| "Google Flow — Modelos independentes da produção" → **"Imagens e vídeos (Google Flow)"** | Seletores de modelo, modalidade (gratuitos/pagos) e qualidade de download continuam visíveis: são escolhas de resultado. |
| **GPU na nuvem recolhida** | O bloco ComfyUI LTX-2.3 (preset 1600×896 / 1280×704, "22B Dev FP8 + LoRAs", "40,01 GiB", HF_TOKEN, GPU preferencial, Network Volume, Pod temporário) fica em "Performances do cantor e da banda (GPU na nuvem) · LTX-2.3 HQ-A · detalhes técnicos"; o resumo mostra o preset escolhido. |

## 2. Capturas

- **Depois:** `docs/visual-renaissance/etapa-6/capturas/` — 29 arquivos (12 combinações cena × resolução): Configurações (topo + 4
  rolagens + "Avançado" aberto) e as 4 etapas do assistente, nas 4 resoluções nas telas-chave.
- **Antes:** Configurações em `etapa-3/capturas/*/50-configuracoes*` e as etapas do assistente em `etapa-1/capturas/fhd/12-nova-producao-*`
  (o assistente da base atual, já com as mudanças do Codex, é a "depois" desta etapa sem os itens acima).

## 3. Verificação

- `npm run build`: verde. Vitest `src/renderer` + `src/shared`: 118 arquivos, 856 testes, 0 falhas. ESLint nos arquivos alterados:
  0 erros (4 avisos antigos de dependências de hooks).
- Conferido nas capturas: a barra fixa não cobre os títulos de seção (`scroll-mt-24`); `?secao=avancado` abre e rola até o bloco.

## 4. Próxima etapa proposta (aguarda autorização)

**Etapa 7 — Biblioteca do artista e telas de mídia (H9 + grades).**
1. Identidade do artista: regras de nome de arquivo, OCR e caminhos do disco em "Detalhes técnicos"; pranchas com o `AtlasMedia`
   (estados de mídia); cabeçalho no padrão `AtlasPageHeader`.
2. Grades de Referências e Storyboard com cartões mais limpos (status único `AtlasStatus`, metadado técnico recolhido).
3. Capturas antes/depois.

A **Etapa 8** fecharia o projeto: revisão final de consistência nas 4 resoluções, Inter local (se autorizado), atualização da
documentação e preparação do pacote para avaliação de merge (sem merge).
