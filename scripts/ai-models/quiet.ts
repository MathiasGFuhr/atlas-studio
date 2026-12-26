/** Primeiro import do serviço: a saída leva só as mensagens do Atlas, nunca texto de provedor. */
for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) console[level] = () => undefined
