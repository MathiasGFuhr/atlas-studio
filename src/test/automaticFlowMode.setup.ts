import { setAutomaticFlowGenerationEnabled } from '../shared/aiStudio/types'

/**
 * No produto a geração automática no Google Flow está desligada (só existe o modo manual). O código dela
 * continua no projeto, então a suíte religa o modo para seguir testando-o; os testes do modo único
 * desligam explicitamente (ver manualFlowMode.test.ts).
 */
setAutomaticFlowGenerationEnabled(true)
