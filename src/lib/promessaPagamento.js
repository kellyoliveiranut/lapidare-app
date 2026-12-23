/**
 * Promessa de pagamento (pedido de 2026-12-23): a paciente combina de pagar uma
 * parcela numa data X. Guardada no texto da observação da parcela (padrão
 * "Promessa de pagamento em dd/mm/aaaa"), sem coluna nova no banco, e vira uma
 * tarefa em lembretes_nutri na data prometida (aparece na Visão geral / Hoje).
 * Funções puras.
 */
const RE = /Promessa de pagamento em (\d{2})\/(\d{2})\/(\d{4})/;

/** "2026-12-28" → "Promessa de pagamento em 28/12/2026" */
export function textoPromessa(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return m ? `Promessa de pagamento em ${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Data (ISO) da promessa registrada na observação, ou null. */
export function extrairPromessa(obs) {
  const m = RE.exec(String(obs ?? ''));
  if (!m) return null;
  const [, d, mes, a] = m;
  const iso = `${a}-${mes}-${d}`;
  const dt = new Date(`${iso}T12:00:00`);
  return Number.isNaN(dt.getTime()) || dt.getUTCMonth() + 1 !== Number(mes) ? null : iso;
}

/** Troca (ou tira, com iso vazio) a promessa na observação, mantendo o resto do texto. */
export function aplicarPromessaNaObs(obs, iso) {
  const resto = String(obs ?? '').replace(RE, '').replace(/^[\s·;,-]+|[\s·;,-]+$/g, '').trim();
  const nova = textoPromessa(iso);
  return [nova, resto].filter(Boolean).join(' · ');
}

/** 'futura' | 'hoje' | 'vencida' | null — `pago` apaga o alerta. */
export function situacaoPromessa(obs, status, hojeISO) {
  const iso = extrairPromessa(obs);
  if (!iso || status === 'pago') return null;
  if (iso === hojeISO) return 'hoje';
  return iso > hojeISO ? 'futura' : 'vencida';
}

/** Texto da tarefa criada para o dia da promessa. */
export function textoLembretePromessa({ pacienteNome, valor, numero, servico }) {
  return `Cobrar ${pacienteNome || 'a paciente'}: prometeu pagar ${valor} hoje (parcela ${numero}${servico ? ` · ${servico}` : ''})`;
}
