export type UserCreativeDirectiveStage =
  | 'concepts'
  | 'coverage'
  | 'visual_bible'
  | 'reference_prompts'
  | 'storyboard_arch'
  | 'storyboard_prompts'

export const MAX_USER_CREATIVE_NOTES_CHARS = 4000

export function normalizeUserCreativeNotes(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, MAX_USER_CREATIVE_NOTES_CHARS)
}

/**
 * Constrói o bloco obrigatório de diretriz criativa do usuário para cada etapa do pipeline.
 * Quando o usuário adiciona qualquer ideia/elemento (ex.: "colocar um boné preto no cantor",
 * "chuva no último refrão", "cenário em capela de pedra"), este bloco garante adoção real
 * e continuidade visual ininterrupta de Conceito -> Cobertura -> Bíblia Visual -> Referências -> Storyboard.
 */
export function buildMandatoryUserCreativeDirectiveBlock(
  rawNotes: string | null | undefined,
  stage: UserCreativeDirectiveStage,
): string {
  const notes = normalizeUserCreativeNotes(rawNotes)
  if (!notes) return ''

  const stageRules: Record<UserCreativeDirectiveStage, string[]> = {
    concepts: [
      '- Incorpore OBRIGATORIAMENTE todos os elementos, acessórios, figurinos, cenários, climas, objetos ou ideias solicitados acima em TODOS os 3 tratamentos gerados (adaptando cada proposta de forma autoral sem ignorar nem suavizar o pedido do usuário).',
      '- Registre esses elementos explicitamente em `artisticConcept`, `summaryScript`, `wardrobeLooks`, `locations` e `creativeDossier` para que a Bíblia Visual, as Referências e o Storyboard mantenham continuidade total.',
      '- Se o pedido incluir um acessório/peça no cantor ou banda que não aparece na foto oficial permanente (ex.: boné preto, jaqueta específica, óculos), preserve 100% do rosto, barba, idade e tatuagens permanentes e adote o item solicitado como parte fixa da continuidade desta produção.',
    ],
    coverage: [
      '- Respeite e reflita integralmente os pedidos criativos do usuário no `directorOverview`, nas `performanceUnits` e nas `editorialReservations`, garantindo que nenhum elemento solicitado seja descartado ao planejar a cobertura.',
    ],
    visual_bible: [
      '- CUMPRIMENTO OBRIGATÓRIO NA BÍBLIA VISUAL: incorpore integralmente cada elemento solicitado pelo diretor nos campos correspondentes (`singerWardrobe`, `singerIdentity.productionIdentity.accessories`, `musicianContracts`, arquitetura/cenografia, iluminação e `continuityRules`).',
      '- SOBREPOSIÇÃO CONTROLADA DE ACESSÓRIO/FIGURINO: se o usuário pediu explicitamente um acessório ou peça de vestuário para o cantor/músicos que NÃO estava na prancha permanente oficial (ex.: "boné preto no cantor", jaqueta, chapéu, óculos), MANTENHA 100% da identidade facial, barba, idade e tatuagens observadas nas pranchas oficiais e ADICIONE o item pedido de forma explícita e consistente em TODOS os ângulos (`singer_wardrobe`, `singer_character_sheet`, `stage_master_composition` e demais nós aplicáveis).',
      '- PROMPTS EM INGLÊS (`plannedPrompt`): traduza e descreva explicitamente em inglês fotográfico cada elemento solicitado pelo usuário em TODOS os nós de referência onde esse sujeito ou ambiente aparece, garantindo continuidade visual perfeita nas gerações do Google Flow.',
    ],
    reference_prompts: [
      '- Traduza e explicite em INGLÊS dentro de `plannedPrompt` (e registre em `continuityRules`) todo elemento/acessório/figurino/cenário solicitado pelo usuário sempre que o sujeito ou local correspondente aparecer no nó, preservando 100% da identidade facial oficial e continuidade absoluta entre referências.',
    ],
    storyboard_arch: [
      '- CONTINUIDADE OBRIGATÓRIA DE CENA A CENA: preserve rigorosamente em todos os segmentos aplicáveis cada elemento, figurino, acessório (ex.: boné preto no cantor), objeto, clima ou detalhe narrativo solicitado pelo usuário — nunca desapareça com o item entre cortes consecutivos.',
    ],
    storyboard_prompts: [
      '- OBRIGATÓRIO NOS PROMPTS EM INGLÊS (`flowPrompt`, `veoPrompt` e continuidade): descreva explicitamente em inglês todo elemento/acessório/figurino/cenário solicitado pelo usuário em TODAS as cenas onde o sujeito ou local aparece (ex.: se o usuário pediu um boné preto no cantor, inclua o boné preto de forma consistente em cada cena do cantor do início ao fim do clipe, preservando a identidade facial e as referências `[alias]`).',
    ],
  }

  return [
    '=== DIRETRIZ CRIATIVA DO USUÁRIO (INCORPORAÇÃO E CONTINUIDADE OBRIGATÓRIAS) ===',
    `Pedido explícito do diretor/usuário: """${notes}"""`,
    ...stageRules[stage],
  ].join('\n')
}
