# Avaliador audiovisual de lipsync — estudo de viabilidade (SyncNet e alternativas para canto)

**Data:** 26/11/2026 · **Status:** pesquisa documental + decisão de arquitetura. Nenhum avaliador foi instalado ou executado (portão financeiro e de infraestrutura fechados). As afirmações abaixo vêm de busca web resumida e **precisam de validação direta** antes de qualquer uso como critério de aprovação.

## 1. Papel de cada camada no QC de vídeo

| Camada | O que realmente comprova | O que NÃO comprova |
| :--- | :--- | :--- |
| Resolução, duração, FPS, frames congelados, flicker de luminância | Integridade técnica do arquivo | Qualidade artística |
| Correlação RMS + deslocamento (ms) contra o corte do master | Alinhamento do **áudio** do vídeo com o master | Sincronismo labial (a boca pode estar fora de sincronia com áudio perfeitamente alinhado) |
| Avaliador multimodal sobre trechos de vídeo em movimento | Julgamento qualitativo auxiliar | Medição objetiva |
| Avaliador de lipsync especializado (ex.: SyncNet) | Indicador numérico de correspondência boca↔áudio | Veredito artístico final |
| Revisão humana | Decisão final | — |

O relatório (`CompleteVideoQualityInspectionReport`) passou a declarar isso explicitamente:
`masterAlignment.audioAlignmentOnly = true`, `lipSyncEvaluation.status = 'not_evaluated'` por padrão e
`qualityClaimsPolicy` com `artisticQualityEstablished = false` e `lipSyncProvenByAudioEnvelope = false`.

## 2. SyncNet

- **Como funciona:** duas redes (áudio e recorte da boca) projetadas em um espaço comum; o avaliador desliza o áudio contra os quadros e reporta a **distância mínima (LSE-D, menor é melhor)**, a **confiança (LSE-C, maior é melhor)** e o **deslocamento em quadros**.
- **Viabilidade técnica:** alta para executar sobre um MP4 (Python/PyTorch, detecção de face, CPU ou GPU). Variantes mais recentes (ex.: a SyncNet retreinada usada no LatentSync) reportam acurácia alta em fala frontal (HDTF/VoxCeleb2).
- **Limitação central para este projeto:** foi treinado em **fala** (ex.: LRS2/VoxCeleb2). Em **canto**, vogais longas sustentadas, vibrato, faixa de pitch ampla e mistura com instrumentos degradam a confiança de forma que **não** indica necessariamente má sincronia. Portanto o resultado é **indicador auxiliar**, nunca prova isolada.
- **Cuidado adicional:** limiares citados na literatura (ex.: confiança < ~3) vêm de dados de fala e não foram validados para canto; **não adotar como critério de reprovação sem calibração**.

## 3. Alternativas consideradas

| Opção | Vantagem | Risco |
| :--- | :--- | :--- |
| SyncNet original / retreinado (LatentSync) | Padrão de mercado, offset em quadros | Domínio de fala |
| Janelas mais longas + multiplos trechos (média robusta, mediana) | Reduz efeito de vogais sustentadas | Ainda fora de domínio |
| Modelo multimodal com vídeo + áudio como entrada | Avalia movimento e contexto, tolera canto | Subjetivo, não repetível |
| Métricas de abertura de boca (landmarks) vs envelope de energia vocal | Interpretável e adequada a canto (energia ↔ abertura) | Exige detector de landmarks; é correlação, não prova |
| Revisão humana dirigida (trechos início/meio/fim) | Decisão final confiável | Custo humano |

## 4. Decisão e protocolo de calibração (antes de usar como critério)

1. **Não integrar** nenhum avaliador como critério de aprovação agora. O campo `lipSyncEvaluation` já aceita o resultado de qualquer avaliador (`syncnet`, `latentsync_syncnet`, `singing_aware_av_model`, `multimodal_video_model`, `human_review`) com `domainCaveat` obrigatório.
2. **Calibrar em canto real** quando existir material: pegar um trecho cantado em que o sincronismo é conhecido (vídeo real do artista ou o primeiro vídeo aprovado por humano), gerar versões com o áudio deslocado artificialmente (±1, ±3, ±6 quadros) e verificar se o avaliador (a) recupera o deslocamento correto e (b) separa o trecho sincronizado dos deslocados por margem consistente.
3. **Só então** definir limiares próprios para canto (por faixa vocal e tipo de plano) e registrar a versão do avaliador no relatório.
4. Executar o avaliador **depois** da geração do vídeo, preferencialmente fora do pod de GPU pago (CPU local) para não gerar custo.
5. Mesmo calibrado, o avaliador permanece **auxiliar**; a aprovação final do lipsync continua humana.

## 5. Próximo passo sugerido

Instalar o avaliador em ambiente isolado e executar apenas o protocolo de calibração (item 4.2) quando houver um clipe de referência — isso não exige RunPod nem Flow e não consome créditos.
