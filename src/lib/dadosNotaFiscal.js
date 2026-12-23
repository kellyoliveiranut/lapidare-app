// Dados da paciente exigidos para emitir a nota fiscal. Funções puras.
import { brl, dataBR } from './utils.js';

export const CAMPOS_ENDERECO = [
  'end_cep', 'end_logradouro', 'end_numero', 'end_complemento', 'end_bairro', 'end_cidade', 'end_uf',
];

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v) => String(v ?? '').trim();

export function formatarCep(v) {
  const d = soDigitos(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

// Dígitos verificadores do CPF (rejeita 000.000.000-00 e afins).
export function cpfValido(v) {
  const d = soDigitos(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (base) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(d.slice(0, 9)) === Number(d[9]) && dv(d.slice(0, 10)) === Number(d[10]);
}

/** Quem consta na nota: a própria paciente ou, se marcado, outra pessoa (titular). */
export function titularDaNota(p) {
  return p?.nf_outra_pessoa
    ? { outra: true, nome: texto(p.nf_nome), cpf: p.nf_cpf ?? '' }
    : { outra: false, nome: texto(p?.nome), cpf: p?.cpf ?? '' };
}

/** Rótulos do que ainda falta para a nota. [] = completo. */
export function faltandoParaNota(p) {
  const falta = [];
  const t = titularDaNota(p);
  if (t.outra && !t.nome) falta.push('nome do titular');
  if (!cpfValido(t.cpf)) falta.push('CPF');
  if (soDigitos(p?.end_cep).length !== 8) falta.push('CEP');
  if (!texto(p?.end_logradouro)) falta.push('rua');
  if (!texto(p?.end_numero)) falta.push('número');
  if (!texto(p?.end_bairro)) falta.push('bairro');
  if (!texto(p?.end_cidade)) falta.push('cidade');
  if (!/^[A-Za-z]{2}$/.test(texto(p?.end_uf))) falta.push('UF');
  return falta;
}

/**
 * Valida o formulário e devolve { erro } ou { payload } pronto para gravar:
 * CEP só com dígitos, UF em maiúsculas, CPF só com dígitos, vazio vira null.
 * Campos em branco são permitidos (a nota só exige tudo na hora de emitir).
 */
export function montarPayloadNota(f, { outra = false, suportaTitular = false } = {}) {
  const cpf = soDigitos(f.cpf);
  if (outra && !texto(f.nf_nome)) return { erro: 'Informe o nome de quem vai constar na nota.' };
  if (cpf && !cpfValido(cpf)) return { erro: 'CPF inválido. Confira os 11 números.' };
  const cep = soDigitos(f.end_cep);
  if (cep && cep.length !== 8) return { erro: 'CEP inválido. São 8 números.' };
  const uf = texto(f.end_uf).toUpperCase();
  if (uf && !/^[A-Z]{2}$/.test(uf)) return { erro: 'UF inválida. Use 2 letras (ex.: PA).' };
  const ou = (v) => texto(v) || null;
  // Em nome de outra pessoa o CPF digitado é do TITULAR e vai para nf_cpf: o
  // CPF da paciente (pacientes.cpf) nunca é sobrescrito.
  const titular = outra
    ? { nf_outra_pessoa: true, nf_nome: texto(f.nf_nome), nf_cpf: cpf || null }
    : (suportaTitular ? { nf_outra_pessoa: false, nf_nome: null, nf_cpf: null } : {});
  return {
    payload: {
      ...(outra ? {} : { cpf: cpf || null }),
      ...titular,
      end_cep: cep || null,
      end_logradouro: ou(f.end_logradouro),
      end_numero: ou(f.end_numero),
      end_complemento: ou(f.end_complemento),
      end_bairro: ou(f.end_bairro),
      end_cidade: ou(f.end_cidade),
      end_uf: uf || null,
    },
  };
}

export function formatarCpf(v) {
  const d = soDigitos(v).slice(0, 11);
  if (d.length !== 11) return d;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Endereço em uma linha; sem os campos novos, cai no texto livre do cadastro. */
export function enderecoEmUmaLinha(p) {
  const rua = [texto(p?.end_logradouro), texto(p?.end_numero)].filter(Boolean).join(', ');
  const partes = [
    rua,
    texto(p?.end_complemento),
    texto(p?.end_bairro),
    [texto(p?.end_cidade), texto(p?.end_uf).toUpperCase()].filter(Boolean).join('/'),
    soDigitos(p?.end_cep).length === 8 ? `CEP ${formatarCep(p.end_cep)}` : '',
  ].filter(Boolean);
  return partes.length ? partes.join(' - ') : texto(p?.endereco);
}

/** Texto pronto para colar no sistema de emissão da nota. */
export function textoNota({ paciente, venda }) {
  const linhas = [
    `Tomador: ${titularDaNota(paciente).nome || '—'}`,
    `CPF: ${formatarCpf(titularDaNota(paciente).cpf) || '—'}`,
    `Endereço: ${enderecoEmUmaLinha(paciente) || '—'}`,
  ];
  if (texto(paciente?.email)) linhas.push(`E-mail: ${texto(paciente.email)}`);
  if (texto(paciente?.telefone)) linhas.push(`Telefone: ${texto(paciente.telefone)}`);
  if (venda) {
    linhas.push(`Serviço: ${texto(venda.servico) || '—'}`);
    linhas.push(`Valor: ${brl(Number(venda.valor_total))}`);
    if (venda.data_venda) linhas.push(`Data da venda: ${dataBR(venda.data_venda)}`);
  }
  return linhas.join('\n');
}

/**
 * Vendas de paciente com ao menos uma parcela paga e sem nota emitida.
 * `parcelasPorVenda`: { [venda.id]: parcelas[] }.
 */
export function vendasSemNota(vendas, parcelasPorVenda) {
  return (vendas ?? []).filter(v =>
    !v.nf_emitida && v.paciente_id &&
    (parcelasPorVenda?.[v.id] ?? []).some(p => p.status === 'pago'));
}

/**
 * Situação da nota de uma venda (pedido de 2026-12-23: "quem teve nota emitida
 * e quem não teve"). 'emitida' | 'enviada' (dados já foram para a contabilidade,
 * falta a nota) | 'sem_envio' (paga, dados ainda não enviados) | 'sem_pagamento'
 * (nenhuma parcela paga: ainda não há nota a emitir) | 'sem_paciente' (venda avulsa).
 */
export function statusNota(venda, parcelasDaVenda) {
  if (venda?.nf_emitida) return 'emitida';
  if (!venda?.paciente_id) return 'sem_paciente';
  if (!(parcelasDaVenda ?? []).some(p => p.status === 'pago')) return 'sem_pagamento';
  return venda.nf_enviada_em ? 'enviada' : 'sem_envio';
}

/** Contagem por situação, para o resumo do cartão. */
export function resumoNotas(vendas, parcelasPorVenda) {
  const r = { emitida: 0, enviada: 0, sem_envio: 0, sem_pagamento: 0, sem_paciente: 0 };
  for (const v of vendas ?? []) r[statusNota(v, parcelasPorVenda?.[v.id])]++;
  return r;
}

/**
 * Paciente NOVA só entra no lembrete "Emitir nota fiscal" depois que uma
 * consulta dela foi REALIZADA. Consulta que faltou, foi cancelada ou ainda não
 * aconteceu não gera nota. `realizadas` é um Set com os ids de paciente que têm
 * ao menos uma consulta com status 'realizada'. Se não deu para saber
 * (realizadas == null), não esconde ninguém: melhor lembrar a mais do que
 * esquecer uma nota.
 */
export function pacientesComConsultaRealizada(pacientes, realizadas) {
  if (!realizadas) return pacientes ?? [];
  return (pacientes ?? []).filter(p => realizadas.has(p.id));
}
