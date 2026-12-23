import { preencherModelo } from './modelosMensagem.js';

/**
 * Aviso de cancelamento por WhatsApp (pedido de 2026-12-23): a consulta foi
 * cancelada e a paciente pode escolher outro horário respondendo a mensagem.
 * Não cita motivo — o motivo é da Kelly. `quando`: "amanhã, 25/11",
 * "quinta-feira, 26/11"… (mesmo formato de mensagemRemarcacao).
 */
export function mensagemCancelamento({ nome, quando, hora, modelo }) {
  const primeiro = String(nome ?? '').trim();
  const saudacao = primeiro ? `Olá, ${primeiro}!` : 'Olá!';
  const consulta = [quando, hora ? `às ${hora}` : null].filter(Boolean).join(' ');
  if (modelo) return preencherModelo(modelo, { nome: primeiro, consulta });
  return `${saudacao} Aqui é da equipe da Dra. Kelly Oliveira. `
    + `Sua consulta${consulta ? ` de ${consulta}` : ''} foi cancelada. `
    + 'Se quiser marcar um novo horário, é só responder esta mensagem. Obrigada!';
}
