/**
 * Conflito e bloqueio de agenda — a regra mora aqui, não nas telas.
 *
 * Quatro caminhos gravam o horário de uma consulta, e até aqui nenhum olhava
 * o que já existia: o banco não tem constraint de sobreposição e nunca teve.
 * A régua do dia já desenhava duas pacientes às 14:00 lado a lado
 * (reguaDoDia.js, distribuirEmFaixas) — o conflito sempre foi visível na tela
 * e nunca foi impedido na gravação.
 *
 * DUAS SEVERIDADES, por quem é a outra consulta (decisão de 2026-09-29):
 *   impedimentos → travam: fim de semana, bloqueio, duração inválida e
 *                  conflito com OUTRA paciente. Até 2026-09-29 este último
 *                  era aviso, para permitir encaixe; a Kelly decidiu travar,
 *                  sabendo que isso tira o encaixe intencional.
 *   avisos       → pedem confirmação ("Agendar mesmo assim?"): conflito com a
 *                  PRÓPRIA paciente, seja entre as candidatas (as seis do
 *                  pacote) ou com uma consulta dela já gravada; e FERIADO,
 *                  que até 2026-10-08 travava (pedido 7: a Kelly atende em
 *                  feriado quando quer).
 *
 * IMPEDIMENTO E AVISO SÃO { tipo, texto }. Impedimento: tipo em
 * 'fds' | 'bloqueio' | 'duracao' | 'conflito'. Aviso: tipo em
 * 'conflito' | 'feriado'. A tela AGE diferente conforme o tipo ao editar (ver
 * impedimentosQueTravam e avisosQueConfirmam); filtrar pelo texto seria frágil.
 *
 * `supabase` VEM POR PARÂMETRO, e não por import no topo como em push.js e
 * imagem.js. Assim este arquivo não arrasta o cliente para quem só quer a
 * geometria dos intervalos, e as funções puras podem ser testadas com um
 * `node` avulso. É desvio consciente da convenção dos outros libs de IO.
 *
 * FUSO: converte só por montarDataHoraISO (candidato) e partesLocaisISO (o
 * que já está gravado). Nunca `new Date('YYYY-MM-DD')`, que o JS lê como UTC
 * e devolve o dia anterior a oeste de Greenwich.
 */

import { montarDataHoraISO, partesLocaisISO, dataBR, HORARIOS_CONSULTA } from './utils.js';
import { validarDiaConsulta, feriadoDe, formatarBR } from './feriados.js';

const MS_DIA = 24 * 3600 * 1000;

/**
 * A consulta ainda segura o horário agendado? Não segura se foi cancelada, se
 * está "a definir" ou se já foi REALIZADA e encerrada ANTES da hora marcada
 * (a paciente foi atendida mais cedo, pedido de 2026-12-21): o registro fica
 * na agenda, e o horário marcado fica livre para outra paciente.
 */
export function ocupaHorario(c) {
  if (!c?.data_hora || c.status === 'cancelada') return false;
  if (c.status === 'realizada' && c.encerrada_em) {
    const fim = new Date(c.encerrada_em).getTime();
    const ini = new Date(c.data_hora).getTime();
    if (!Number.isNaN(fim) && !Number.isNaN(ini) && fim <= ini) return false;
  }
  return true;
}

// Duração assumida para consulta GRAVADA sem duração (ver horariosLivres).
// Mesmo valor do padrão da Agenda e do default da coluna (2026-09-18b).
const DURACAO_LEGADA_MIN = 30;

/** 'HH:MM:SS' (como o PostgREST devolve `time`) ou 'HH:MM' → 'HH:MM'. */
export function hhmm(t) {
  return typeof t === 'string' ? t.slice(0, 5) : null;
}

/** 'HH:MM' → minutos desde 00:00. */
function minutosDe(hora) {
  const [h, m] = hhmm(hora).split(':').map(Number);
  return h * 60 + m;
}

/**
 * 'HH:MM' + minutos → 'HH:MM'.
 * Não trata virada de meia-noite: a grade de agendamento termina às 18:00 e a
 * duração é de dezenas de minutos. Se um dia existir consulta atravessando a
 * virada, isto aqui passa de 24h — e o teste cobre esse limite.
 */
