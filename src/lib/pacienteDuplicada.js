/**
 * Trava de cadastro duplicado de paciente.
 *
 * `achaDuplicada` é pura (recebe a lista de fichas da nutri e os dados do
 * cadastro novo) e `buscarDuplicada` faz a ida ao banco. Os dois formulários de
 * cadastro (Cadastrar.jsx e _NovaPacienteRapida.jsx) usam a mesma função: ter
 * uma regra em cada tela foi o que deixou a mesma pessoa entrar duas vezes.
 *
 * O que conta como duplicada (só dentro das fichas DA MESMA nutri):
 *   1. mesmo nome — comparação por IGUALDADE do nome normalizado (sem acento,
 *      caixa, espaço ou pontuação). Igualdade, e não `includes`: "Ana Lima" não
 *      pode barrar "Ana Lima Souza".
 *   2. mesmo CPF (11 dígitos).
 *   3. mesmo e-mail (sem caixa).
 *
 * Telefone NÃO entra: mãe e filha, ou casal, dividem o número.
 *
 * Ficha arquivada/finalizada também conta. Recadastrar a mesma pessoa criaria
 * uma segunda ficha com o histórico dividido; o caminho é reabrir a antiga.
 *
 * Homônima de verdade (duas pessoas com o mesmo nome): a nutri diferencia o
 * nome (ex.: segundo sobrenome) e o cadastro passa.
 *
 * LIMITE: isto roda no app. Sem uma regra no banco, duas telas (ou dois
 * aparelhos) cadastrando a mesma pessoa no mesmo instante ainda podem criar
 * duas fichas. A trava no banco é decisão à parte (exige migration).
 */
import { normalizarBusca } from './utils.js';

const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');

/**
 * @param {Array<{id:string, nome?:string, cpf?:string|null, email?:string|null, status_paciente?:string|null}>} fichas
 * @param {{nome?:string, cpf?:string, email?:string}} novo
 * @returns {null | {ficha: object, motivo: 'nome'|'cpf'|'email'}}
 */
export function achaDuplicada(fichas, novo) {
  const nome = normalizarBusca(novo?.nome);
  const cpf = soDigitos(novo?.cpf);
  const email = String(novo?.email ?? '').trim().toLowerCase();

  // CPF primeiro, depois e-mail, depois nome: o motivo mais forte aparece na frase.
  if (cpf.length === 11) {
    const f = (fichas ?? []).find(x => soDigitos(x.cpf) === cpf);
    if (f) return { ficha: f, motivo: 'cpf' };
  }
  if (email) {
    const f = (fichas ?? []).find(x => String(x.email ?? '').trim().toLowerCase() === email);
    if (f) return { ficha: f, motivo: 'email' };
  }
  if (nome) {
    const f = (fichas ?? []).find(x => normalizarBusca(x.nome) === nome);
    if (f) return { ficha: f, motivo: 'nome' };
  }
  return null;
}

/** Frase para a nutri, em português. */
export function mensagemDuplicada({ ficha, motivo }) {
  const por = motivo === 'cpf' ? 'este CPF' : motivo === 'email' ? 'este e-mail' : 'este nome';
  const arquivada = ficha.status_paciente && ficha.status_paciente !== 'ativo'
    ? ' (ficha não ativa — reabra essa ficha em vez de criar outra)'
    : '';
  const dica = motivo === 'nome'
    ? ' Se for outra pessoa com o mesmo nome, diferencie o nome (ex.: segundo sobrenome).'
    : '';
  return `Já existe uma paciente com ${por}: ${ficha.nome}${arquivada}. Cadastro não feito, para não duplicar.${dica}`;
}

/** Busca as fichas da nutri e confere. Erro de rede NÃO libera o cadastro. */
export async function buscarDuplicada(supabase, nutriId, novo) {
  const { data, error } = await supabase
    .from('pacientes')
    .select('id, nome, cpf, email, status_paciente')
    .eq('nutri_id', nutriId);
  if (error) return { erro: 'Não consegui conferir se a paciente já está cadastrada: ' + error.message };
  return { duplicada: achaDuplicada(data, novo) };
}
