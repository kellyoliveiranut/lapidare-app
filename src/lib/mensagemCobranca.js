import { preencherModelo } from './modelosMensagem.js';

/**
 * Mensagem de cobrança por WhatsApp (pedido de 2026-12-23). Tom cuidadoso:
 * lembra a parcela sem pressionar e deixa a paciente responder. Os dados de
 * pagamento (Pix etc.) NÃO entram aqui — a secretária completa na conversa.
 * `valor`: já formatado ("R$ 250,00"). `vencimento`: ISO "2026-12-20".
 * `promessa`: ISO da data prometida (opcional).
 */
function dataBR(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}` : '';
}

export function mensagemCobranca({ nome, valor, vencimento, promessa, modelo }) {
  if (modelo) {
    return preencherModelo(modelo, {
      nome: String(nome ?? '').trim(), valor, vencimento: dataBR(vencimento), promessa: dataBR(promessa),
    });
  }
  const saudacao = String(nome ?? '').trim() ? `Olá, ${String(nome).trim()}!` : 'Olá!';
  const quando = dataBR(vencimento);
  const abertura = `${saudacao} Aqui é da equipe da Dra. Kelly Oliveira. `;
  const parcela = quando
    ? `Passando para lembrar da parcela de ${valor} com vencimento em ${quando}. `
    : `Passando para lembrar da parcela de ${valor}. `;
  const comb = promessa ? `Combinamos o pagamento para ${dataBR(promessa)}. ` : '';
  return `${abertura}${parcela}${comb}Se já pagou, pode desconsiderar. Qualquer dúvida, é só responder aqui. Obrigada!`;
}