export function horaMais(hora, min) {
  const t = minutosDe(hora) + Number(min || 0);
  const p = n => String(n).padStart(2, '0');
  return `${p(Math.floor(t / 60))}:${p(t % 60)}`;
}

/** Intervalo [início, fim) de uma consulta, em ms, no fuso da clínica. */
export function intervaloConsulta(data, hora, duracaoMin) {
  const inicio = new Date(montarDataHoraISO(data, hora)).getTime();
  return { inicio, fim: inicio + Number(duracaoMin || 0) * 60000 };
}

/**
 * Dois intervalos meio-abertos se cruzam?
 * 14:00-14:45 e 14:45-15:30 NÃO se cruzam — encostam. É o que permite agendar
 * de 30 em 30 minutos sem aviso falso em toda consulta seguida.
 */
export function intervalosSeCruzam(a, b) {
  return a.inicio < b.fim && b.inicio < a.fim;
}

/**
 * O bloqueio cobre este item?
 *
 * Compara em MINUTOS DO DIA, não em instante. O bloqueio é relógio de parede
 * (date + time, sem fuso); convertê-lo para instante reintroduziria fuso numa
 * conta que não precisa dele.
 */
export function bloqueioCobre(bloqueio, { data, hora, duracaoMin }) {
  if (!bloqueio || bloqueio.data !== data) return false;
  if (!bloqueio.hora_inicio) return true;               // dia inteiro
  const ini = minutosDe(hora);
  const fim = ini + Number(duracaoMin || 0);
  return minutosDe(bloqueio.hora_inicio) < fim
      && ini < minutosDe(bloqueio.hora_fim);            // hora_fim é exclusivo
}

/**
 * Horários da grade em que uma consulta de `duracaoMin` cabe INTEIRA no dia.
 *
 * Um horário só é livre se o intervalo [início, início + duração) não cruza
 * nenhuma consulta nem bloqueio — a mesma geometria meio-aberta da trava
 * (intervalosSeCruzam e bloqueioCobre), para a lista e o salvar nunca
 * discordarem sobre o que é "ocupado".
 *
 * `consultas` são as linhas já gravadas ({ id, data_hora, duracao_min, status }),
 * de QUALQUER paciente, inclusive da própria (decisão de 2026-10-06): a lista
 * oferece só o que está de fato vazio, e o aviso de "mesma paciente" continua
 * no salvar como rede de segurança. Canceladas e "a definir" (data_hora null)
 * não ocupam. Pode vir mais de um dia: o cruzamento é por instante, então a
 * consulta da véspera que atravessa a meia-noite também conta.
 *
 * Duração vazia (null, 0, undefined) numa consulta GRAVADA conta como
 * DURACAO_LEGADA_MIN. Sem isso o intervalo teria tamanho zero, não cruzaria
 * nada, e o horário dela apareceria como livre. A coluna é NOT NULL default 30
 * no repo, então o caso é de dado legado ou de select sem a coluna.
 *
 * `ignorarIds`: ao editar, a própria consulta não ocupa o próprio horário.
 *
 * `grade` é a lista de inícios possíveis, HORARIOS_CONSULTA por padrão
 * (08:00 a 18:00 como último início — decisão de 2026-10-06, sem mexer na
 * lista compartilhada com os modais do perfil).
 *
 * Função pura, sem supabase nem React: quem chama traz as consultas e os
 * bloqueios do dia. Sem data ou com duração inválida, devolve lista vazia.
 */
export function horariosLivres({
  data,
  duracaoMin,
  consultas = [],
  bloqueios = [],
  ignorarIds = [],
  grade = HORARIOS_CONSULTA,
}) {
  if (!data || !(Number(duracaoMin) > 0)) return [];
  const ignorar = new Set(ignorarIds.filter(Boolean));
  const ocupadas = (consultas ?? [])
    .filter(c => ocupaHorario(c) && !ignorar.has(c.id))
    .map(c => {
      const p = partesLocaisISO(c.data_hora);
      const dur = Number(c.duracao_min) > 0 ? Number(c.duracao_min) : DURACAO_LEGADA_MIN;
      return intervaloConsulta(p.data, p.hora, dur);
    });
  return grade.filter(hora => {
    const alvo = intervaloConsulta(data, hora, duracaoMin);
    if (ocupadas.some(o => intervalosSeCruzam(alvo, o))) return false;
    return !(bloqueios ?? []).some(b => bloqueioCobre(b, { data, hora, duracaoMin }));
  });
}

