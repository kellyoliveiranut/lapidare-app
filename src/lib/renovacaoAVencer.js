/**
 * "Renovação a oferecer" (Agenda). Puro, sem React e sem banco. Só uma lista
 * para a nutri olhar: não gera aviso, push nem agendamento.
 *
 * Entra: paciente Essentia ATIVA no último tramo do pacote — tem a Consulta 5
 * ou a Consulta 6 (não cancelada) — e ainda não renovou. A referência é a
 * Consulta 6 se existir, senão a 5. Aparece de `ANTES_DIAS` dias antes dela
 * até `DEPOIS_DIAS` dias depois (passado esse prazo, é caso antigo, não lembrete).
 *
 * "Já renovou" = existe consulta não cancelada de renovação (renovacao_N) ou
 * uma `primeira` DEPOIS da referência (renovação feita pelo caminho antigo, que
 * reaproveitava os tipos do pacote).
 * Quem já está num ciclo de renovação não entra: a numeração recomeça e não há
 * como distinguir a segunda renovação sem outro dado.
 */
import { ehTipoRenovacao } from './renovacao.js';

export const ANTES_DIAS = 21;
export const DEPOIS_DIAS = 30;
const DIA = 86_400_000;

const ms = v => { const t = new Date(v).getTime(); return Number.isNaN(t) ? null : t; };

/**
 * @param consultas  [{ tipo, status, data_hora, paciente?: {id,nome}, paciente_id? }]
 * @param pacientes  [{ id, nome, tipo_plano, status_paciente }]
 * @param agora      Date
 * @returns [{ pacienteId, nome, rotulo, quando, jaPassou }] por data da referência
 */
export function renovacoesAOferecer(consultas, pacientes, agora = new Date()) {
  const agoraMs = agora.getTime();
  const porPaciente = new Map();
  for (const c of consultas ?? []) {
    const id = c?.paciente?.id ?? c?.paciente_id;
    if (!id || !c.data_hora || c.status === 'cancelada') continue;
    if (!porPaciente.has(id)) porPaciente.set(id, []);
    porPaciente.get(id).push(c);
  }
  const lista = [];
  for (const p of pacientes ?? []) {
    if (!p || String(p.tipo_plano ?? '').trim().toLowerCase() !== 'essentia') continue;
    if (p.status_paciente && p.status_paciente !== 'ativo') continue;
    const cs = porPaciente.get(p.id) ?? [];
    if (!cs.length || cs.some(c => ehTipoRenovacao(c.tipo))) continue;
    const ultima = (tipo) => cs.filter(c => c.tipo === tipo).sort((a, b) => ms(b.data_hora) - ms(a.data_hora))[0] ?? null;
    const ref = ultima('consulta_6') ?? ultima('consulta_5');
    if (!ref) continue;
    const t = ms(ref.data_hora);
    if (cs.some(c => c.tipo === 'primeira' && ms(c.data_hora) > t)) continue;
    if (t - agoraMs > ANTES_DIAS * DIA || agoraMs - t > DEPOIS_DIAS * DIA) continue;
    lista.push({
      pacienteId: p.id, nome: p.nome ?? 'Paciente',
      rotulo: ref.tipo === 'consulta_6' ? 'Consulta 6' : 'Consulta 5',
      quando: ref.data_hora, jaPassou: t < agoraMs,
    });
  }
  return lista.sort((a, b) => ms(a.quando) - ms(b.quando));
}
