/**
 * Textos das mensagens de WhatsApp editáveis pela Kelly (pedido de 2026-12-23,
 * tela Personalização). Guardados em nutris.mensagens_modelos (jsonb) só quando
 * ela muda o texto; vazio/ausente = texto padrão abaixo. Marcadores entre
 * chaves — {nome}, {consulta}, {valor}, {vencimento}, {promessa} — são trocados
 * na hora do envio; um marcador desconhecido fica como está (aparece na tela de
 * conferência antes de a secretária enviar). Funções puras.
 */
export const MODELOS_PADRAO = {
  remarcacao: 'Olá, {nome}! Tudo bem? Aqui é da equipe da Dra. Kelly Oliveira. '
    + 'Precisamos remarcar a sua consulta de {consulta}, e pedimos desculpas pelo imprevisto. '
    + 'Entraremos em contato em breve com a nova data. Obrigada pela compreensão!',
  cancelamento: 'Olá, {nome}! Aqui é da equipe da Dra. Kelly Oliveira. '
    + 'Sua consulta de {consulta} foi cancelada. '
    + 'Se quiser marcar um novo horário, é só responder esta mensagem. Obrigada!',
  cobranca: 'Olá, {nome}! Aqui é da equipe da Dra. Kelly Oliveira. '
    + 'Passando para lembrar da parcela de {valor} com vencimento em {vencimento}. '
    + 'Se já pagou, pode desconsiderar. Qualquer dúvida, é só responder aqui. Obrigada!',
  // Lembrete/confirmação de consulta: só a abertura e o fecho. O meio (data, hora,
  // orientações, endereço) é automático — ver lib/mensagemConfirmacao.js.
  confirmacao_abertura: 'Oi {nome}! Aqui é a assistente da Dra. Kelly.',
  confirmacao_fecho: 'Até breve!',
};

export const ROTULOS_MODELOS = {
  remarcacao: { titulo: 'Remarcação de consulta', marcadores: '{nome} {consulta}' },
  cancelamento: { titulo: 'Cancelamento de consulta', marcadores: '{nome} {consulta}' },
  cobranca: { titulo: 'Cobrança de parcela', marcadores: '{nome} {valor} {vencimento}' },
  confirmacao_abertura: { titulo: 'Confirmação de consulta: abertura (o resto — data, hora, orientações e endereço — é automático)', marcadores: '{nome}' },
  confirmacao_fecho: { titulo: 'Confirmação de consulta: fecho', marcadores: '' },
};

/** Troca {marcador} pelo valor; arruma "Olá, !" quando falta o nome. */
export function preencherModelo(modelo, vars) {
  const texto = String(modelo ?? '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m));
  return texto.replace(/,\s+([!.?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** Modelo salvo (se tiver texto) ou o padrão. */
export function modeloDe(modelos, chave) {
  const salvo = modelos && typeof modelos === 'object' ? modelos[chave] : null;
  return typeof salvo === 'string' && salvo.trim() ? salvo : MODELOS_PADRAO[chave];
}

/** Só o modelo que a Kelly salvou (ou undefined): sem ele, a mensagem usa o texto padrão do código. */
export function modeloSalvo(modelos, chave) {
  const salvo = modelos && typeof modelos === 'object' ? modelos[chave] : null;
  return typeof salvo === 'string' && salvo.trim() ? salvo : undefined;
}

/** O que gravar em mensagens_modelos: só os textos diferentes do padrão. */
export function modelosParaGravar(textos) {
  const out = {};
  for (const k of Object.keys(MODELOS_PADRAO)) {
    const t = String(textos?.[k] ?? '').trim();
    if (t && t !== MODELOS_PADRAO[k]) out[k] = t;
  }
  return Object.keys(out).length ? out : null;
}
