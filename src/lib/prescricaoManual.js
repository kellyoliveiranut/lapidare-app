/**
 * Prescrição manual (pedido de 2026-12-23): a Kelly escreve os itens à mão —
 * nome, posologia, horário e observação — e o PDF sai com o nome COMPLETO da
 * paciente e com o carimbo e a assinatura dela (o mesmo bloco das outras
 * prescrições). O texto é todo dela; o app não sugere dose nem completa nada.
 * Funções puras.
 */

/** O PDF usa fontes padrão (CP1252): tira o que ficaria quebrado (emoji etc.). */
export function limparTextoPdf(t) {
  return String(t ?? '')
    .replace(/[\u2028\u2029]/g, '\n')
    .replace(/[^\n\u0020-\u007E\u00A0-\u00FF\u2013\u2014\u2018-\u201E\u2022\u2026\u20AC]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** true se o nome tem pelo menos nome e sobrenome. */
export function nomeCompleto(nome) {
  return String(nome ?? '').trim().split(/\s+/).filter(Boolean).length >= 2;
}

const TITULO_PADRAO = 'Prescrição';

/**
 * Monta o que o gerador de PDF espera. `itens`: [{ nome, dose, horario, obs }].
 * Linhas sem nome são ignoradas. Devolve { itens, modo } ou { erro }.
 */
export function montarPrescricaoManual({ titulo, itens }) {
  const lista = (itens ?? [])
    .map(i => ({
      nome: limparTextoPdf(i.nome),
      dose: limparTextoPdf(i.dose),
      horario: limparTextoPdf(i.horario),
      obs: limparTextoPdf(i.obs),
    }))
    .filter(i => i.nome);
  if (lista.length === 0) return { erro: 'Escreva pelo menos um item da prescrição.' };
  const semDose = lista.find(i => !i.dose);
  if (semDose) return { erro: `Informe a posologia de “${semDose.nome}”.` };
  const t = limparTextoPdf(titulo).slice(0, 60) || TITULO_PADRAO;
  return {
    itens: lista,
    modo: { id: 'manual', titulo: t, secao: lista.length > 1 ? 'Itens prescritos' : 'Item prescrito', slug: 'prescricao-manual' },
  };
}
