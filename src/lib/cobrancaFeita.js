/**
 * "Cobrada em dd/mm/aaaa" (pedido de 2026-12-23): a secretária marca que já
 * cobrou a parcela hoje, para duas pessoas não cobrarem a mesma paciente no mesmo
 * dia. Guardado no texto da observação da parcela (mesmo padrão da promessa de
 * pagamento), sem coluna nova. Funções puras.
 */
const RE = /Cobrada em (\d{2})\/(\d{2})\/(\d{4})/;

export function textoCobrada(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return m ? `Cobrada em ${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Data (ISO) da última cobrança registrada, ou null. */
export function extrairCobrada(obs) {
  const m = RE.exec(String(obs ?? ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Põe (ou tira, com iso vazio) o registro de cobrança, mantendo o resto da observação. */
export function aplicarCobradaNaObs(obs, iso) {
  const resto = String(obs ?? '').replace(RE, '').replace(/^[\s·;,-]+|[\s·;,-]+$/g, '').replace(/\s*·\s*·\s*/g, ' · ').trim();
  return [resto, textoCobrada(iso)].filter(Boolean).join(' · ');
}

export function cobradaHoje(obs, hojeISO) {
  return extrairCobrada(obs) === hojeISO;
}
