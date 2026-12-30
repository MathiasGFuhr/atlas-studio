# Referências do Visual do clipe para geração de thumbs

**Data:** 30/12/2026
**Status:** Aprovado pelo usuário

## Intenção e porquê

Na aba **Publicação → Pacote de lançamento → Thumbs**, o Atlas puxava as fotos cadastradas no canal do artista (`Ficha do artista`, `Foto oficial`, `Ficha da banda`), gerando thumbs com o visual antigo do canal em vez do figurino, rosto/cabelo e cenário criados para aquele videoclipe específico.

As referências para gerar e revisar as thumbs devem vir das **referências visuais criadas para o próprio clipe** (etapa **Visual** do Atlas Preview — e equivalentes no Live Director / Clipe com IA), garantindo sempre o **Look do cantor criado para este vídeo** e incluindo cenário, banda, objetos e plateia conforme cada proposta precisar.

## Objetivos e não-objetivos

- **Objetivos:**
  - Ler as referências geradas/ativas do próprio clipe (Atlas Preview `automation.references[].referenceId`, Live Director `source !== 'artist_existing'`, Clipe com IA `ai_studio_reference_graphs` excluindo nós permanentes), excluindo sempre as fichas oficiais cadastradas no canal (`sourceIds`, `CharacterSheet · ...`, `BandSheet` crua, caminhos de `artist_profiles`).
  - Separar `thumbReferences` (clipe + manuais) de `references` (canal + manuais, mantido nas Capas SomVibe).
  - Não fazer fallback silencioso para fotos do canal nas Thumbs: sem referências do Visual nem manuais, avisar na tela e permitir adicionar referência manual.
  - Expor as referências do Visual para a IA na direção (`directThumbs`), permitir escolher quais referências extras entram em cada proposta (`reference_visuals`: cenário, banda, objetos, plateia conforme necessário) e travar sempre o Look do cantor deste clipe tanto no prompt quanto no envio ao Google Flow (`dispatch`) e na revisão (`reviewThumbs`).
  - Liberar `atlas-preview` em `IMAGE_ROOTS` (`localImageUrl.ts`) para que as miniaturas das referências do Visual renderizem na tela Publicação.
- **Não-objetivos:**
  - Não alterar o fluxo de **Capas SomVibe** (`ReleaseCovers.tsx` continua usando `view.references`).
  - Não alterar o contrato IPC existente de `projects:releaseReferences`.

## Abordagens consideradas

1. **Separar `thumbReferences` (Visual do clipe + manuais) e passar seleção por proposta (`reference_visuals`) — escolhida:** isola completamente as Thumbs das fotos do canal, mantém Capas SomVibe intactas, dá à IA visibilidade de todo o Visual (Look, BandSheet, cenário, objetos, plateia) para usar só o que cada proposta precisa e garante por código que o Look do cantor deste clipe sempre entra no Flow.
2. **Trocar `references()` globalmente (Thumbs + Capas) com fallback para canal:** rejeitada porque afetaria Capas SomVibe sem pedido e violaria a regra explícita de não usar as fotos do canal nas thumbs.

## Decisões tomadas

- **Ordem das fontes do clipe:** Atlas Preview (montagem mais recente com referências visuais válidas no disco) → Live Director → Clipe com IA (grafo visual), sempre filtrando caminhos das fotos do canal.
- **Limite seguro no Flow:** máximo de 8 referências combinadas (visuais + quadros do clipe), preservando primeiro o(s) Look(s) do cantor deste clipe, depois as referências do Visual escolhidas pela direção (ou BandSheet em propostas não-cinematográficas + cenário principal como fallback) e até 2 quadros do clipe.
- **Visual na tela:** seção **Thumbs** em `ReleasePackage.tsx` exibe `view.thumbReferences` em miniatura 16:9 (`aspect-video h-14`), botão **Adicionar referência** e aviso claro quando ainda não houver Visual gerado.