/**
 * Grade de inícios para o local escolhido. Um local com `primeiro_horario_tarde`
 * (ex.: '14:30' na Wandenkolk) não oferece horário da tarde antes dele: somem
 * os inícios entre 12:00 e esse horário. Manhã e horários depois dele ficam.
 * Sem local, sem regra ou regra inválida → a grade inteira.
 */
/** Inícios que a regra do local esconderia (o resto da grade inteira). */
export function foraDaRegraDoLocal(local, grade = HORARIOS_CONSULTA) {
  const dentro = gradeDoLocal(local, grade);
  return grade.filter(h => !dentro.includes(h));
}

export function gradeDoLocal(local, grade = HORARIOS_CONSULTA) {
  const primeiro = local?.primeiro_horario_tarde;
  if (!/^\d{2}:\d{2}$/.test(primeiro ?? '')) return grade;
  return grade.filter(h => h < '12:00' || h >= primeiro);
}

/**
 * Local que a regra de dia da semana indica para a data: exatamente um local
 * ativo atende naquele dia, senão null. Fica aqui (e não em opcoesPaciente) para
 * a trava do salvar usar a mesma conta da grade sem importar uma da outra.
 */
export function localDoDia(locais, dataISO) {
  if (!dataISO) return null;
  const d = new Date(dataISO + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return null;
  const doDia = (locais ?? []).filter(l => l.ativo && (l.dias_semana ?? []).includes(d.getDay()));
  return localComRegra(doDia.length === 1 ? doDia[0] : null, dataISO);
}

/** Dias da semana (getDay) em que NÃO se atende no CTO: terça, quarta e quinta. */
const DIAS_FORA_DO_CTO = [2, 3, 4];
const TARDE_FORA_DO_CTO = '14:30';

/**
 * Garante a regra da tarde pelo DIA DA SEMANA, mesmo que o cadastro do local
 * esteja sem `primeiro_horario_tarde` (SQL não rodado, local trocado, dois
 * locais no mesmo dia): de terça a quinta a tarde só começa às 14:30
 * (pedido de 2026-11-24). Local com regra própria válida vence.
 */
export function localComRegra(local, dataISO) {
  if (/^\d{2}:\d{2}$/.test(local?.primeiro_horario_tarde ?? '')) return local;
  if (!dataISO) return local ?? null;
  const d = new Date(dataISO + 'T12:00:00');
  if (Number.isNaN(d.getTime()) || !DIAS_FORA_DO_CTO.includes(d.getDay())) return local ?? null;
  // Local escolhido à mão que NÃO atende nesse dia por cadastro (ex.: o CTO numa
  // terça) é exceção deliberada: vale a regra dele.
  if (local && Array.isArray(local.dias_semana) && !local.dias_semana.includes(d.getDay())) return local;
  return { ...(local ?? {}), primeiro_horario_tarde: TARDE_FORA_DO_CTO };
}

/** O horário cai na janela que o local não atende (12:00 até o primeiro horário da tarde)? */
export function horaForaDaRegraDoLocal(local, hora) {
  const primeiro = local?.primeiro_horario_tarde;
  if (!/^\d{2}:\d{2}$/.test(primeiro ?? '') || !/^\d{2}:\d{2}$/.test(hora ?? '')) return false;
  return hora >= '12:00' && hora < primeiro;
}

/**
 * Primeiro horário da lista a partir de `preferido` ('HH:MM'); se não houver
 * nenhum depois, o primeiro da lista; lista vazia → null. A lista vem em ordem
 * de relógio, e 'HH:MM' compara certo como texto.
 */
export function primeiroLivreAPartirDe(lista, preferido) {
  if (!lista?.length) return null;
  return lista.find(h => h >= preferido) ?? lista[0];
}

/**
 * O que o select de Horário do ConsultaModal mostra. Pura: a tela só desenha.
 *
 * Entrada:
 *   livres     horariosLivres() do dia, ou a grade inteira se a leitura falhou
 *   atual      horário original da consulta editada, no MESMO dia; null ao criar
 *   hora       o que está no estado do formulário
 *   preferido  de onde procurar quando `hora` não está entre as opções
 *              (14:00 ao criar, o horário original ao editar)
 *   carregando / temData
 *
 *   escolherSozinho  true ao criar; false ao editar/remarcar (opção B)
 *   foraDaRegra      horários que a regra do local esconderia (ex.: antes das
 *                    14:30 na Wandenkolk): aparecem na lista com o aviso
 *                    "(fora do horário do local)" e podem ser escolhidos
 *
 * Saída { opcoes: [{ valor, rotulo }], valor, placeholder, desabilitado, semHorario, precisaEscolher }:
 *   - `atual` fora da lista (fora da grade, ou ocupado depois de aumentar a
 *     duração) entra como "HH:MM (atual)", na ordem do relógio — decisões 2 e 5
 *     de 2026-10-06. A trava do salvar continua avisando se ele colidir.
 *   - `valor` é o que o select deve mostrar e o salvar deve gravar: `hora` se
 *     ela é uma das opções; senão, ao criar, o primeiro livre a partir de
 *     `preferido`, e ao editar, null com `precisaEscolher`. Desabilitado (sem
 *     data, carregando, sem livre) → null. É derivado, não estado, para o
 *     select nunca exibir uma opção diferente do que vai ser salvo (o defeito
 *     do select de Duração com 50 min).
 *   - `semHorario`: nenhum livre e nenhum "(atual)" → o Salvar desabilita.
 *   Horário passado não é escondido (decisão 4).
 */
export function opcoesHorario({
  livres = [], atual = null, hora = null, preferido = '14:00',
  carregando = false, temData = true, escolherSozinho = true, foraDaRegra = [],
}) {
  // Desabilitado → valor null: o salvar nunca grava o horário do ESTADO por
  // baixo de um select que não está mostrando nenhum horário.
  const vazio = { opcoes: [], valor: null, desabilitado: true, semHorario: false, precisaEscolher: false };
  if (!temData)   return { ...vazio, placeholder: 'Escolha a data' };
  if (carregando) return { ...vazio, placeholder: 'Carregando horários…' };

  const valores = [...livres];
  if (atual && !valores.includes(atual)) valores.push(atual);
  valores.sort();
  if (!valores.length) {
    return { ...vazio, placeholder: 'Nenhum horário livre neste dia', semHorario: true };
  }
  const opcoes = valores.map(v => ({
    valor: v,
    rotulo: v === atual && !livres.includes(v) ? `${v} (atual)`
      : foraDaRegra.includes(v) ? `${v} (fora do horário do local)` : v,
  }));
  const base = { opcoes, desabilitado: false, semHorario: false };
  if (valores.includes(hora)) return { ...base, valor: hora, placeholder: null, precisaEscolher: false };
  // Editar/remarcar (decisão de 2026-10-06, opção B): o horário NÃO troca
  // sozinho. O select pede a escolha e o Salvar espera — na remarcação a hora
  // é combinada com a paciente, e trocar em silêncio gravaria uma que ninguém
  // combinou. Só a consulta nova escolhe sozinha (regra das 14:00).
  if (!escolherSozinho) return { ...base, valor: null, placeholder: 'Escolha o horário', precisaEscolher: true };
  // Horário fora da regra do local (2026-12-22: só lembrete, não trava) nunca é
  // o escolhido sozinho, se houver outro dentro da regra.
  const dentro = valores.filter(v => !foraDaRegra.includes(v));
  return { ...base, valor: primeiroLivreAPartirDe(dentro.length ? dentro : valores, preferido), placeholder: null, precisaEscolher: false };
}

function descreverBloqueio(bloqueio, data) {
  const faixa = bloqueio.hora_inicio
    ? ` das ${hhmm(bloqueio.hora_inicio)} às ${hhmm(bloqueio.hora_fim)}`
    : '';
  const motivo = bloqueio.motivo ? ` (${bloqueio.motivo})` : '';
  return `${dataBR(data)} está bloqueado${faixa}${motivo}. Ajuste a data.`;
}

/** Remove repetidos pela chave dada, preservando a ordem. */
function semRepetir(lista, chave) {
  const vistos = new Set();
  return lista.filter(x => {
    const k = chave(x);
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

/** Junta os textos dos impedimentos numa mensagem só, para o setErro. */
export function textoImpedimentos(impedimentos) {
  return impedimentos.map(i => i.texto).join(' ');
}

/**
 * Texto do confirm — UM diálogo só, com todos os avisos, um por linha.
 * Três diálogos seguidos é onde se clica no automático sem ler.
 *
 * O título da lista só fala em "conflitos de horário" quando todos são
 * conflito; com feriado no meio (pedido 7) ele vira "avisos", senão "2
 * conflitos de horário" anunciaria um feriado como conflito.
 */
export function textoConfirmacao(avisos) {
  const corpo = avisos.length === 1
    ? avisos[0].texto
    : (avisos.every(a => a.tipo === 'conflito')
        ? `${avisos.length} conflitos de horário:\n\n`
        : `${avisos.length} avisos:\n\n`)
      + avisos.map(a => `• ${a.texto}`).join('\n');
  return `${corpo}\n\nAgendar mesmo assim?`;
}

/**
 * Dos impedimentos, quais travam o salvamento no modal da Agenda.
 *
 * - bloqueio e duracao: sempre travam.
 * - horario (tarde só a partir do primeiro horário do local): trava quando o
 *   HORÁRIO muda, como o conflito.
 * - conflito: trava quando o HORÁRIO muda (data, hora, duração) ou quando a
 *   consulta sai de 'cancelada'. Editar só a obs ou o local de uma consulta que
 *   já colidia antes da regra não trava: a colisão é legada, não criada agora.
 *   Salvar como 'cancelada' nunca trava por conflito.
 * - fds: perdoado ao editar sem mudar a data (consulta antiga de sábado
 *   precisa poder trocar de local).
 *
 * Feriado não passa mais por aqui: virou aviso (ver avisosQueConfirmam).
 */
export function impedimentosQueTravam(impedimentos, { isEdit, inicial, atual }) {
  const mudouData = !isEdit || atual.data !== inicial.data;
  const mudouHorario = mudouData
    || atual.hora !== inicial.hora
    || Number(atual.duracao) !== Number(inicial.duracao)
    || inicial.status === 'cancelada';
  return impedimentos.filter(i => {
    if (i.tipo === 'bloqueio' || i.tipo === 'duracao') return true;
    // horario: regra de primeiro horário da tarde. Consulta antiga nessa janela
    // pode trocar de obs ou de local sem travar; só trava se o horário mudou.
    if (i.tipo === 'conflito') return atual.status !== 'cancelada' && mudouHorario;
    return mudouData;   // fds
  });
}

/**
 * Dos avisos, quais pedem o "Agendar mesmo assim?" no modal da Agenda.
 *
 * - feriado: perdoado ao editar sem mudar a data — mesma regra que o fds tem
 *   em impedimentosQueTravam. Uma consulta antiga em feriado precisa poder
 *   trocar de observação ou de local sem perguntar de novo pelo feriado.
 * - os outros (conflito com a própria paciente): ficam como estão.
 */
export function avisosQueConfirmam(avisos, { isEdit, inicial, atual }) {
  const mudouData = !isEdit || atual.data !== inicial.data;
  // 'horario' (fora da regra do local) só pergunta quando o horário muda: editar
  // só a obs de uma consulta antiga nessa janela não pede confirmação.
  const mudouHorario = mudouData
    || atual.hora !== inicial.hora
    || Number(atual.duracao) !== Number(inicial.duracao)
    || inicial.status === 'cancelada';
  return avisos.filter(a => {
    if (a.tipo === 'feriado') return mudouData;
    if (a.tipo === 'horario') return atual.status !== 'cancelada' && mudouHorario;
    return true;
  });
}

/**
 * Verifica uma ou várias consultas candidatas contra feriado, fim de semana,
 * bloqueio e consultas já agendadas.
 *
 * `itens` é lista porque o pacote de 6 precisa checar as seis de uma vez —
 * inclusive entre si, que é a colisão que ninguém via: as seis entram em
 * bloco num insert só.
 *
 * `ignorarIds` são as consultas a desconsiderar. Ao editar, a própria linha
 * sempre "conflitaria" consigo mesma.
 *
 * `pacienteId` é de quem são as candidatas. Separa o conflito com outra
 * paciente (trava) do conflito com a própria (avisa). Sem ele, todo conflito
 * conta como outra paciente: na dúvida, o lado seguro é travar.
 *
 * Devolve { impedimentos: [{ tipo, texto }], avisos: [{ tipo, texto }] }.
 * Impedimento: 'fds' | 'bloqueio' | 'duracao' | 'conflito'.
 * Aviso: 'conflito' (mesma paciente) | 'feriado'.
 */
export async function verificarAgenda(supabase, {
  nutriId,
  pacienteId = null,
  itens,
  ignorarIds = [],
  permitirFds = false,
  dicaFds = '',
  // Lista de locais (com dias_semana e primeiro_horario_tarde). Com ela, nenhum
  // agendamento passa na janela que o local do dia não atende (ex.: 14:00 nos
  // dias fora do CTO, onde o primeiro da tarde é 14:30). Cada item pode trazer
  // `modalidade` e `localId`; online ou sem local vale a regra do dia.
  locais = null,
}) {
  const impedimentos = [];
  const avisos = [];

  const validos = (itens ?? []).filter(i => i?.data && i?.hora);
  if (!validos.length || !nutriId) return { impedimentos, avisos };

  // 1. Dia. Centralizar aqui é o que impede uma tela nova nascer sem a regra.
  //    Feriado é AVISO (pedido 7, 2026-10-08): pergunta e deixa agendar.
  //    Fim de semana continua IMPEDIMENTO, pela validarDiaConsulta com
  //    ignorarFeriado — senão um domingo de feriado (o Círio) responderia só
  //    "é feriado" e o fim de semana escaparia. Esse domingo gera os dois: o
  //    aviso e o impedimento, que trava como antes.
  for (const it of validos) {
    const feriado = feriadoDe(it.data);
    if (feriado) {
      avisos.push({ tipo: 'feriado', texto: `${formatarBR(it.data)} é feriado (${feriado}).` });
    }
    const problema = validarDiaConsulta(it.data, { permitirFds, dicaFds, ignorarFeriado: true });
    if (problema) impedimentos.push({ tipo: 'fds', texto: problema });
  }

  // 1b. Duração. Intervalo de tamanho zero não cruza nada (intervalosSeCruzam
  //     é meio-aberto), então uma duração vazia desligaria a trava de
  //     conflito em silêncio. Nenhuma tela manda isso hoje; aqui fica o piso.
  for (const it of validos) {
    if (!(Number(it.duracaoMin) > 0)) {
      impedimentos.push({ tipo: 'duracao', texto: 'Escolha a duração da consulta.' });
    }
  }

  // 1c. Primeiro horário da tarde do local (regra do local, não só do select:
  //     vale para qualquer tela que agende).
  if (locais) {
    for (const it of validos) {
      let local = localDoDia(locais, it.data);
      if (it.modalidade === 'presencial' && it.localId) local = locais.find(l => l.id === it.localId) ?? local;
      local = localComRegra(local, it.data);
      if (horaForaDaRegraDoLocal(local, it.hora)) {
        // Só AVISA e pede confirmação (pedido de 2026-12-22): a nutri pode
        // agendar fora do horário do local quando quiser.
        avisos.push({ tipo: 'horario', texto:
          `${formatarBR(it.data)}: às ${it.hora} é antes da primeira consulta da tarde do local (${local.primeiro_horario_tarde}).` });
      }
    }
  }

  const datas = [...new Set(validos.map(i => i.data))].sort();

  // 2. Bloqueios. A coluna é `date`, então .in() por data resolve.
  const { data: bloqueios, error: errBloq } = await supabase
    .from('bloqueios_agenda')
    .select('data, hora_inicio, hora_fim, motivo')
    .eq('nutri_id', nutriId)
    .in('data', datas);
  if (errBloq) throw errBloq;

  for (const it of validos) {
    for (const b of bloqueios ?? []) {
      if (bloqueioCobre(b, it)) {
        impedimentos.push({ tipo: 'bloqueio', texto: descreverBloqueio(b, it.data) });
      }
    }
  }

  // 3. Consultas já agendadas. Outra paciente TRAVA; a própria só AVISA.
  //    data_hora é timestamptz e não aceita .in() por dia: janela de um dia a
  //    mais em cada ponta, barata, e cobre a consulta que começa perto da virada.
  const de  = new Date(new Date(montarDataHoraISO(datas[0], '00:00')).getTime() - MS_DIA);
  const ate = new Date(new Date(montarDataHoraISO(datas[datas.length - 1], '23:30')).getTime() + MS_DIA);

  const { data: existentes, error: errCons } = await supabase
    .from('consultas')
    .select('id, paciente_id, data_hora, duracao_min, status, encerrada_em, paciente:pacientes(nome)')
    .eq('nutri_id', nutriId)
    .neq('status', 'cancelada')
    .not('data_hora', 'is', null)
    .gte('data_hora', de.toISOString())
    .lte('data_hora', ate.toISOString());
  if (errCons) throw errCons;

  const ignorar = new Set(ignorarIds.filter(Boolean));

  for (const it of validos) {
    const alvo = intervaloConsulta(it.data, it.hora, it.duracaoMin);
    for (const c of existentes ?? []) {
      if (ignorar.has(c.id) || !ocupaHorario(c)) continue;
      const p = partesLocaisISO(c.data_hora);
      if (!intervalosSeCruzam(alvo, intervaloConsulta(p.data, p.hora, c.duracao_min))) continue;
      const faixa = `${dataBR(p.data)}, das ${p.hora} às ${horaMais(p.hora, c.duracao_min)}`;
      if (pacienteId && c.paciente_id === pacienteId) {
        avisos.push({ tipo: 'conflito', texto: `Esta paciente já tem outra consulta em ${faixa}.` });
      } else {
        impedimentos.push({ tipo: 'conflito', texto:
          `${c.paciente?.nome ?? 'Outra paciente'} já tem consulta em ${faixa}. Escolha outro horário.` });
      }
    }
  }

  // 4. Os candidatos entre si — a colisão que o pacote de 6 nunca viu. Todos
  //    são da mesma paciente, então fica como aviso.
  for (let i = 0; i < validos.length; i++) {
    for (let j = i + 1; j < validos.length; j++) {
      const a = validos[i], b = validos[j];
      if (!intervalosSeCruzam(
        intervaloConsulta(a.data, a.hora, a.duracaoMin),
        intervaloConsulta(b.data, b.hora, b.duracaoMin),
      )) continue;
      const rotA = a.rotulo ?? `Consulta ${i + 1}`;
      const rotB = b.rotulo ?? `Consulta ${j + 1}`;
      avisos.push({ tipo: 'conflito', texto: `${rotA} e ${rotB} estão no mesmo horário (${dataBR(a.data)}, ${a.hora}).` });
    }
  }

  // Deduplica: dois itens no mesmo dia bloqueado gerariam a frase idêntica
  // duas vezes, e ler a mesma linha repetida não informa nada.
  return {
    impedimentos: semRepetir(impedimentos, i => i.texto),
    avisos:       semRepetir(avisos, a => a.texto),
  };
}

/**
 * Consultas e bloqueios que ocupam `data`, para horariosLivres().
 *
 * As MESMAS duas leituras do verificarAgenda — consultas não canceladas numa
 * janela de um dia a mais em cada ponta (data_hora é timestamptz e não aceita
 * .in() por dia) e os bloqueios do dia —, para a lista e a trava olharem o
 * mesmo recorte. Os bloqueios que a Agenda já tem em memória NÃO servem: cobrem
 * só o mês visível no calendário.
 *
 * Erro de leitura é lançado; quem chama decide (o modal cai na grade inteira e
 * deixa a trava do salvar como rede de segurança).
 */
export async function carregarOcupacaoDoDia(supabase, { nutriId, data }) {
  if (!nutriId || !data) return { consultas: [], bloqueios: [] };
  const de  = new Date(new Date(montarDataHoraISO(data, '00:00')).getTime() - MS_DIA);
  const ate = new Date(new Date(montarDataHoraISO(data, '23:30')).getTime() + MS_DIA);

  const [cons, bloq] = await Promise.all([
    supabase
      .from('consultas')
      .select('id, data_hora, duracao_min, status, encerrada_em')
      .eq('nutri_id', nutriId)
      .neq('status', 'cancelada')
      .not('data_hora', 'is', null)
      .gte('data_hora', de.toISOString())
      .lte('data_hora', ate.toISOString()),
    supabase
      .from('bloqueios_agenda')
      .select('data, hora_inicio, hora_fim')
      .eq('nutri_id', nutriId)
      .eq('data', data),
  ]);
  if (cons.error) throw cons.error;
  if (bloq.error) throw bloq.error;
  return { consultas: cons.data ?? [], bloqueios: bloq.data ?? [] };
}
