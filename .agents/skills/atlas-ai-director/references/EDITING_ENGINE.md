# EDITING_ENGINE — Montagem Musical Nativa, Montagem Paralela, Offset e Concorrência Otimista

- **Versão:** `2.1.0` (Revisão 25/11/2026)
- **Escopo:** Conhecimento profissional compartilhado universal
- **Alinhamento com Documento Mestre:** Seções `05`, `11`, `12`, `13`, `14` (Gate `G5`)

---

## 1. Grafo Editável na Timeline Nativa (`timeline_projects`)

O planejamento e a execução de edição do AI Studio alimentam trilhas reais e editáveis do Editor nativo do Atlas:
1. **`Audio Master` (`a-master`):** Áudio original intacto de `0.000` até `masterDuration` (`muted: false`, `volume: 1.0`).
2. **`Video 1 — Performance Base` (`v-main`):** Cobertura contígua de `[0, masterDuration]` com cenas vocais e instrumentais sincronizadas (`muted: true` para nunca causar *phasing* com o master).
3. **`Video 2 — B-Roll / Narrativa` (`v-broll`):** Cenas complementares e arcos narrativos posicionados sobre pausas, interlúdios ou trechos selecionados de voz contínua (`muted: true`).
4. **`Captions / Motion` (`t-captions`):** Legendas oficiais sincronizadas e títulos discretos editáveis.
5. **`Watermark` (`v-watermark`):** Marca d'água configurável do canal quando habilitada.

---

## 2. Matemática Determinística de Sincronismo (`syncOffsetSec`)

1. Todo clipe vocal gerado a partir da janela expandida `[genStart, genEnd]` possui `syncOffsetSec = round3(editStart - genStart)`.
2. Ao posicioná-lo na `v-main`:
   - `startSec = editStart`
   - `durationSec = editEnd - editStart`
   - `trimStartSec` (`inPoint`) `= syncOffsetSec`
   - `muted = true`
3. Quando um B-roll em `v-broll` cobre parte de uma frase vocal (ex.: `t_a .. t_b` dentro de um corte vocal `editStart .. editEnd`), o clipe vocal em `v-main` **permanece intacto por baixo**, garantindo que no instante `t_b` o retorno visual ao cantor esteja sincronizado ao milissegundo com o áudio master.

---

## 3. Princípios de Montagem Paralela (*Cross-Cutting*) e Ritmo Musical

Em videoclipes `hybrid` e `narrative`:
1. **Estabelecimento Limpo de Mundos (Ato Inicial):** Dar tempo respirado suficiente (`5 s` a `8 s`) na abertura e primeira estrofe para estabelecer claramente a geografia da performance e a situação inicial da narrativa antes de acelerar alternâncias.
2. **Convergência Progressiva pelo Envelope Acústico:**
   - Estrofes: alternância mais espaçada respeitando frases completas, usando *J-cuts* visuais discretos (`0.4 s`–`0.8 s`) onde a reação humana antecede ou responde à frase cantada.
   - Ponte / Retração Dinâmica: desacelerar cortes nos vales reais de RMS e janelas de silêncio medidas no áudio, sustentando closes de virada dramática.
   - Refrão Final / Clímax Dinâmico: aproximar o diálogo entre a plenitude instrumental/vocal da banda e o gesto de resolução narrativa, sem cortes epilépticos (`>= 2.5 s` por plano).
   - Coda / Encerramento: acompanhar a queda real de energia até o repouso final sem truncar a reverberação do master.
3. **Unidade Fotográfica entre Eixos:** Planejar correspondência de temperatura de cor, contraste e granulação orgânica para que performance e narrativa pertençam ao mesmo filme.

---

## 4. Integridade Transacional e Proteção de Edições Manuais

1. Ler sempre a versão atual via `get_timeline` antes de aplicar `timeline_apply_patch` com `expectedVersion` / `expectedUpdatedAt`.
2. Em caso de `TIMELINE_VERSION_CONFLICT` (edição manual concorrente do usuário), abortar sobrescrita, registrar o evento em `ai_studio_decision_events` e recalcular apenas o intervalo não bloqueado.
3. Respeitar integralmente clipes marcados com `locked: true` e validar ausência total de buracos com `timeline_validate` (`gaps === 0`).
