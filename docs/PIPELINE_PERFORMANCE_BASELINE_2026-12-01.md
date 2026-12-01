# Linha de base de desempenho do pipeline — 01/12/2026 (medição "antes")

Janela medida: 17:40–21:40 UTC, 4 produções reais simultâneas no Beta piloto
(A morte perdeu o trono, O Primeiro Choro do Rei, Belém foi só o começo, Festa no Céu).
Fontes (somente leitura): cópia do banco `AtlasStudio-Piloto/user-data/atlas-studio.db`
e os 111 registros de job do FlowPilot em `%LOCALAPPDATA%\flowpilot\jobs`.
Scripts: `scripts/perf/flowpilot_jobs_baseline.py <desde-ISO>`, `atlas_job_stages.py`,
`atlas_production_idle.py` (os dois últimos leem `db/atlas-studio.db` no diretório atual — copie o banco antes).

## Números globais
- 98 imagens concluídas em 223 min → **~2,3 min por imagem**, somando as 4 produções.
- A página do FlowPilot ficou ocupada 171 min (77 %). O FlowPilot executa **um job por vez**
  (`dist/core/queue.js`: `busy`), segurando a página do envio até o fim do download.
- Tempo de página por imagem: Nano Banana 2.1 mediana 82 s; Nano Banana Pro mediana 66 s.
- Fila interna do FlowPilot (criado → iniciado): Nano Banana Pro mediana 67 s, soma 37 min.

## Decomposição de um job de imagem (telemetria por etapa, n = 11)
| Etapa | Mediana |
|---|---|
| Preparação no Atlas (dependências, sessão, reserva) | 2 s |
| Espera na fila interna do FlowPilot | 62 s |
| Geração efetiva no Flow (running → concluído) | 51 s |
| Download feito pela página do FlowPilot | 18 s |
| Transferência + validação + persistência no Atlas | 3 s |

## Gargalos em ordem de impacto
1. **FlowPilot serial** — 4 produções disputam uma única página; ~1 imagem a cada 80 s no total.
   Com ~50 imagens por produção, 4 produções ≈ 4,4 h só de página, independente do resto.
   A espera na fila interna (62 s) já é maior que a geração real (51 s).
2. **Pausas de proteção de custo** (`FREE_MODALITY_BECAME_PAID`, 16 jobs): Belém ficou 50 + 25 min parada,
   O Primeiro Choro 39 min. Os jobs falhos ocuparam 39 min de página.
3. **Um B-roll Veo Lower Priority segurou a página por 31 min** (20:39–21:10), bloqueando as imagens
   das 4 produções.
4. **Jobs presos em reconciliação**: `FLOW_PROJECT_MISMATCH` (61 min), `FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND`
   (55 min), `FLOW_REMOTE_RESULT_UNCERTAIN` (40 min) — tempo de parede de produções bloqueadas.
5. **Download dentro da página** (18 s/imagem ≈ 22 % do tempo de página).
6. **QC**: referências mediana 42 s (soma 27 min); frames mediana 70 s (soma 49 min). Hoje se sobrepõe
   à geração de outras produções; passa a pesar quando a geração deixar de ser serial.
7. **`FLOW_SESSION_BUSY`** (71 falhas): selftest recusado enquanto outra produção usa o FlowPilot;
   custo direto ~0,2 s, mas cada falha dispara espera de nova tentativa (~10 min somados).
8. **Esperas fixas no FlowPilot**: ~20 `waitForTimeout` de 0,2–1,5 s (upload de referências 7 × 500 ms);
   estimado em 3–6 s por job (< 7 % do tempo de página).
9. RunPod: nenhuma sessão nesta janela. Medição anterior: provisionamento ~1,5 min, ~3,5 min por cena.

## Custo real observado (incidente)
- Saldo real do Flow: 10.001 → 9.616 (**−385 créditos**) em 46 débitos, enquanto o FlowPilot registrou
  `credits: 0` em todos os jobs. Nano Banana 2.1 com 1 saída cobrou 5 créditos por imagem a partir de 18:02 UTC;
  Nano Banana Pro 5–10; um Veo Lower Priority 65.
- O Atlas detectou só 16 desses débitos (`FREE_MODALITY_BECAME_PAID`).
