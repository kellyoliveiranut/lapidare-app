import { extrairPromessa } from './promessaPagamento.js';

/**
 * Cobranças do dia (pedido de 2026-12-23): parcelas ainda não pagas que a
 * secretária precisa cobrar HOJE — vencidas, vencendo hoje ou com promessa de
 * pagamento chegando ao dia. Funções puras.
 * `hojeISO`: "2026-12-23". Cada parcela: { id, valor, vencimento, status, obs,
 * numero, venda: { servico, paciente: { id, nome, telefone } } }.
 *
 * Motivo (ordem de prioridade): 'promessa_vencida' (prometeu e não pagou),
 * 'promessa_hoje', 'vencida', 'vence_hoje'. Parcela com promessa FUTURA fica
 * de fora: a paciente combinou outra data e cobrar antes seria desencontro.
 */
export function motivoCobranca(p, hojeISO) {
  if (!p || p.status === 'pago') return null;
  const prom = extrairPromessa(p.obs);
  if (prom) {
    if (prom < hojeISO) return 'promessa_vencida';
    if (prom === hojeISO) return 'promessa_hoje';
    return null;
  }
  if (!p.vencimento) return null;
  if (p.vencimento < hojeISO) return 'vencida';
  if (p.vencimento === hojeISO) return 'vence_hoje';
  return null;
}

const ORDEM = { promessa_vencida: 0, promessa_hoje: 1, vencida: 2, vence_hoje: 3 };

export function cobrancasDoDia(parcelas, hojeISO) {
  return (parcelas ?? [])
    .map(p => ({ ...p, motivo: motivoCobranca(p, hojeISO), promessa: extrairPromessa(p.obs) }))
    .filter(p => p.motivo)
    .sort((a, b) => ORDEM[a.motivo] - ORDEM[b.motivo]
      || String(a.vencimento ?? '').localeCompare(String(b.vencimento ?? '')));
}

export const ROTULO_MOTIVO = {
  promessa_vencida: 'Prometeu e não pagou',
  promessa_hoje: 'Prometeu pagar hoje',
  vencida: 'Vencida',
  vence_hoje: 'Vence hoje',
};
