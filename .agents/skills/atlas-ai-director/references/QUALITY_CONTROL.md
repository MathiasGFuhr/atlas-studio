# QUALITY_CONTROL — Auditoria Técnica, Visual, Editorial e de Originalidade Semântica

- **Versão:** `2.3.0` (Revisão 28/11/2026 — QC de enquadramento LipSync e verificação não-automática de sincronismo instrumental)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `04`, `06`, `10`, `13`, `14`, `15`

---

## 1. Princípio de Auditoria Baseada em Evidências Verificáveis e Honestidade de Estágio

- **Zero métricas fictícias:** Proibido exibir percentuais inventados sem calibração determinística (ex.: *"99% de identidade facial"*). Todo parecer registra status objetivos (`approved`, `planned_provisional`, `pending_render_inspection`, `needs_revision`, `blocked`), achados concretos e ações corretivas rastreáveis.
- **Limites epistemológicos do comparador semântico:** A pontuação de `check_creative_originality` (`semanticScore`) é um **indicador heurístico auxiliar**, jamais prova absoluta de originalidade artística; exige auditoria qualitativa humana/especialista complementar sobre estrutura dramática e diversidade cena a cena.
- **Separação rigorosa entre Planejamento e Renderização Real:**
  1. Referências que existem apenas como especificação textual/prompt permanecem obrigatoriamente com status `planned` (`lockedReferenceIds: []`) — é proibido declará-las `approved` ou `locked` antes de serem geradas e inspecionadas visualmente.
  2. Prompts que dependem de imagens ainda não geradas são classificados como `provisional_pending_reference_render`.
  3. Qualidade visual final, consistência fisionômica em vídeo e precisão real de LipSync nunca são declaradas `approved` na fase de planejamento; permanecem `pending_render_inspection` até renderização e inspeção de quadros reais.
- **Auditoria Pré-Geração (Custo Zero) vs. Pós-Geração:** Detectar e corrigir 100% das falhas de originalidade, continuidade, formação instrumental, cobertura temporal sobre o áudio master e regras de prompt **antes** de qualquer gasto externo.

---

## 2. Quatro Níveis Obrigatórios de Auditoria

### Nível 0 — Auditoria Pré-Produção de Originalidade Semântica e Coerência Criativa (`check_creative_originality` + `validate_scene_prompts`)
Executada obrigatoriamente sobre conceitos, Bíblia Visual e Storyboard antes de qualquer geração audiovisual:
1. **Originalidade Semântica:** Ausência de colisão estrutural com conceitos/cenários/figurinos/roteiros/B-rolls anteriores do canal, cenas rejeitadas pelo usuário e exemplos ilustrativos dos documentos de conhecimento.
2. **Coerência Instrumental:** Conformidade entre os integrantes da banda escalados e os instrumentos efetivamente presentes no áudio/Style da música.
3. **Dinamismo Cinematográfico do Intérprete:** Verificação de que o cantor possui progressão espacial e ações naturais contextualizadas ao longo dos atos (não ficando engessado em pose única do início ao fim), respeitando a estabilidade exigida nos takes de LipSync.
4. **Conformidade Gramatical e Óptica de Prompts:** Zero colchetes ou letras no `LTX-2.5`, zero *negative prompts*, zero tags não vinculadas no Flow, zero canto em B-rolls `Veo3`, zero `Veo3` em performances instrumentais, conformidade estrita com a **Regra Permanente de Enquadramento para LipSync** (Medium Close-Up peito para cima, Medium Shot cintura para cima ou Close-Up emocional já garantidos desde o frame inicial; proibidos planos distantes/corpo inteiro/costas em LipSync) e diversidade mínima entre cenas consecutivas.
5. **Cobertura Temporal Exata:** Partição contínua de `[0, masterDuration]` sem buracos (`gapCount === 0`) e `syncOffsetSec = round3(editStart - genStart)` válido em todos os cortes.

### Nível 1 — Inspeção Técnica de Mídia (Pós-Geração / Importação)
Existência em disco dentro do diretório confinado do projeto, integridade de container (`ffprobe`), resolução/proporção corretas, FPS estável, `sha256` e duração suficiente (`videoDuration >= syncOffsetSec + editDuration - 0.04`).

### Nível 2 — Inspeção Visual e Temporal em Múltiplos Quadros
Comparação de frames em `0%`, `25%`, `50%`, `75%` e `100%` + trechos em movimento contra as referências travadas: preservação de fisionomia e marcas permanentes sem espelhamento indevido, anatomia correta de mãos/instrumentos/baquetas/pratos/pedais, enquadramento LipSync sem afastamento excessivo nem distorção por aproximação agressiva, lábios livres de obstrução e estabilidade luminosa sem virada para HDR plástico.

### Nível 3 — Inspeção Editorial, Vocal e Instrumental (Sem Autoaprovação)
Sincronismo labial real frente ao master, coerência rítmica visual da execução instrumental, repouso coerente de músicos silenciosos, pertinência dramática muda dos B-rolls e fluidez da montagem paralela.
- **Regra Inegociável para Performance Instrumental:** **JAMAIS considerar a sincronização instrumental automaticamente aprovada apenas porque o workflow `LTX-2.5` aceita áudio ou porque o envelope RMS do arquivo bate com o master.** A validação exige inspeção multimodal de múltiplos quadros/trechos em movimento (braços, mãos, baquetas/dedos, pratos e pedais comparados aos ataques rítmicos reais) e aprovação humana obrigatória (`pending_human_and_multimodal_review`).

---

## 3. Taxonomia de Falhas e Regeneração Seletiva

1. Classificar toda reprovação em: `originality`, `prompt`, `reference`, `continuity`, `generation`, `workflow`, `sync`, `transport` ou `editing`.
2. Corrigir apenas o item afetado sem descartar o trabalho íntegro; máximo padrão de **2 regenerações por cena** dentro do orçamento aprovado, preservando takes anteriores versionados em disco e escalonando honestamente para `needs_human_review` caso persista incerteza.
