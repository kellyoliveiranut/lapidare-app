import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase.js';
import { avisarStatus } from '../../lib/realtime.js';
import { useSession } from '../../lib/session.jsx';
import { rotuloAgendadaPor } from '../../lib/agendadaPor.js';
import DateInput from '../../components/DateInput.jsx';
import NovaPacienteRapida from './_NovaPacienteRapida.jsx';
import NotasDaSemana from './_NotasDaSemana.jsx';
import CobrancasDoDia from './_CobrancasDoDia.jsx';
import { modeloSalvo } from '../../lib/modelosMensagem.js';
import { proximaADefinirPorPaciente } from '../../lib/aDefinir.js';
import { TIPOS_RENOVACAO, ehTipoRenovacao, numeroDaRenovacao } from '../../lib/renovacao.js';
import { mensagemRemarcacao } from '../../lib/mensagemRemarcacao.js';
import { mensagemCancelamento } from '../../lib/mensagemCancelamento.js';
import { feriadoDe } from '../../lib/feriados.js';
import { useNotasPendentes } from '../../lib/useNotasPendentes.js';
import { linkConvite, mensagemConviteEncoded } from '../../lib/convite.js';
import {
  verificarAgenda, textoImpedimentos, textoConfirmacao, bloqueioCobre, impedimentosQueTravam, avisosQueConfirmam,
  carregarOcupacaoDoDia, horariosLivres, opcoesHorario, gradeDoLocal, foraDaRegraDoLocal, localComRegra,
} from '../../lib/agendaConflitos.js';
import { tipoColor, tipoColorSoft, MODALIDADES_CONSULTA, modalidadeInfo, opcoesTipoConsulta, tipoSugerido, proximoTipoDoPacote, vagasLancadas, vagasUsadasDoPacote } from '../../lib/consultaVisual.js';
import { modalidadeDaPaciente, localPadrao, localDoDia } from '../../lib/opcoesPaciente.js';
import { pacientesComCancelada } from '../../lib/agendaListas.js';
import { desdeISO, filtroJanela } from '../../lib/janelaAgenda.js';
import { gravar } from '../../lib/gravar.js';
import { renovacoesAOferecer } from '../../lib/renovacaoAVencer.js';
import { filaParaResolver, confirmouAntes, precisaResolver, PARA_RESOLVER_DESDE } from '../../lib/faltas.js';
import ParaResolver from './_ParaResolver.jsx';
import ReguaDoDia from './_ReguaDoDia.jsx';
import ReagendarLote from './_ReagendarLote.jsx';
import SemConsultaAgenda from './_SemConsultaAgenda.jsx';
import { ehDiaCTO } from '../../lib/diasCTO.js';
import { localAoRemarcar, localDivergente } from '../../lib/opcoesPaciente.js';
import { confirmar as confirmarJanela, avisar as avisarJanela } from '../../lib/dialogos.js';
import { HORARIOS_TAREFA, hhmm, minutosDeHHMM } from '../../lib/reguaDoDia.js';
import { partirComLinks } from '../../lib/linkificar.js';
import { avisoDoLocal } from '../../lib/avisosLocal.js';
import {
  dataConsultaBR, horaConsultaBR, dataBR, TZ_CLINICA, textoDias, iniciais,
  gerarDiasCalendario, ehMesmoDia, mesAnoExtenso, DIAS_SEMANA_CURTOS, isoLocalDeData,
  montarDataHoraISO, partesLocaisISO,
  HORARIOS_CONSULTA, HORARIO_CONSULTA_PADRAO, horaConsultaValida,
  telefoneValido, normalizarBusca,
} from '../../lib/utils.js';

// Opções do dropdown: 1ª, Consulta 02..12, Avaliação, Retorno
const TIPOS = [
  { value: 'primeira', label: '1ª consulta' },
  ...Array.from({ length: 11 }, (_, i) => {
    const n = i + 2;
    return { value: `consulta_${n}`, label: `Consulta ${String(n).padStart(2, '0')}` };
  }),
  // Ciclo de renovação do Essentia: só aparecem no select de quem já renovou
  // (ver o filtro do select de Tipo no ConsultaModal).
  ...TIPOS_RENOVACAO.map((value, i) => ({ value, label: `Renovação ${i + 1}` })),
  { value: 'avaliacao', label: 'Avaliação' },
  { value: 'retorno',   label: 'Retorno' },
  { value: 'avulsa',    label: 'Consulta avulsa' },
];

const COLS_TAREFA_SEM_OBS = 'id, texto, data, hora, concluido_em, created_at';
const COLS_TAREFA = `${COLS_TAREFA_SEM_OBS}, obs`;

const STATUS_OPCOES = [
  { value: 'agendada',  label: 'Agendada' },
  { value: 'realizada', label: 'Realizada' },
  { value: 'cancelada', label: 'Cancelada' },
];

function tipoLabel(tipo) {
  if (!tipo) return '—';
  if (tipo === 'primeira') return '1ª consulta';
  if (tipo === 'avaliacao') return 'Avaliação';
  if (tipo === 'retorno') return 'Retorno';
  if (tipo === 'avulsa') return 'Consulta avulsa';
  const rn = numeroDaRenovacao(tipo);
  if (rn !== null) return `Renovação ${rn}`;
  const m = tipo.match(/^consulta_(\d+)$/);
  if (m) return `Consulta ${String(m[1]).padStart(2, '0')}`;
  return tipo;
}

// tipoColor, MODALIDADES_CONSULTA e modalidadeInfo saíram deste arquivo para
// src/lib/consultaVisual.js quando a régua do dia passou a precisar das
// mesmas cores. Import no topo — não redeclare aqui.

// modalidadeDaPaciente e localPadrao moram em lib/opcoesPaciente.js desde
// 2026-10-06: os modais do pacote e da avulsa, no perfil, usam a mesma regra.

// Confirmação de presença só faz sentido para consulta futura, agendada e com
// data marcada — em realizada/cancelada/passada/"a definir" o estado é ruído.
// Fonte única da verdade: usada tanto no contador do topo quanto na linha.
function podeConfirmar(c) {
  return c.status === 'agendada' && !!c.data_hora && new Date(c.data_hora) >= new Date();
}

// Normaliza número brasileiro para formato wa.me (sem +, sem espaços).
// Aceita: "(11) 99999-9999", "011 9 9999-9999", "+55 11 99999-9999", etc.
function normalizarTelefone(raw) {
  let n = (raw ?? '').replace(/\D/g, '');
  if (n.startsWith('0')) n = n.slice(1);            // remove zero à esquerda
  if (n.startsWith('55') && n.length >= 12) return n; // já tem código do país
  return '55' + n;
}

// Período do dia de uma consulta (horário de Belém): antes das 12:00 é manhã.
const PERIODO_MANHA = { id: 'manha', rotulo: 'Manhã', icone: 'ti-sun', fundo: '#fdeec9', texto: '#8a5a00', borda: '#e8b84a' };
const PERIODO_TARDE = { id: 'tarde', rotulo: 'Tarde', icone: 'ti-sunset-2', fundo: '#dbe9fb', texto: '#1e4f8a', borda: '#7fa8dd' };
const PERIODO_TAREFAS = { id: 'tarefas', rotulo: 'Tarefas do dia', icone: 'ti-checklist', fundo: '#f1ece3', texto: '#5a4a32', borda: '#cdbfa6' };
function periodoDoDia(iso) {
  const h = Number(partesLocaisISO(iso).hora.slice(0, 2));
  return h < 12 ? PERIODO_MANHA : PERIODO_TARDE;
}

// Textos dos lembretes — edite aqui para mudar a mensagem em todos os envios.
// "a assistente da Dra. Kelly" é fixo de propósito: quem assina é a assistente,
// não o perfil logado.
// Consulta no mesmo dia do envio diz "hoje" (sem dia da semana nem data).
function quandoLembrete({ diaSemana, data, hoje }) {
  return hoje ? 'hoje' : `${diaSemana}, ${data}`;
}

function templateLembretePresencial({ nome, diaSemana, data, hoje, hora, endereco, aviso, confirmada }) {
  return `Oi ${nome}! Aqui é a assistente da Dra. Kelly. Você tem consulta ${confirmada ? 'confirmada' : 'marcada'} para ${quandoLembrete({ diaSemana, data, hoje })}, às ${hora}.

Só lembrando: como faremos avaliação física, pedimos que venha com roupas leves ou de exercício — assim a Dra. consegue fazer a avaliação com mais precisão.
${endereco ? `\nEndereço: ${endereco}\n` : ''}${aviso ? `\n${aviso}\n` : ''}
${confirmada ? 'Sua presença já está confirmada, não precisa responder.' : 'Pode confirmar sua presença?'} Até breve!`;
}

function templateLembreteOnline({ nome, diaSemana, data, hoje, hora, confirmada }) {
  return `Oi ${nome}! Aqui é a assistente da Dra. Kelly. Você tem consulta ${confirmada ? 'confirmada' : 'marcada'} para ${quandoLembrete({ diaSemana, data, hoje })}, às ${hora}.

A consulta será ONLINE: a Dra. irá lhe ligar no horário agendado. Fique com o celular por perto, em um local tranquilo e com boa internet.

Qualquer imprevisto, me avise por aqui.

Até breve!`;
}

// Só 'presencial' leva o texto com endereço; qualquer outro valor cai no
// online, mesmo default do banco e de modalidadeDaPaciente().
function templateLembrete({ modalidade, endereco, aviso, ...resto }) {
  return modalidade === 'presencial'
    ? templateLembretePresencial({ ...resto, endereco, aviso })
    : templateLembreteOnline(resto);
}

// Janela do painel de lembretes. Era 12h→26h a partir do carregamento da tela:
// uma faixa tão estreita que o painel ficava vazio quase toda semana, sem nada
// explicando o porquê. Agora vai de agora até 7 dias, para confirmar com
// antecedência.
const JANELA_LEMBRETE_DIAS = 7;

// Quantos pendentes o painel mostra antes de cortar com "Mostrar mais".
const LIMITE_PENDENTES = 8;

// Acima de quantas linhas a seção "A definir" ganha campo de busca. Abaixo
// disso a lista cabe num relance, e o campo seria só mais um ponto de tabulação
// entre o cabeçalho e as linhas. Medido no banco em 2026-09-04: 42 linhas para
// 24 pacientes. Menor que o limiar da Biblioteca de suplementos porque lá o
// grid tem foto e o reconhecimento é visual; aqui é lista de texto.
const LIMIAR_BUSCA_A_DEFINIR = 8;

// O painel recolhido persiste por dispositivo, como o banner de novidades — a
// alternativa era uma coluna em `nutris` e um update no banco a cada clique.
// Sem regra automática: fica como a nutri deixou, inclusive numa semana em que
// não há nada pendente.
//
// Guarda '1'/'0' explícito, e não a presença da chave, para "nunca mexeu" e
// "expandiu de propósito" continuarem distinguíveis se um dia isso importar.
const CHAVE_RECOLHIDO = 'agenda_lembretes_recolhido';

/** Falha para EXPANDIDO: modo privado ou chave estranha caem no de hoje. */
function lerRecolhido() {
  try { return localStorage.getItem(CHAVE_RECOLHIDO) === '1'; } catch { return false; }
}

// Visão do dia selecionado: a lista de sempre ou a régua por horário. Mesmo
// contrato do CHAVE_RECOLHIDO acima, inclusive o try/catch — o modo privado
// do Safari lança ao ler e ao gravar.
const CHAVE_VISAO = 'agenda_visao_dia';

const VISOES = [
  { id: 'lista', label: 'Lista',          icone: 'ti-list' },
  { id: 'regua', label: 'Linha do tempo', icone: 'ti-clock-hour-4' },
];

/** Falha para LISTA: chave ausente, valor estranho ou modo privado. */
function lerVisao() {
  try { return localStorage.getItem(CHAVE_VISAO) === 'regua' ? 'regua' : 'lista'; }
  catch { return 'lista'; }
}

/**
 * Chave do dia no fuso da CLÍNICA, não no do navegador: "26/08/2026". Assim
 * "Hoje" nunca discorda da data impressa dentro do próprio cartão.
 *
 * Serve de identidade de grupo no painel de lembretes e na lista de consultas.
 */
// Segunda e sexta: dias de atendimento no CTO (cor própria no calendário).
const COR_CTO = '#2f6f73';
const COR_CTO_BG = '#e6f1f1';

const chaveDia = d => d.toLocaleDateString('pt-BR', { timeZone: TZ_CLINICA });

/**
 * "Hoje", "Amanhã" ou "Ter 26/08".
 *
 * `agora` é PARÂMETRO, e não constante deste módulo, de propósito: calculado
 * uma vez na importação, ele congelaria o que é "hoje" no instante em que a
 * página carregou — a Agenda deixada aberta durante a virada da meia-noite
 * continuaria chamando o dia anterior de "Hoje".
 */
function rotuloDoDia(dt, agora = new Date()) {
  const k = chaveDia(dt);
  if (k === chaveDia(agora)) return 'Hoje';
  if (k === chaveDia(new Date(agora.getTime() + 24 * 3600 * 1000))) return 'Amanhã';
  const s = dt.toLocaleDateString('pt-BR', { timeZone: TZ_CLINICA, weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function Agenda() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [consultas, setConsultas] = useState(undefined);
  const [pacientes, setPacientes] = useState([]);
  const [locais, setLocais] = useState([]);
  const [loteAberto, setLoteAberto] = useState(false);
  const [modalState, setModalState] = useState({ open: false, consulta: null, pacienteInicialId: null, remarcando: false });
  const [paraResolverAberta, setParaResolverAberta] = useState(true);
  const [renovacoesAberta, setRenovacoesAberta] = useState(false);
  const [buscaADefinir, setBuscaADefinir] = useState('');   // filtro da seção "A definir"

  // Dias recolhidos na lista "Todas as próximas". Todos nascem EXPANDIDOS:
  // recolher é escolha da nutri, e nascer com consulta escondida geraria
  // "sumiu uma paciente".
  //
  // Não persiste no localStorage, ao contrário do painel de lembretes: lá o
  // estado é um booleano, que vale para sempre; aqui as chaves são datas, e um
  // Set gravado acumularia dias que já passaram, crescendo sem fim — além de
  // "recolhi a terça passada" não querer dizer nada na semana seguinte.
  const [diasRecolhidos, setDiasRecolhidos] = useState(() => new Set());

  function alternarDia(chave) {
    setDiasRecolhidos(prev => {
      // Set NOVO, nunca mutado: o React compara por referência, e um
      // prev.add() não dispararia re-render.
      const proximo = new Set(prev);
      if (proximo.has(chave)) proximo.delete(chave); else proximo.add(chave);
      return proximo;
    });
  }

  // "A definir" e "Todas as próximas" nascem FECHADAS (pedido 6, 2026-10-08):
  // só o título com o contador. Sem localStorage, de propósito — sair da tela
  // e voltar fecha de novo; o que a Agenda abre mostrando é o dia, no alto.
  const [aDefinirAberta, setADefinirAberta] = useState(false);
  const [proximasAberta, setProximasAberta] = useState(false);

  // Abrir "Todas as próximas" mostra todos os dias expandidos: um dia recolhido
  // numa abertura anterior não fica escondido na próxima.
  function alternarProximas() {
    if (!proximasAberta) setDiasRecolhidos(new Set());
    setProximasAberta(a => !a);
  }
  const [novaPacienteOpen, setNovaPacienteOpen] = useState(false);
  const [pacienteNova, setPacienteNova] = useState(null);   // { id, n }: cadastrada de dentro do modal da consulta
  // Convite da paciente recém-criada pelo cadastro rápido: fica na faixa verde
  // do topo até a nutri dispensar. Sem isso o link de primeiro acesso ficaria
  // escondido na tela Cadastrar, e a paciente nunca receberia.
  const [convite, setConvite] = useState(null);
  const [mesVisivel, setMesVisivel] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [diaSelecionado, setDiaSelecionado] = useState(() => new Date());
  // O dia selecionado nasce RECOLHIDO: só o cabeçalho (com a contagem). Abre pela
  // seta ou ao clicar num dia do calendário.
  const [diaAberto, setDiaAberto] = useState(false);
  const [lembretes, setLembretes] = useState([]);
  const [enviadosLocais, setEnviadosLocais] = useState(new Map()); // consultaId → ISO timestamp do envio
  const [erroLembrete, setErroLembrete] = useState(null);
  // Separado do erroLembrete: aquele é erro de gravação e se apaga em 4s;
  // este é falha de leitura e some só quando a próxima leitura der certo.
  const [erroLembretesFetch, setErroLembretesFetch] = useState(null);

  /* ──────────────────────────────────────────────────────────────
     TAREFAS DA NUTRI (tabela lembretes_nutri)

     ATENÇÃO AO VOCABULÁRIO: nesta tela existem DUAS coisas diferentes.
       • `lembretes`  (acima) = aviso de WhatsApp que a nutri manda para a
         PACIENTE antes da consulta. Vive em colunas da tabela `consultas`
         (lembrete_ativo, lembrete_enviado) e alimenta o PainelLembretes.
       • `tarefas`    (aqui)  = recado pessoal da NUTRI, tabela
         `lembretes_nutri`. A paciente nunca lê estas linhas.
     São vizinhas e não têm nada a ver uma com a outra. Na tela elas se
     chamam "lembretes" e "Tarefas"; no código, nada aqui usa a palavra
     "lembrete". Não unifique as duas.
     ────────────────────────────────────────────────────────────── */
  const [tarefas, setTarefas] = useState([]);              // com data, da grade visível
  const [tarefasSemPrazo, setTarefasSemPrazo] = useState([]); // data = null, pendentes
  const [erroTarefa, setErroTarefa] = useState(null);

  // A faixa NÃO é o mês: gerarDiasCalendario devolve também os dias vizinhos
  // que aparecem esmaecidos na grade. Buscar só o mês deixaria uma tarefa do
  // dia 31 de agosto sem marca na célula visível de setembro. Mesma função que
  // o CalendarioMensal usa, para as duas coisas nunca discordarem.
  //
  // Serve tarefas E bloqueios — por isso o nome é da grade, e não de um dos
  // dois. Os dois seguem mesVisivel e precisam exatamente da mesma janela.
  const faixaGrade = useMemo(() => {
    const dias = gerarDiasCalendario(mesVisivel);
    return {
      de:  isoLocalDeData(dias[0].data),
      ate: isoLocalDeData(dias[dias.length - 1].data),
    };
  }, [mesVisivel]);

  // ─── Bloqueios de agenda (dia inteiro ou faixa de horário) ───
  const [bloqueios, setBloqueios] = useState([]);
  const [erroBloqueio, setErroBloqueio] = useState(null);
  const [bloqueioModalOpen, setBloqueioModalOpen] = useState(false);

  async function carregarBloqueios() {
    if (!user) return;
    const { data } = await supabase.from('bloqueios_agenda')
      .select('id, data, hora_inicio, hora_fim, motivo')
      .eq('nutri_id', user.id)
      .gte('data', faixaGrade.de).lte('data', faixaGrade.ate)
      // nullsFirst: o bloqueio de dia inteiro é a regra mais ampla e vem antes
      // das faixas. Mesmo motivo do nullsFirst das tarefas — o default do
      // Postgres em ASC é NULLS LAST, que jogaria o dia inteiro para o fim.
      .order('data').order('hora_inicio', { nullsFirst: true });
    setBloqueios(data ?? []);
  }

  async function excluirBloqueio(b) {
    if (!await confirmarJanela(
      `Remover o bloqueio de ${dataBR(b.data)}${textoFaixaBloqueio(b)}? ` +
      `Esta ação não pode ser desfeita.`
    )) return;
    setErroBloqueio(null);
    const r = await gravar(supabase.from('bloqueios_agenda').delete().eq('id', b.id),
      { rotulo: 'remover o bloqueio' });
    if (!r.ok) { setErroBloqueio(r.msg); return; }
    carregarBloqueios();
  }

  async function carregarTarefas() {
    if (!user) return;
    const [comData, semData] = await Promise.all([
      // Da grade visível inteira, passado E futuro, INCLUINDO as concluídas:
      // sem elas o dia se esvaziaria no instante em que ela marcasse a
      // caixinha, e o quadradinho sumiria do calendário como se a tarefa nunca
      // tivesse existido.
      supabase.from('lembretes_nutri')
        .select(COLS_TAREFA)
        .eq('nutri_id', user.id)
        .gte('data', faixaGrade.de).lte('data', faixaGrade.ate)
        // nullsFirst na hora: tarefa sem hora é do dia inteiro e vem antes
        // das marcadas, na lista e na faixa do topo da régua. O default do
        // Postgres em ASC é NULLS LAST, que jogaria o dia inteiro para o fim.
        .order('data').order('hora', { nullsFirst: true }).order('created_at'),

      // Sem prazo: aqui SÓ as pendentes. Uma tarefa sem data nunca "passa",
      // então as concluídas se acumulariam para sempre no bloco fixo.
      // `hora` vem junto só por simetria de formato — o check do banco
      // garante que ela é sempre nula quando não há data.
      supabase.from('lembretes_nutri')
        .select(COLS_TAREFA)
        .eq('nutri_id', user.id)
        .is('data', null).is('concluido_em', null)
        .order('created_at'),
    ]);
    // Coluna `obs` ainda não criada no banco (migração 2026-11-10 não rodou):
    // lê de novo sem ela, em vez de esvaziar a lista de tarefas.
    if (comData.error || semData.error) {
      const sem = (q) => q.select(COLS_TAREFA_SEM_OBS);
      const [c2, s2] = await Promise.all([
        sem(supabase.from('lembretes_nutri')).eq('nutri_id', user.id)
          .gte('data', faixaGrade.de).lte('data', faixaGrade.ate)
          .order('data').order('hora', { nullsFirst: true }).order('created_at'),
        sem(supabase.from('lembretes_nutri')).eq('nutri_id', user.id)
          .is('data', null).is('concluido_em', null).order('created_at'),
      ]);
      setTarefas(c2.data ?? []);
      setTarefasSemPrazo(s2.data ?? []);
      return;
    }
    setTarefas(comData.data ?? []);
    setTarefasSemPrazo(semData.data ?? []);
  }

  // Otimista com rollback, igual ao card da Visão: marcar é o gesto mais
  // barato da tela e não deve esperar ida ao banco. O id pode estar em
  // qualquer uma das duas listas, então as duas recebem o mesmo map.
  async function alternarTarefa(id, concluir) {
    const valor = concluir ? new Date().toISOString() : null;   // concluido_em é timestamptz
    const antes = { comData: tarefas, semPrazo: tarefasSemPrazo };
    const aplicar = (lista) => lista.map(t => (t.id === id ? { ...t, concluido_em: valor } : t));
    setTarefas(aplicar);
    setTarefasSemPrazo(aplicar);
    setErroTarefa(null);
    const r = await gravar(supabase.from('lembretes_nutri')
      .update({ concluido_em: valor }).eq('id', id), { rotulo: 'salvar a tarefa' });
    if (!r.ok) {
      setTarefas(antes.comData);
      setTarefasSemPrazo(antes.semPrazo);
      setErroTarefa('Não consegui salvar, tente novamente');
      setTimeout(() => setErroTarefa(null), 4000);
    }
  }

  // Criar/editar tarefa. Até aqui a Agenda só sabia LER e concluir: quem
  // criava era o card da Visão, que só oferece "Hoje / Amanhã / Sem data" e
  // nenhuma hora. É este modal que dá data arbitrária e horário.
  const [tarefaModal, setTarefaModal] = useState({ open: false, tarefa: null });
  // A tarefa nova nasce no dia que ela está olhando no calendário — criar
  // tarefa é quase sempre "neste dia aqui".
  const abrirTarefaNova = () => setTarefaModal({ open: true, tarefa: null });
  const abrirTarefaEdit = (tarefa) => setTarefaModal({ open: true, tarefa });
  const fecharTarefa    = () => setTarefaModal({ open: false, tarefa: null });

  // A função por referência, não chamada: o localStorage é lido uma vez na
  // montagem, não a cada render. Mesmo cuidado do painel de lembretes.
  const [visaoDia, setVisaoDia] = useState(lerVisao);
  function trocarVisao(id) {
    setVisaoDia(id);
    try { localStorage.setItem(CHAVE_VISAO, id); } catch { /* modo privado */ }
  }

  // Início da janela de consultas carregadas; cresce quando o calendário vai
  // para um mês antigo. O efeito vem ANTES do que chama carregar() ao abrir.
  const desdeRef = useRef(null);
  useEffect(() => {
    const novo = desdeISO({ hoje: new Date(), gradeDe: faixaGrade.de });
    if (desdeRef.current && novo >= desdeRef.current) return;
    const primeira = desdeRef.current === null;
    desdeRef.current = novo;
    if (!primeira) carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faixaGrade.de]);

  async function carregar() {
    if (!user) return;
    const colunasSemFaltou = `
        id, data_hora, duracao_min, tipo, status, modalidade, local_id, obs, encerrada_em,
        lembrete_ativo, lembrete_enviado,
        confirmada_em, confirmada_por, nao_confirmada_em, nao_confirmada_por, remarcada_de, oculta_paciente,
        paciente:pacientes(id, nome)
      `;
    // faltou_em/faltou_por vêm da migração 2026-11-12_consulta_faltou.sql. Se
    // ela ainda não rodou, a primeira consulta falha e a Agenda tenta de novo
    // sem as duas colunas — nada quebra, só não há "para resolver".
    const colunasComFaltou = colunasSemFaltou.replace('oculta_paciente,', 'oculta_paciente, faltou_em, faltou_por,');
    // agendada_por (migração 2026-11-14_consulta_agendada_por.sql): quem criou a
    // consulta. Mesma tolerância: sem a coluna, a consulta é refeita sem ela.
    const colunasComTudo = colunasComFaltou.replace('faltou_por,', 'faltou_por, agendada_por,');
    let colunas = colunasComTudo;
    // Janela, não tudo: o Supabase corta em 1000 linhas e esconderia as
    // futuras (janelaAgenda.js).
    const consultarJanela = (cols) => supabase
      .from('consultas')
      .select(cols)
      .eq('nutri_id', user.id)
      .or(filtroJanela(desdeRef.current ?? desdeISO({ hoje: new Date() })))
      .order('data_hora', { ascending: true });
    let { data, error } = await consultarJanela(colunas);
    if (error && /agendada_por/.test(error.message ?? '')) {
      colunas = colunasComFaltou;
      ({ data, error } = await consultarJanela(colunas));
    }
    if (error && /faltou_/.test(error.message ?? '')) {
      colunas = colunasSemFaltou;
      ({ data, error } = await consultarJanela(colunas));
    }
    if (error) {
      // Rede de segurança: se o filtro da janela falhar por qualquer motivo, a
      // Agenda volta ao comportamento de antes em vez de ficar vazia.
      console.warn('Agenda: janela de consultas falhou, carregando tudo:', error.message);
      ({ data } = await supabase
        .from('consultas')
        .select(colunas)
        .eq('nutri_id', user.id)
        .order('data_hora', { ascending: true }));
    }
    setConsultas(data ?? []);
  }

  async function carregarPacientes() {
    if (!user) return;
    const { data } = await supabase
      .from('pacientes').select('id, nome, modalidade, tipo_plano, status_paciente')
      .eq('nutri_id', user.id).order('nome');
    setPacientes(data ?? []);
  }

  // Traz os inativos também: consulta antiga pode apontar para um local
  // aposentado, e sem a linha dele o modal exibiria o select vazio.
  async function carregarLocais() {
    if (!user) return;
    const { data } = await supabase
      .from('locais_atendimento').select('id, nome, endereco, ativo, dias_semana, primeiro_horario_tarde')
      .eq('nutri_id', user.id).order('nome');
    setLocais(data ?? []);
  }

  async function verificarLembretes() {
    if (!user) return;
    const agora = new Date();
    const fim = new Date(agora.getTime() + JANELA_LEMBRETE_DIAS * 24 * 3600 * 1000);
    const { data, error } = await supabase
      .from('consultas')
      .select('id, data_hora, modalidade, local_id, lembrete_enviado, lembrete_enviado_em, confirmada_em, nao_confirmada_em, nao_confirmada_por, oculta_paciente, paciente:pacientes(id, nome, telefone)')
      .eq('nutri_id', user.id)
      .eq('lembrete_ativo', true)
      // Consulta com a data oculta da paciente NÃO sai do painel: ocultar vale só
      // para a tela e o push da paciente. Tirar daqui fazia 9 pacientes da semana
      // ficarem sem lembrete (04/11). O cartão ganha a etiqueta "data oculta".
      .eq('status', 'agendada')
      .gte('data_hora', agora.toISOString())
      .lte('data_hora', fim.toISOString())
      .order('data_hora', { ascending: true });
    if (error) {
      // Não esvazia a lista: painel vazio é indistinguível de "não há
      // lembretes", que é justamente o modo de falha que estamos consertando.
      setErroLembretesFetch('Não consegui carregar os lembretes. Tento de novo em 5 minutos.');
      return;
    }
    setErroLembretesFetch(null);
    setLembretes(data ?? []);
  }

  // Marca enviado: persiste no Supabase (fonte da verdade) e atualiza cache local.
  // Só é chamado ao clicar no botão — NUNCA automaticamente ao exibir o painel.
  async function marcarEnviado(consultaId) {
    const agora = new Date().toISOString();
    const r = await gravar(supabase.from('consultas')
      .update({ lembrete_enviado: true, lembrete_enviado_em: agora })
      .eq('id', consultaId), { rotulo: 'marcar o lembrete como enviado' });
    if (!r.ok) {
      setErroLembrete('Não consegui salvar, tente novamente');
      setTimeout(() => setErroLembrete(null), 4000);
      return;
    }
    setEnviadosLocais(prev => new Map([...prev, [consultaId, agora]]));
    // Atualiza o dado do DB na lista local sem re-fetch completo
    setLembretes(prev => prev.map(l =>
      l.id === consultaId ? { ...l, lembrete_enviado: true, lembrete_enviado_em: agora } : l
    ));
  }

  // Corrige o local da consulta para o que a regra de dias prevê (aviso do lembrete).
  async function corrigirLocal(consultaId, localId) {
    const r = await gravar(supabase.from('consultas')
      .update({ local_id: localId }).eq('id', consultaId), { rotulo: 'corrigir o local da consulta' });
    if (!r.ok) {
      setErroLembrete('Não consegui corrigir o local, tente novamente');
      setTimeout(() => setErroLembrete(null), 4000);
      return;
    }
    setLembretes(prev => prev.map(l => l.id === consultaId ? { ...l, local_id: localId } : l));
  }

  async function desfazerEnvio(consultaId) {
    const r = await gravar(supabase.from('consultas')
      .update({ lembrete_enviado: false, lembrete_enviado_em: null })
      .eq('id', consultaId), { rotulo: 'desfazer o envio do lembrete' });
    if (!r.ok) {
      setErroLembrete('Não consegui salvar, tente novamente');
      setTimeout(() => setErroLembrete(null), 4000);
      return;
    }
    setEnviadosLocais(prev => { const m = new Map(prev); m.delete(consultaId); return m; });
    setLembretes(prev => prev.map(l =>
      l.id === consultaId ? { ...l, lembrete_enviado: false, lembrete_enviado_em: null } : l
    ));
  }

  // Confirmação de presença (a nutri anota o que veio pelo WhatsApp).
  // UPDATE ISOLADO, só com as duas colunas: nunca passa pelo payload completo
  // do salvar() do modal, que sobrescreveria com um state possivelmente velho.
  // Atualiza o state local direto (igual marcarEnviado) — sem carregar(), que
  // refaz a lista inteira e faz o calendário piscar a cada clique.
  // As duas marcações de presença (confirmada / não confirmou) dividem este
  // corpo — só o patch muda. E o patch SEMPRE traz as três colunas: mandar só a
  // que liga deixaria a outra preenchida e o UPDATE bateria na constraint
  // consultas_confirmacao_exclusiva. Nenhuma delas toca data_hora, então o
  // trigger consultas_limpa_ao_reagendar_tg não dispara aqui.
  async function aplicarPresenca(consultaId, patch, mensagemErro) {
    // Guarda o valor anterior para reverter se o banco recusar
    const anterior = (consultas ?? []).find(c => c.id === consultaId);
    setConsultas(prev => (prev ?? []).map(c => c.id === consultaId ? { ...c, ...patch } : c));
    // Espelha no painel de lembretes: responder tira o cartão da lista na hora
    // e desfazer traz de volta, sem esperar o poll de 5 minutos.
    setLembretes(prev => prev.map(l => l.id === consultaId ? {
      ...l,
      confirmada_em:     patch.confirmada_em,
      nao_confirmada_em: patch.nao_confirmada_em,
    } : l));

    const r = await gravar(supabase.from('consultas').update(patch).eq('id', consultaId),
      { rotulo: 'salvar a confirmação' });
    if (!r.ok) {
      setConsultas(prev => (prev ?? []).map(c => c.id === consultaId ? {
        ...c,
        confirmada_em:     anterior?.confirmada_em     ?? null,
        confirmada_por:    anterior?.confirmada_por    ?? null,
        nao_confirmada_em: anterior?.nao_confirmada_em ?? null,
        nao_confirmada_por: anterior?.nao_confirmada_por ?? null,
      } : c));
      setLembretes(prev => prev.map(l => l.id === consultaId ? {
        ...l,
        confirmada_em:     anterior?.confirmada_em     ?? null,
        nao_confirmada_em: anterior?.nao_confirmada_em ?? null,
      } : l));
      setErroLembrete(mensagemErro);
      setTimeout(() => setErroLembrete(null), 4000);
    }
  }

  // Esconde (ou mostra) a data da consulta para a paciente — a nutri segue vendo
  // tudo. UPDATE isolado de uma coluna, com estado local otimista como as
  // presenças; reverte se o banco recusar. Esconder também tira a consulta do
  // painel de lembretes só ganha a etiqueta "data oculta" (a consulta continua lá).
  async function toggleOculta(consultaId, ocultar) {
    const anterior = (consultas ?? []).find(c => c.id === consultaId);
    setConsultas(prev => (prev ?? []).map(c => c.id === consultaId ? { ...c, oculta_paciente: ocultar } : c));
    const r = await gravar(supabase.from('consultas').update({ oculta_paciente: ocultar }).eq('id', consultaId),
      { rotulo: ocultar ? 'ocultar a data da paciente' : 'mostrar a data para a paciente' });
    if (!r.ok) {
      setConsultas(prev => (prev ?? []).map(c => c.id === consultaId ? { ...c, oculta_paciente: !!anterior?.oculta_paciente } : c));
      setErroLembrete('Não consegui salvar, tente novamente');
      setTimeout(() => setErroLembrete(null), 4000);
      return;
    }
    verificarLembretes();
  }

  // "Para resolver": consulta que já passou e continua agendada. Três saídas,
  // todas com UPDATE isolado e estado local otimista, revertido se o banco
  // recusar: Compareceu (vira realizada), Faltou (faltou_em; segue agendada) e
  // Cancelou (aviso em cima da hora = cancelamento, não falta).
  const [desfazerResolver, setDesfazerResolver] = useState(null);
  async function resolverConsulta(c, acao) {
    const patches = {
      compareceu: { status: 'realizada', encerrada_em: new Date().toISOString() },
      faltou:     { faltou_em: new Date().toISOString(), faltou_por: 'nutri' },
      cancelou:   { status: 'cancelada' },
    };
    const rotulos = { compareceu: 'marcar como realizada', faltou: 'registrar a falta', cancelou: 'cancelar a consulta' };
    const patch = patches[acao];
    const anterior = { status: c.status, encerrada_em: c.encerrada_em ?? null, faltou_em: c.faltou_em ?? null, faltou_por: c.faltou_por ?? null };
    setConsultas(prev => (prev ?? []).map(x => x.id === c.id ? { ...x, ...patch } : x));
    const r = await gravar(supabase.from('consultas').update(patch).eq('id', c.id), { rotulo: rotulos[acao] });
    if (!r.ok) {
      setConsultas(prev => (prev ?? []).map(x => x.id === c.id ? { ...x, ...anterior } : x));
      setErroLembrete(/faltou_/.test(r.msg ?? '')
        ? 'Para registrar faltas falta rodar a atualização do banco (migração faltou).'
        : 'Não consegui salvar, tente novamente');
      setTimeout(() => setErroLembrete(null), 5000);
      return;
    }
    setDesfazerResolver({ id: c.id, anterior, nome: c.paciente?.nome ?? 'a paciente', acao });
    setTimeout(() => setDesfazerResolver(d => (d?.id === c.id ? null : d)), 10000);
  }
  async function desfazerUltimaResolucao() {
    const d = desfazerResolver;
    if (!d) return;
    setDesfazerResolver(null);
    const volta = { status: d.anterior.status, encerrada_em: d.anterior.encerrada_em, faltou_em: d.anterior.faltou_em, faltou_por: d.anterior.faltou_por };
    // Só manda as colunas que a ação mexeu: não toca em faltou_* se a falta não foi usada.
    const payload = d.acao === 'faltou'
      ? { faltou_em: null, faltou_por: null }
      : d.acao === 'compareceu' ? { status: volta.status, encerrada_em: volta.encerrada_em } : { status: volta.status };
    setConsultas(prev => (prev ?? []).map(x => x.id === d.id ? { ...x, ...volta } : x));
    const r = await gravar(supabase.from('consultas').update(payload).eq('id', d.id), { rotulo: 'desfazer' });
    if (!r.ok) { carregar(); setErroLembrete('Não consegui desfazer, tente novamente'); setTimeout(() => setErroLembrete(null), 4000); }
  }

  // Confirmar zera nao_confirmada_em — espelha no cliente o que a RPC da
  // paciente faz no servidor: a resposta nova substitui a anterior.
  function toggleConfirmada(consultaId, confirmar) {
    return aplicarPresenca(
      consultaId,
      confirmar
        ? { confirmada_em: new Date().toISOString(), confirmada_por: 'nutri', nao_confirmada_em: null, nao_confirmada_por: null }
        : { confirmada_em: null, confirmada_por: null, nao_confirmada_em: null, nao_confirmada_por: null },
      'Não consegui salvar a confirmação, tente novamente',
    );
  }

  // Simétrica da anterior: marcar que não vem apaga uma confirmação existente,
  // e desmarcar devolve a consulta ao estado pendente (os dois campos nulos).
  function toggleNaoConfirmada(consultaId, marcar) {
    return aplicarPresenca(
      consultaId,
      marcar
        ? { confirmada_em: null, confirmada_por: null, nao_confirmada_em: new Date().toISOString(), nao_confirmada_por: 'nutri' }
        : { confirmada_em: null, confirmada_por: null, nao_confirmada_em: null, nao_confirmada_por: null },
      'Não consegui salvar, tente novamente',
    );
  }

  // Remarcar da LINHA (pedido 8, 2026-10-08): tira a consulta do calendário e
  // a deixa em "A definir" — a MESMA linha, com data_hora null e o status
  // ainda 'agendada'. Nada é cancelado, então pacote, contrato e Jornada não
  // mudam. Quem zera confirmação, "não confirmou", lembrete e push é o trigger
  // consultas_limpa_ao_reagendar_tg, que dispara porque data_hora muda.
  //
  // O .eq('status', 'agendada') e o .select('id') fazem do update uma
  // pergunta com resposta: se a consulta mudou de status em outra aba, ou o
  // RLS recusou em silêncio, volta zero linha — e isso é erro, não sucesso.
  //
  // `mandandoId` desabilita o botão da linha durante a gravação: o confirm
  // não impede um segundo clique enquanto o update está no ar.
  const [mandandoId, setMandandoId] = useState(null);
  async function mandarParaADefinir(c) {
    if (c.status !== 'agendada' || !c.data_hora || mandandoId) return false;
    const nome = c.paciente?.nome ?? 'paciente sem nome';
    if (!await confirmarJanela(
      `Tirar a consulta de ${nome} (${dataConsultaBR(c.data_hora)}) do calendário e mandar para "A definir"? ` +
      'A confirmação de presença e o lembrete dessa consulta serão zerados. ' +
      'A paciente fica em "A definir" até você dar uma nova data, e a data de antes fica registrada.'
    )) return false;
    setMandandoId(c.id);
    setErroLembrete(null);
    try {
      const { data, error } = await supabase.from('consultas')
        .update({ data_hora: null, remarcada_de: c.data_hora })
        .eq('id', c.id)
        .eq('status', 'agendada')
        .select('id');
      if (error || data?.length !== 1) {
        setErroLembrete(error
          ? 'Não consegui mandar para "A definir": ' + error.message
          : 'Não consegui mandar para "A definir": a consulta não foi alterada. Recarregue a página e tente de novo.');
        setTimeout(() => setErroLembrete(null), 6000);
        return false;
      }
      // O mesmo recarregamento de depois de salvar no modal: a consulta muda
      // de seção e o painel de lembretes perde o cartão dela.
      setEnviadosLocais(prev => { const m = new Map(prev); m.delete(c.id); return m; });
      await Promise.all([carregar(), verificarLembretes()]);
      return true;
    } catch (err) {
      setErroLembrete('Não consegui mandar para "A definir": ' + (err?.message ?? 'tente de novo'));
      setTimeout(() => setErroLembrete(null), 6000);
      return false;
    } finally {
      setMandandoId(null);
    }
  }

  useEffect(() => {
    carregar();
    carregarPacientes();
    carregarLocais();
    verificarLembretes();
    const intervalo = setInterval(verificarLembretes, 5 * 60 * 1000);
    return () => clearInterval(intervalo);
  }, [user]);

  // Separado do efeito acima porque também dispara ao trocar de mês. Sem
  // setInterval: ao contrário do painel de WhatsApp, tarefa não tem janela de
  // tempo para vigiar.
  useEffect(() => {
    carregarTarefas();
  }, [user, faixaGrade.de, faixaGrade.ate]);

  // Mesma janela e mesmo gatilho das tarefas, em efeito próprio: uma falha ao
  // carregar bloqueio não deve esvaziar a lista de tarefas, e vice-versa.
  useEffect(() => {
    carregarBloqueios();
  }, [user, faixaGrade.de, faixaGrade.ate]);

  // Realtime: a paciente confirma pelo app e o chip vira verde sem F5; a nutri
  // remarca em outra aba/celular e o horário acompanha.
  // Copia uma LISTA FECHADA de colunas escalares, em vez de chamar carregar()
  // — que refaz a lista e faz o calendário piscar (mesma razão do
  // toggleConfirmada). Espalhar payload.new inteiro apagaria o join
  // `paciente:pacientes(...)`, que o realtime não traz.
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`agenda-consultas-${user.id}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'consultas',
        filter: `nutri_id=eq.${user.id}`,
      }, payload => {
        const nova = payload.new;
        if (!nova?.id) return;
        setConsultas(prev => (prev ?? []).map(c => c.id === nova.id
          ? {
              ...c,
              data_hora:         nova.data_hora,
              lembrete_enviado:  nova.lembrete_enviado,
              confirmada_em:     nova.confirmada_em,
              confirmada_por:    nova.confirmada_por,
              nao_confirmada_em: nova.nao_confirmada_em,
              nao_confirmada_por: nova.nao_confirmada_por,
            }
          : c));
        // Remarcar em outro lugar zera lembrete_enviado pelo trigger. O cache
        // local tem prioridade na pintura do cartão, então copiar a coluna sem
        // apagar a entrada do cache não mudaria nada na tela.
        setEnviadosLocais(prev => {
          if (!prev.has(nova.id) || nova.lembrete_enviado) return prev;
          const m = new Map(prev); m.delete(nova.id); return m;
        });
        // A paciente confirma pelo app e o cartão sai do painel sozinho. O
        // nao_confirmada_em vem junto porque a RPC dela o zera no mesmo UPDATE
        // — sem espelhar, o painel local seguiria achando que ela não vem.
        setLembretes(prev => prev.map(l => l.id === nova.id
          ? {
              ...l,
              data_hora:           nova.data_hora,
              lembrete_enviado:    nova.lembrete_enviado,
              lembrete_enviado_em: nova.lembrete_enviado_em,
              confirmada_em:       nova.confirmada_em,
              nao_confirmada_em:   nova.nao_confirmada_em,
            }
          : l));
      })
      .subscribe(avisarStatus('agenda-consultas'));
    return () => { supabase.removeChannel(channel); };
  }, [user]);

  const agora = new Date().toISOString();
  const ativas = (consultas ?? []).filter(c => c.status !== 'cancelada');
  const futuras = ativas.filter(c => c.data_hora && c.data_hora >= agora);
  // Uma linha por paciente: só a próxima consulta a agendar (lib/aDefinir.js).
  const aDefinir = proximaADefinirPorPaciente(ativas.filter(c => !c.data_hora));
  const pacientesCanceladas = pacientesComCancelada(consultas ?? [], agora);

  // Busca da seção "A definir", por nome da paciente. Sem useMemo pela mesma
  // razão do `diasFuturos` logo abaixo: `aDefinir` nasce de um filter novo a
  // cada render, então a memoização nunca acertaria o cache — pagaria a
  // comparação de dependências sem jamais reusar. São dezenas de linhas.
  const qADefinir = normalizarBusca(buscaADefinir);
  const aDefinirFiltradas = qADefinir
    ? aDefinir.filter(c => normalizarBusca(c.paciente?.nome).includes(qADefinir))
    : aDefinir;
  // Pendente de verdade = os DOIS campos nulos. Quem a nutri marcou como "não
  // confirmou" já teve resposta; contá-la aqui pediria uma ação que ela já fez.
  const aConfirmar = futuras.filter(c =>
    podeConfirmar(c) && !c.confirmada_em && !c.nao_confirmada_em).length;

  // Dias que ainda não acabaram — é o que a lista "Todas as próximas" mostra,
  // no lugar de `futuras`.
  //
  // O corte é no DIA, não na consulta: o grupo fica na tela enquanto a ÚLTIMA
  // consulta dele não passar. Numa terça com 9h, 14h e 17h, às 15h a terça
  // continua inteira; antes ela encolhia para só a das 17h, e a nutri perdia de
  // vista o que ainda estava acontecendo no dia.
  //
  // Sem useMemo de propósito: `ativas` é um filter novo a cada render, então a
  // memoização nunca acertaria o cache. São dezenas de itens.
  //
  // A ordem sai de graça da consulta ao banco (.order('data_hora')): os dias
  // saem cronológicos e as consultas dentro de cada dia também.
  const diasFuturos = [];
  {
    const porChave = new Map();
    for (const c of ativas) {
      if (!c.data_hora) continue;
      const chave = chaveDia(new Date(c.data_hora));
      let g = porChave.get(chave);
      if (!g) { g = { chave, consultas: [] }; porChave.set(chave, g); diasFuturos.push(g); }
      g.consultas.push(c);
    }
  }
  // Comparação NUMÉRICA, não de strings como nas linhas de `futuras` acima:
  // data_hora vem do Postgres com sufixo +00:00 e `agora` termina em Z, então
  // comparar texto só funciona porque o prefixo costuma decidir antes. Aqui o
  // corte é exatamente "a última já passou?", e o limite deixa de ser hipótese.
  //
  // Sai do MESMO `agora` da linha de cima, e não de um Date.now() próprio: duas
  // leituras de relógio podem cair em segundos diferentes, e aí os dois cortes
  // discordariam sobre uma consulta bem no limite.
  const agoraMs = new Date(agora).getTime();
  // "Próximos 7 dias" (pedido de 2026-11-24): de AMANHÃ até daqui a 7 dias.
  // Hoje já tem o seu card ("Consultas em …") e não se repete aqui; o que passa
  // de 7 dias a nutri acha pelo calendário.
  const inicioAmanha = new Date(agoraMs);
  inicioAmanha.setHours(0, 0, 0, 0);
  inicioAmanha.setDate(inicioAmanha.getDate() + 1);
  const fimJanela = new Date(inicioAmanha);
  fimJanela.setDate(fimJanela.getDate() + 7);
  // Consulta com a data OCULTA da paciente (a nutri está reagendando) não entra
  // nesta lista: não há o que confirmar nem lembrar enquanto ela está oculta. Um
  // dia que fica sem nenhuma consulta some junto. Continua nos outros lugares
  // (calendário, cartão do dia, "Para resolver").
  const diasVisiveis = diasFuturos
    .filter(g => {
      const t = new Date(g.consultas[0].data_hora).getTime();
      return t >= inicioAmanha.getTime() && t < fimJanela.getTime();
    })
    .map(g => ({ ...g, consultas: g.consultas.filter(c => !c.oculta_paciente) }))
    .filter(g => g.consultas.length > 0);

  // "Para resolver", agora por dia: as consultas que já passaram e seguem
  // agendadas, agrupadas no dia delas (mais antigo primeiro), cada grupo num
  // cartão igual ao dos "Próximos 7 dias". A regra de quem entra é a de sempre
  // (filaParaResolver); só mudou onde aparece.
  const diasParaResolver = [];
  {
    const porChave = new Map();
    const ordenadas = filaParaResolver(consultas ?? [], new Date())
      .sort((a, b) => new Date(a.data_hora).getTime() - new Date(b.data_hora).getTime());
    const chaveHoje = chaveDia(new Date());
    for (const c of ordenadas) {
      const chave = chaveDia(new Date(c.data_hora));
      // As de hoje já estão no cartão "Consultas em hoje", com os mesmos botões.
      if (chave === chaveHoje) continue;
      let g = porChave.get(chave);
      if (!g) { g = { chave, consultas: [] }; porChave.set(chave, g); diasParaResolver.push(g); }
      g.consultas.push(c);
    }
  }
  const nParaResolver = diasParaResolver.reduce((t, g) => t + g.consultas.length, 0);
  // Essentia no fim do pacote que ainda não renovou (lib/renovacaoAVencer.js).
  const renovacoesPendentes = renovacoesAOferecer(consultas ?? [], pacientes, new Date());

  // "Compareceu" em lote para um dia de "Para resolver": uma a uma pela mesma
  // resolverConsulta (a de sempre), depois de confirmar. O "Desfazer" guarda só
  // a última — por isso o aviso antes.
  async function compareceramTodas(grupo) {
    const n = grupo.consultas.length;
    if (!await confirmarJanela(
      `Marcar as ${n} consultas de ${rotuloDoDia(new Date(grupo.consultas[0].data_hora))} como realizadas (compareceram)? ` +
      'Quem faltou ou cancelou, resolva antes, uma a uma.')) return;
    for (const c of grupo.consultas) await resolverConsulta(c, 'compareceu');
  }

  // Quem já respondeu sai do painel: o lembrete existe para arrancar a
  // confirmação, e insistir com quem já respondeu é ruído — vale tanto para
  // quem confirmou (nutri pelo WhatsApp ou paciente pelo app) quanto para quem
  // a nutri marcou que não vem.
  // Confirmadas ficam NA MESMA lista, no dia certo, com a etiqueta "Confirmada":
  // a nutri ainda pode querer mandar o lembrete. Só sai quem disse que não vem.
  const lembretesPendentes = useMemo(
    () => lembretes.filter(l => !l.nao_confirmada_em),
    [lembretes],
  );
  // Contagens próprias, não a subtração de antes: com dois motivos de saída, a
  // diferença `total - pendentes` juntaria os dois num rótulo só e anunciaria
  // "3 confirmadas" contando quem disse que NÃO vem.
  const confirmadasOcultas = useMemo(
    () => lembretes.filter(l => l.confirmada_em).length,
    [lembretes],
  );
  const semConfirmacaoOcultas = useMemo(
    () => lembretes.filter(l => l.nao_confirmada_em).length,
    [lembretes],
  );

  // Consultas do dia selecionado. O dia é o de BELÉM, não o do aparelho: uma
  // consulta das 18:00 é 21:00Z, e ler esse instante no fuso de quem olha
  // jogaria ela para o dia seguinte fora de UTC-3. partesLocaisISO já devolve
  // a data no fuso da clínica — mesma fonte que a régua do dia usa para a hora.
  // O `.filter(c => c.data_hora)` acima é obrigatório antes dela: com null,
  // partesLocaisISO cai na epoch em vez de devolver vazio.
  const consultasDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    const alvo = isoLocalDeData(diaSelecionado);
    return (consultas ?? [])
      .filter(c => c.status !== 'cancelada')
      .filter(c => c.data_hora)
      .filter(c => partesLocaisISO(c.data_hora).data === alvo)
      .sort((a, b) => a.data_hora.localeCompare(b.data_hora));
  }, [consultas, diaSelecionado]);

  // Tarefas do dia selecionado. A comparação é entre STRINGS 'YYYY-MM-DD':
  // `data` é coluna `date`, e construir Date a partir dela só para comparar
  // reintroduziria o fuso que a coluna existe para evitar.
  const tarefasDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    const alvo = isoLocalDeData(diaSelecionado);
    return tarefas.filter(t => t.data === alvo);
  }, [tarefas, diaSelecionado]);

  const bloqueiosDoDiaBruto = useMemo(() => {
    if (!diaSelecionado) return [];
    const alvo = isoLocalDeData(diaSelecionado);
    return bloqueios.filter(b => b.data === alvo);
  }, [bloqueios, diaSelecionado]);

  // Horários livres do dia inteiro (grade do dia), para a régua: cada um vira
  // uma área clicável que abre a consulta nova naquele horário.
  const horariosLivresDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    const dataISO = isoLocalDeData(diaSelecionado);
    if (feriadoDe(dataISO)) return [];   // feriado: horário não é oferecido por clique
    return horariosLivres({
      data: dataISO, duracaoMin: 30, consultas: consultasDoDia, bloqueios: bloqueiosDoDiaBruto,
      grade: gradeDoLocal(localDoDia(locais, dataISO)),
    });
  }, [consultasDoDia, bloqueiosDoDiaBruto, diaSelecionado, locais]);

  // Lista do dia: consultas E tarefas no mesmo card, na ordem dos horários.
  // Tarefa sem hora (dia inteiro) vem primeiro; tarefa com hora entra entre as
  // consultas; as faixas Manhã/Tarde valem para os dois.
  const itensDoDia = useMemo(() => {
    const diaInteiro = tarefasDoDia.filter(t => !t.hora).map(t => ({ k: 't', t, min: -1, periodo: null }));
    const comHora = [
      ...consultasDoDia.map(c => ({
        k: 'c', c, min: minutosDeHHMM(partesLocaisISO(c.data_hora).hora) ?? 0, periodo: periodoDoDia(c.data_hora),
      })),
      ...tarefasDoDia.filter(t => t.hora).map(t => {
        const min = minutosDeHHMM(t.hora) ?? 0;
        return { k: 't', t, min, periodo: min < 12 * 60 ? PERIODO_MANHA : PERIODO_TARDE };
      }),
    ].sort((a, b) => a.min - b.min || (a.k === 'c' ? -1 : 1));
    // Horários livres ENTRE a primeira e a última consulta do dia (k: 'l'):
    // são clicáveis para adicionar uma paciente naquele horário. Só buracos —
    // listar a grade inteira de um dia vazio poluiria a lista.
    const mins = comHora.filter(x => x.k === 'c').map(x => x.min);
    let livresNoMeio = [];
    if (mins.length && diaSelecionado && !feriadoDe(isoLocalDeData(diaSelecionado))) {
      const dataISO = isoLocalDeData(diaSelecionado);
      const grade = gradeDoLocal(localDoDia(locais, dataISO));
      const livres = horariosLivres({
        data: dataISO, duracaoMin: 30, consultas: consultasDoDia, bloqueios: bloqueiosDoDiaBruto, grade,
      });
      const ini = Math.min(...mins), fim = Math.max(...mins);
      livresNoMeio = livres
        .map(h => ({ k: 'l', hora: h, min: minutosDeHHMM(h) ?? 0 }))
        .filter(x => x.min > ini && x.min < fim)
        .map(x => ({ ...x, periodo: x.min < 12 * 60 ? PERIODO_MANHA : PERIODO_TARDE }));
    }
    return [...diaInteiro, ...[...comHora, ...livresNoMeio].sort((a, b) => a.min - b.min || (a.k === 'l' ? 1 : a.k === 'c' ? -1 : 0))];
  }, [consultasDoDia, tarefasDoDia, bloqueiosDoDiaBruto, diaSelecionado, locais]);

  const bloqueiosDoDia = useMemo(() => {
    if (!diaSelecionado) return [];
    const alvo = isoLocalDeData(diaSelecionado);
    return bloqueios.filter(b => b.data === alvo);
  }, [bloqueios, diaSelecionado]);

  // Notas fiscais pendentes: um só carregamento para o resumo e para o aviso
  // na linha da 1ª consulta.
  const notasPendentes = useNotasPendentes(user?.id);

  // "Para resolver" vive junto da lista do dia (mesmo card); na régua fica
  // logo acima dela. Uma única instância por vez.
  const paraResolverEl = (embutido) => (
    <ParaResolver
      embutido={embutido}
      // A fila saiu daqui: cada consulta que já passou aparece na lista, dentro
      // do cartão do PRÓPRIO dia. Este componente ficou só com o "Desfazer".
      fila={[]}
      onResolver={resolverConsulta}
      desfazer={desfazerResolver}
      onDesfazer={desfazerUltimaResolucao}
      confirmouAntes={confirmouAntes}
    />
  );

  const abrirNova = () => setModalState({ open: true, consulta: null, pacienteInicialId: null, remarcando: false });
  // Clique num horário livre da lista/régua: modal de consulta NOVA já na data do dia e na hora clicada.
  const abrirNovaNoHorario = (hora) => setModalState({ open: true, consulta: null, pacienteInicialId: null, remarcando: false, dataInicial: isoLocalDeData(diaSelecionado), horaInicial: hora });
  const abrirEdit = (consulta) => setModalState({ open: true, consulta, pacienteInicialId: null, remarcando: false });
  const fechar = () => { setPacienteNova(null); setModalState({ open: false, consulta: null, pacienteInicialId: null, remarcando: false }); };
  // Remarcar da linha: abre o modal já no modo remarcação (nova data) — de lá
  // ela também pode deixar em "A definir".
  const abrirRemarcar = (consulta) => setModalState({ open: true, consulta, pacienteInicialId: null, remarcando: true });

  // Busca ampla da barra de ações: escolher a paciente abre o modal de consulta
  // NOVA já com ela dentro (`consulta: null` é o que faz o modal ser criação).
  //
  // Mesmo caminho que o cadastro rápido já usa em pacienteCriada() — o
  // pacienteInicialId atravessa o render e chega no `pacienteInicial` do
  // ConsultaModal, que dali herda a modalidade do perfil, sugere o local e
  // dispara a contagem que sugere o número da consulta. Nada disso precisa ser
  // repetido aqui.
  //
  // Sem `await carregarPacientes()`, ao contrário do cadastro rápido: lá a
  // paciente tinha acabado de nascer e ainda não estava em `pacientes`; aqui
  // ela veio da própria lista.
  const agendarPara = (pacienteId) =>
    setModalState({ open: true, consulta: null, pacienteInicialId: pacienteId, remarcando: false });

  // Depois de salvar/remarcar as DUAS listas precisam voltar do banco. Só
  // carregar() deixaria o painel de lembretes com o horário velho até o poll
  // de 5 minutos — e é dele que sai o texto do WhatsApp, então o lembrete iria
  // à paciente com o horário ANTIGO.
  //
  // O cache de envio some junto: remarcar dispara o trigger
  // consultas_limpa_ao_reagendar_tg, que zera lembrete_enviado no banco, mas o
  // cartão lê enviadosLocais ANTES do banco — sem apagar a entrada, o selo
  // verde "Enviado" ficaria até um F5 e a nutri não reenviaria o lembrete.
  // Consulta nova não tem id, e também não tem nada em cache para limpar.
  async function consultaSalva(consultaId) {
    fechar();
    if (consultaId) {
      setEnviadosLocais(prev => { const m = new Map(prev); m.delete(consultaId); return m; });
    }
    await Promise.all([carregar(), verificarLembretes()]);
  }

  // Fluxo do cadastro rápido: fecha o modal de cadastro, mostra o convite e
  // emenda direto no agendamento com a paciente já escolhida.
  // O await em carregarPacientes() é obrigatório: o select do ConsultaModal lê
  // de `pacientes`, e montar o modal antes da lista chegar deixaria o campo em
  // branco (value sem <option> correspondente).
  async function pacienteCriada({ paciente, pendente, avisoPendente }) {
    setNovaPacienteOpen(false);
    setConvite({ paciente, pendente, avisoPendente });
    await carregarPacientes();
    // Cadastrada de dentro de "Nova consulta": o modal continua aberto, com o
    // que já estava preenchido, e só ganha a paciente. Fora dele (botão "Nova
    // paciente" da barra), abre o agendamento já com ela, como sempre.
    if (modalState.open && !modalState.consulta) setPacienteNova({ id: paciente.id, n: Date.now() });
    else setModalState({ open: true, consulta: null, pacienteInicialId: paciente.id });
  }

  return (
    <>
      <div className="page-title">Agenda</div>
      <div className="page-sub">
        {consultas === undefined ? 'Carregando…' : (
          <>
            {`${futuras.length} consulta${futuras.length === 1 ? '' : 's'} agendada${futuras.length === 1 ? '' : 's'}`}
            {aConfirmar > 0 && (
              <span style={{ color: 'var(--orange)' }}> · {aConfirmar} a confirmar</span>
            )}
          </>
        )}
      </div>

      {/* Só uma lista: sem aviso, selo ou push (decisão de 12/10/2026). */}
      <SemConsultaAgenda nutriId={user?.id} />

      {convite && (
        <FaixaConvite
          convite={convite}
          nutriId={user.id}
          onDispensar={() => setConvite(null)}
        />
      )}

      {/* flexWrap + o flex:1 da busca: em tela estreita o campo desce para a
          linha de cima inteiro, em vez de os dois botões o espremerem a nada.
          O marginRight:auto é o que mantém os botões colados à direita quando
          tudo cabe numa linha só. */}
      <div style={{
        display: 'flex', justifyContent: 'flex-end', alignItems: 'center',
        gap: 8, marginBottom: 14, flexWrap: 'wrap',
      }}>
        {/* Busca ampla — qualquer paciente com perfil, não só as de "A definir".
            É atalho para "Nova consulta", não filtro da tela: por isso mora na
            barra de AÇÕES e não acima do título, que sugeriria filtrar o que
            está abaixo. Escondida sem paciente nenhuma, pelo mesmo motivo do
            disabled do botão ao lado — não haveria o que oferecer, e a tela já
            mostra o aviso logo abaixo. */}
        {pacientes.length > 0 && (
          <div style={{ flex: '1 1 220px', minWidth: 200, maxWidth: 380, marginRight: 'auto' }}>
            <SelectPacienteBusca
              pacientes={pacientes}
              value=""
              onChange={agendarPara}
              limparAoEscolher
              placeholder="Agendar para uma paciente…"
            />
          </div>
        )}
        <button className="btn-outline" onClick={() => setNovaPacienteOpen(true)}>
          <i className="ti ti-user-plus" style={{ fontSize: 15 }} aria-hidden="true"></i> Nova paciente
        </button>
        {/* Sem `disabled`, ao contrário de "Nova consulta": tarefa é da nutri
            e não depende de haver paciente cadastrada. */}
        <button className="btn-outline" onClick={abrirTarefaNova}>
          <i className="ti ti-plus" style={{ fontSize: 15 }} aria-hidden="true"></i> Tarefa
        </button>
        <button className="btn" onClick={abrirNova} disabled={pacientes.length === 0}>
          <i className="ti ti-plus" style={{ fontSize: 15 }} aria-hidden="true"></i> Nova consulta
        </button>
      </div>

      {pacientes.length === 0 && (
        <div className="al-b" style={{ marginBottom: 12 }}>
          <i className="ti ti-info-circle" style={{ fontSize: 16, color: 'var(--blue)', marginTop: 1 }} aria-hidden="true"></i>
          <div>
            <div className="al-t" style={{ color: 'var(--blue)' }}>Cadastre uma paciente primeiro</div>
            <div className="al-d">A agenda precisa de pelo menos uma paciente para você poder marcar consultas.</div>
            <button className="btn" onClick={() => setNovaPacienteOpen(true)}
              style={{ marginTop: 8, fontSize: 12 }}>
              <i className="ti ti-user-plus" style={{ fontSize: 14 }} aria-hidden="true"></i> Nova paciente
            </button>
          </div>
        </div>
      )}

      {erroLembrete && (
        <div style={{
          background: 'var(--red-bg)', color: 'var(--red)',
          padding: '8px 12px', borderRadius: 8, marginBottom: 12,
          fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
        }}>
          <i className="ti ti-alert-circle" aria-hidden="true" />
          {erroLembrete}
        </div>
      )}

      {erroLembretesFetch && (
        <div style={{
          background: 'var(--red-bg)', color: 'var(--red)',
          padding: '8px 12px', borderRadius: 8, marginBottom: 12,
          fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
        }}>
          <i className="ti ti-alert-circle" aria-hidden="true" />
          {erroLembretesFetch}
        </div>
      )}

      <CalendarioMensal
        mesVisivel={mesVisivel}
        diaSelecionado={diaSelecionado}
        consultas={consultas ?? []}
        tarefas={tarefas}
        bloqueios={bloqueios}
        onMudarMes={setMesVisivel}
        onSelecionarDia={(d) => { setDiaSelecionado(d); setDiaAberto(true); }}
      />

      <CobrancasDoDia nutriId={user?.id} />

      <NotasDaSemana notas={notasPendentes} />

      {lembretes.length > 0 && (
        <PainelLembretes
          lembretes={lembretesPendentes}
          confirmadas={confirmadasOcultas}
          semConfirmacao={semConfirmacaoOcultas}
          locais={locais}
          enviadosLocais={enviadosLocais}
          onEnviar={marcarEnviado}
          onDesfazer={desfazerEnvio}
          onCorrigirLocal={corrigirLocal}
        />
      )}

      {/* Alternador lista ↔ régua. Fica na linha do rótulo do dia, e não no
          topo da tela, porque troca só ESTA região — o calendário, "A
          definir" e "Todas as próximas" são os mesmos nas duas visões. */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 10, flexWrap: 'wrap',
      }}>
        <button type="button" className="section-label"
          onClick={() => setDiaAberto(a => !a)} aria-expanded={diaAberto}
          title={diaAberto ? 'Recolher o dia' : 'Abrir o dia'}
          style={{
            marginBottom: 0, background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 6, textAlign: 'left', fontFamily: 'inherit',
            fontSize: 14,
          }}>
          <i className={`ti ti-chevron-${diaAberto ? 'down' : 'right'}`} style={{ fontSize: 18 }} aria-hidden="true" />
          {visaoDia === 'regua' ? 'Dia ' : 'Consultas em '}
          {diaSelecionado.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}
          {!diaAberto && (() => {
            const nC = consultasDoDia.length, nT = tarefasDoDia.length;
            const partes = [nC ? `${nC} consulta${nC > 1 ? 's' : ''}` : null, nT ? `${nT} tarefa${nT > 1 ? 's' : ''}` : null].filter(Boolean);
            return <span style={{ fontWeight: 500, opacity: 0.8 }}> · {partes.length ? partes.join(' · ') : 'nada neste dia'}</span>;
          })()}
          {ehDiaCTO(diaSelecionado) && (
            <span style={{
              marginLeft: 8, padding: '2px 8px', borderRadius: 999, fontSize: 10, letterSpacing: 1,
              background: COR_CTO_BG, color: COR_CTO, border: `1px solid ${COR_CTO}`, verticalAlign: 'middle',
            }}>CTO</span>
          )}
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {/* Aqui, e não na barra de ações do topo: a data do bloqueio é o dia
            ABERTO. Lá em cima o botão sugeriria "bloquear alguma data" e o
            formulário teria de perguntar qual. Esta linha renderiza fora do
            alternador, então o botão existe nas duas visões. */}
        <button className="btn-outline" onClick={() => setBloqueioModalOpen(true)}>
          <i className="ti ti-calendar-off" style={{ fontSize: 15 }} aria-hidden="true"></i> Bloquear
        </button>
        <button className="btn-outline" onClick={() => setLoteAberto(true)}>
          <i className="ti ti-calendar-event" style={{ fontSize: 15 }} aria-hidden="true"></i> Reagendar em lote
        </button>
        <div style={{
          display: 'inline-flex', gap: 2, padding: 2, borderRadius: 8,
          background: 'var(--bg2)',
        }}>
          {VISOES.map(v => (
            <button key={v.id} onClick={() => trocarVisao(v.id)}
              title={v.id === 'regua' ? 'Ver o dia por horário' : 'Ver o dia em lista'}
              style={{
                padding: '5px 10px', fontSize: 12, fontWeight: 500,
                borderRadius: 6, border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
                background: visaoDia === v.id ? 'var(--white)' : 'transparent',
                color: visaoDia === v.id ? 'var(--dark)' : 'var(--text3)',
                boxShadow: visaoDia === v.id ? '0 1px 3px rgba(0,0,0,.08)' : 'none',
                display: 'inline-flex', alignItems: 'center', gap: 5,
                fontFamily: 'var(--font-sans)',
              }}>
              <i className={`ti ${v.icone}`} style={{ fontSize: 13 }} aria-hidden="true" />
              {v.label}
            </button>
          ))}
        </div>
        </div>
      </div>

      {/* Dia recolhido: o "Para resolver" não pode sumir junto. */}
      {!diaAberto && paraResolverEl(false)}
      {diaAberto && diaSelecionado && feriadoDe(isoLocalDeData(diaSelecionado)) && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', marginBottom: 8,
          borderRadius: 10, background: 'var(--red-bg, #fdecea)', color: 'var(--red)', fontSize: 13,
        }}>
          <i className="ti ti-calendar-off" aria-hidden="true" />
          <span><strong>Feriado: {feriadoDe(isoLocalDeData(diaSelecionado))}.</strong> Dia sem atendimento — agendar aqui pede confirmação.</span>
        </div>
      )}
      {diaAberto && (<>
      {visaoDia === 'regua' ? (<>
        {paraResolverEl(false)}
        <ReguaDoDia
          consultas={consultasDoDia}
          tarefas={tarefasDoDia}
          bloqueios={bloqueiosDoDia}
          diaSelecionado={diaSelecionado}
          horariosLivres={horariosLivresDoDia}
          onNovoHorario={abrirNovaNoHorario}
          onAbrirConsulta={abrirEdit}
          onAbrirTarefa={abrirTarefaEdit}
          onAlternarTarefa={alternarTarefa}
        />
      </>) : (
      <>
      {itensDoDia.length === 0 ? (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {paraResolverEl(true)}
          <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text3)', fontSize: 14 }}>
            Nenhuma consulta neste dia.
          </div>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {paraResolverEl(true)}
          {itensDoDia.map((it, i) => {
            // Faixa de período (Manhã / Tarde) antes do primeiro item de cada
            // um; tarefas do dia inteiro têm a própria faixa, neutra. Corte às
            // 12:00, no horário de Belém. As linhas de consulta seguem na cor
            // do tipo; a cor do período fica só na faixa e na borda.
            const diaInteiro = it.k === 't' && it.min < 0;
            const ant = i > 0 ? itensDoDia[i - 1] : null;
            const anteriorDiaInteiro = !!ant && ant.k === 't' && ant.min < 0;
            const periodo = diaInteiro ? PERIODO_TAREFAS : it.periodo;
            const antPeriodo = !ant ? null : (anteriorDiaInteiro ? PERIODO_TAREFAS : ant.periodo);
            const novoPeriodo = periodo.id !== antPeriodo?.id;
            const doPeriodo = novoPeriodo
              ? itensDoDia.filter(x => (x.k === 't' && x.min < 0 ? PERIODO_TAREFAS : x.periodo).id === periodo.id)
              : [];
            const nC = doPeriodo.filter(x => x.k === 'c').length;
            const nT = doPeriodo.filter(x => x.k === 't').length;
            const resumo = [
              nC > 0 ? `${nC} consulta${nC > 1 ? 's' : ''}` : null,
              nT > 0 ? `${nT} tarefa${nT > 1 ? 's' : ''}` : null,
            ].filter(Boolean).join(' · ');
            const chave = it.k === 'c' ? it.c.id : it.k === 'l' ? `l-${it.hora}` : `t-${it.t.id}`;
            return (
              <Fragment key={chave}>
                {novoPeriodo && (
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '7px 16px',
                    background: periodo.fundo, color: periodo.texto,
                    borderTop: i > 0 ? `3px solid ${periodo.borda}` : 'none',
                    borderBottom: `1px solid ${periodo.borda}`,
                    fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: 'uppercase',
                  }}>
                    <i className={`ti ${periodo.icone}`} style={{ fontSize: 14 }} aria-hidden="true" />
                    {periodo.rotulo}
                    <span style={{ fontWeight: 500, opacity: 0.8 }}>· {resumo}</span>
                  </div>
                )}
                {it.k === 'l' ? (
                  <button type="button" onClick={() => abrirNovaNoHorario(it.hora)}
                    title={`Adicionar paciente às ${it.hora}`}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '9px 16px', background: 'var(--white)', border: 'none',
                      borderBottom: i === itensDoDia.length - 1 ? 'none' : '0.5px solid #f5f0e8',
                      cursor: 'pointer', fontFamily: 'var(--font-sans)', textAlign: 'left',
                      color: 'var(--text3)', fontSize: 13,
                    }}>
                    <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 44 }}>{it.hora}</span>
                    <i className="ti ti-plus" style={{ fontSize: 13 }} aria-hidden="true" />
                    Horário livre — adicionar paciente
                  </button>
                ) : it.k === 'c' ? (
                  <ConsultaRow c={it.c} isLast={i === itensDoDia.length - 1} onClick={() => abrirEdit(it.c)}
                    onToggleConfirmada={toggleConfirmada}
                    onToggleNaoConfirmada={toggleNaoConfirmada}
                    onToggleOculta={toggleOculta}
                    onRemarcar={() => abrirRemarcar(it.c)}
                    onResolver={resolverConsulta}
                    notaPendente={notasPendentes.idsPendentes.has(it.c.paciente?.id ?? it.c.paciente_id)}
                    remarcandoAgora={mandandoId === it.c.id}
                    corDoTipo />
                ) : (
                  <div style={{
                    padding: '0 16px', background: 'var(--white)',
                    borderLeft: '3px solid var(--gold-deep)',
                    borderBottom: i === itensDoDia.length - 1 ? 'none' : '0.5px solid #f5f0e8',
                  }}>
                    <LinhaTarefa t={it.t} compacta onAlternar={alternarTarefa} onAbrir={abrirTarefaEdit} />
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}
      </>
      )}
      </>)}

      {/* Tarefas sem prazo: fora da grade de propósito. Sem data elas não têm
          dia, e marcá-las no dia de hoje inventaria um prazo que a nutri não
          deu. Mesmo tratamento do card da Visão: ficam à vista até concluir. */}
      {tarefasSemPrazo.length > 0 && (
        <>
          {/* Fica FORA do alternador: aparece nas duas visões. Uma tarefa sem
              data não pertence ao dia selecionado, então trocar de visão não
              deveria fazê-la sumir. */}
          <div className="section-label" style={{ marginTop: 16 }}>Tarefas sem prazo</div>
          <div className="card" style={{ padding: '4px 14px' }}>
            {tarefasSemPrazo.map(t => (
              <LinhaTarefa key={t.id} t={t} onAlternar={alternarTarefa} onAbrir={abrirTarefaEdit} />
            ))}
          </div>
        </>
      )}

      {erroTarefa && (
        <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{erroTarefa}</div>
      )}

      {/* Bloqueios do dia. FORA do alternador, ao contrário das tarefas do dia:
          enquanto a régua não souber desenhar bloqueio (passo 4), deixá-lo só
          na visão lista esconderia de quem usa a régua a única forma de ver e
          remover um bloqueio. Quando a régua desenhar, isto pode ir para dentro.
          Some quando vazio, pelo mesmo motivo das tarefas — card vazio
          permanente empurraria as listas de baixo para fora da tela. */}
      {bloqueiosDoDia.length > 0 && (
        <>
          <div className="section-label" style={{ marginTop: 16 }}>
            Bloqueios de {diaSelecionado.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}
          </div>
          <div className="card" style={{ padding: 0 }}>
            {bloqueiosDoDia.map((b, i) => (
              <div key={b.id} style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                borderBottom: i === bloqueiosDoDia.length - 1 ? 'none' : '0.5px solid var(--hair)',
              }}>
                <i className="ti ti-calendar-off" style={{ fontSize: 16, color: 'var(--text3)' }} aria-hidden="true" />
                <span style={{ fontSize: 14, color: 'var(--ink)', fontWeight: 500 }}>
                  {b.hora_inicio ? `${hhmm(b.hora_inicio)} às ${hhmm(b.hora_fim)}` : 'Dia inteiro'}
                </span>
                {b.motivo && (
                  <span style={{ fontSize: 13, color: 'var(--text3)' }}>{b.motivo}</span>
                )}
                <button onClick={() => excluirBloqueio(b)} title="Remover bloqueio"
                  style={{
                    marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer',
                    color: 'var(--text3)', padding: 4, fontSize: 15, lineHeight: 1,
                  }}>
                  <i className="ti ti-trash" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {erroBloqueio && (
        <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{erroBloqueio}</div>
      )}

      {/* Listas tradicionais */}
      {consultas !== undefined && (
        <>
          {nParaResolver > 0 && (
            <>
              <TituloRecolhivel aberta={paraResolverAberta} onAlternar={() => setParaResolverAberta(a => !a)}>
                Para resolver ({nParaResolver}) · consultas que já passaram
              </TituloRecolhivel>
              {paraResolverAberta && diasParaResolver.map(g => {
                const n = g.consultas.length;
                return (
                  <div key={g.chave} className="card" style={{ padding: 0, marginBottom: 8, borderLeft: '3px solid #e0b36a' }}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px',
                      background: '#fff8ec', borderBottom: '0.5px solid #f0dcb8',
                    }}>
                      <div style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#7a4b00' }}>
                        {rotuloDoDia(new Date(g.consultas[0].data_hora))}
                        <span style={{ fontWeight: 400, marginLeft: 6 }}>
                          · {n} consulta{n > 1 ? 's' : ''} para resolver
                        </span>
                      </div>
                      {n > 1 && (
                        <button type="button" onClick={() => compareceramTodas(g)}
                          title="Marcar todas as consultas deste dia como realizadas"
                          style={{
                            minHeight: 30, padding: '0 11px', borderRadius: 20, cursor: 'pointer',
                            fontFamily: 'var(--font-sans)', fontSize: 11.5, fontWeight: 600,
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                            background: '#eaf5ec', color: '#2f6b3a', border: '1px solid #2f6b3a',
                          }}>
                          <i className="ti ti-checks" aria-hidden="true" /> Todas compareceram
                        </button>
                      )}
                    </div>
                    {g.consultas.map((c, i) => (
                      <ConsultaRow key={c.id} c={c} isLast={i === n - 1}
                        onClick={() => abrirEdit(c)}
                        onToggleConfirmada={toggleConfirmada}
                        onToggleNaoConfirmada={toggleNaoConfirmada}
                        onToggleOculta={toggleOculta}
                        onRemarcar={() => abrirRemarcar(c)}
                        onResolver={resolverConsulta}
                        remarcandoAgora={mandandoId === c.id}
                        corDoTipo />
                    ))}
                  </div>
                );
              })}
            </>
          )}

          {renovacoesPendentes.length > 0 && (
            <>
              <TituloRecolhivel aberta={renovacoesAberta} onAlternar={() => setRenovacoesAberta(a => !a)}>
                Renovação a oferecer ({renovacoesPendentes.length})
              </TituloRecolhivel>
              {renovacoesAberta && (
                <div className="card" style={{ padding: 0 }}>
                  {renovacoesPendentes.map((r, i) => (
                    <button key={r.pacienteId} type="button"
                      onClick={() => navigate(`/nutri/pacientes/${r.pacienteId}`, { state: { from: '/nutri/agenda', label: 'Agenda' } })}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
                        padding: '11px 16px', background: 'none', border: 'none', cursor: 'pointer',
                        borderBottom: i === renovacoesPendentes.length - 1 ? 'none' : '0.5px solid #f5f0e8',
                        fontFamily: 'inherit', color: 'inherit',
                      }}>
                      <i className="ti ti-refresh" aria-hidden="true" style={{ fontSize: 16, color: 'var(--gold-deep, #a08456)' }} />
                      <span style={{ flex: 1, fontSize: 14, fontWeight: 500 }}>{r.nome}</span>
                      <span style={{ fontSize: 12, color: 'var(--text3)' }}>
                        {r.rotulo} {r.jaPassou ? 'foi' : 'é'} em {dataConsultaBR(r.quando).split(' às ')[0]}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {aDefinir.length > 0 && (
            <>
              {/* Com filtro ativo o contador vira "3 de 42": sem isso ele diria
                  42 com três linhas na tela. Sem busca, é o mesmo de antes.
                  Fechada, a busca não aparece, então o contador é o total. */}
              <TituloRecolhivel aberta={aDefinirAberta} onAlternar={() => setADefinirAberta(a => !a)}>
                A definir ({aDefinirAberta && qADefinir ? `${aDefinirFiltradas.length} de ${aDefinir.length}` : aDefinir.length})
              </TituloRecolhivel>

              {aDefinirAberta && (<>
              {aDefinir.length > LIMIAR_BUSCA_A_DEFINIR && (
                <input
                  value={buscaADefinir}
                  onChange={e => setBuscaADefinir(e.target.value)}
                  placeholder="Buscar paciente…"
                  style={{ marginBottom: 8 }}
                />
              )}

              <div className="card" style={{ padding: 0 }}>
                {/* A seção só existe com aDefinir.length > 0, mas o filtro pode
                    zerar a lista mesmo assim — sem este ramo o cartão viraria
                    uma caixa de altura zero e pareceria defeito. */}
                {aDefinirFiltradas.length === 0 ? (
                  <div style={{ padding: 16, textAlign: 'center', color: 'var(--text3)', fontSize: 14 }}>
                    Nenhuma paciente encontrada.
                  </div>
                ) : aDefinirFiltradas.map((c, i) => (
                  // isLast conta a lista FILTRADA: com o original, a última
                  // linha visível ficaria com borda e o cartão terminaria num
                  // risco solto.
                  <ConsultaRow key={c.id} c={c} isLast={i === aDefinirFiltradas.length - 1} onClick={() => abrirEdit(c)} corDoTipo />
                ))}
              </div>
              </>)}
            </>
          )}

          {/* Um cartão por dia: o cabeçalho de cada um é a separação visual
              entre os dias, e o chevron recolhe o dia inteiro. Mesmo idioma do
              painel de lembretes — seta para cima quando aberto, borda de baixo
              some quando fechado. */}
          {diasVisiveis.length > 0 && (
            <>
              {/* N = consultas dos dias listados (diasVisiveis), o mesmo
                  conjunto que a lista mostra ao abrir — não `futuras`. */}
              <TituloRecolhivel aberta={proximasAberta} onAlternar={alternarProximas}>
                Próximos 7 dias ({diasVisiveis.reduce((s, g) => s + g.consultas.length, 0)})
              </TituloRecolhivel>
              {proximasAberta && diasVisiveis.map(g => {
                const recolhido = diasRecolhidos.has(g.chave);
                const rotulo = rotuloDoDia(new Date(g.consultas[0].data_hora));
                const n = g.consultas.length;
                return (
                  <div key={g.chave} className="card" style={{ padding: 0, marginBottom: 8 }}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      padding: '10px 16px',
                      borderBottom: recolhido ? 'none' : '0.5px solid #f5f0e8',
                    }}>
                      {/* O contador é o que sobra quando o dia está recolhido. */}
                      <div style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>
                        {rotulo}
                        <span style={{ fontWeight: 400, color: 'var(--text3)', marginLeft: 6 }}>
                          · {n} consulta{n > 1 ? 's' : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => alternarDia(g.chave)}
                        aria-expanded={!recolhido}
                        title={recolhido ? `Expandir ${rotulo}` : `Recolher ${rotulo}`}
                        style={{
                          background: 'none', border: 'none', cursor: 'pointer',
                          color: 'var(--text3)', padding: 4, lineHeight: 1, flexShrink: 0,
                        }}>
                        <i className={`ti ti-chevron-${recolhido ? 'down' : 'up'}`}
                           style={{ fontSize: 16 }} aria-hidden="true" />
                      </button>
                    </div>
                    {!recolhido && g.consultas.map((c, i) => (
                      <ConsultaRow key={c.id} c={c} isLast={i === n - 1}
                        onClick={() => abrirEdit(c)}
                        onToggleConfirmada={toggleConfirmada}
                        onToggleNaoConfirmada={toggleNaoConfirmada}
              onToggleOculta={toggleOculta}
                        onRemarcar={() => abrirRemarcar(c)}
                        onResolver={resolverConsulta}
                        remarcandoAgora={mandandoId === c.id}
                        corDoTipo />
                    ))}
                  </div>
                );
              })}
            </>
          )}

          {/* Uma linha por PACIENTE, não por consulta (pedido 8): só quem tem
              cancelada e nada agendado à frente. Clicar abre o perfil. */}
          {pacientesCanceladas.length > 0 && (
            <details style={{ marginTop: 16 }}>
              <summary style={{
                fontSize: 13, color: 'var(--text3)', cursor: 'pointer',
                listStyle: 'none', userSelect: 'none', padding: '4px 0',
              }}>
                Mostrar canceladas ({pacientesCanceladas.length} paciente{pacientesCanceladas.length === 1 ? '' : 's'})
              </summary>
              <div className="card" style={{ padding: 0, opacity: .55, marginTop: 8 }}>
                {pacientesCanceladas.map((p, i) => (
                  <LinhaPacienteCancelada key={p.paciente_id} p={p} isLast={i === pacientesCanceladas.length - 1} />
                ))}
              </div>
            </details>
          )}
        </>
      )}

      {loteAberto && (
        <ReagendarLote
          consultas={consultas ?? []}
          locais={locais}
          nutriId={user.id}
          onClose={() => setLoteAberto(false)}
          onSaved={carregar}
        />
      )}

      {modalState.open && (
        <ConsultaModal
          consulta={modalState.consulta}
          pacientes={pacientes}
          locais={locais}
          nutriId={user.id}
          pacienteInicialId={modalState.pacienteInicialId}
          remarcarAoAbrir={modalState.remarcando}
          dataInicial={modalState.dataInicial}
          horaInicial={modalState.horaInicial}
          pacienteNovaId={pacienteNova}
          onCadastrarNova={() => setNovaPacienteOpen(true)}
          onClose={fechar}
          onSaved={() => consultaSalva(modalState.consulta?.id ?? null)}
          onToggleConfirmada={toggleConfirmada}
          onADefinir={async (c) => { if (await mandarParaADefinir(c)) fechar(); }}
        />
      )}

      {tarefaModal.open && (
        <TarefaModal
          tarefa={tarefaModal.tarefa}
          nutriId={user.id}
          // Só na criação: a tarefa nova nasce no dia que ela está olhando.
          // Ao editar, quem manda é a data já gravada.
          dataInicial={isoLocalDeData(diaSelecionado)}
          onClose={fecharTarefa}
          onSaved={() => { fecharTarefa(); carregarTarefas(); }}
        />
      )}

      {bloqueioModalOpen && (
        <BloqueioModal
          nutriId={user.id}
          dataInicial={isoLocalDeData(diaSelecionado)}
          onClose={() => setBloqueioModalOpen(false)}
          onSaved={() => { setBloqueioModalOpen(false); carregarBloqueios(); }}
        />
      )}

      {novaPacienteOpen && (
        <NovaPacienteRapida
          nutriId={user.id}
          onClose={() => setNovaPacienteOpen(false)}
          onCriada={pacienteCriada}
        />
      )}
    </>
  );
}

/* ============================================================
   FAIXA DE CONVITE (paciente recém-criada pelo cadastro rápido)
   ============================================================ */
function FaixaConvite({ convite, nutriId, onDispensar }) {
  const [copiado, setCopiado] = useState(false);
  const { paciente, pendente, avisoPendente } = convite;
  const primeiroNome = paciente?.nome?.split(' ')[0] ?? '';
  const link = pendente ? linkConvite(nutriId, pendente) : null;
  const msg  = pendente ? mensagemConviteEncoded(nutriId, pendente) : null;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      prompt('Copie o link abaixo:', link);   // fallback sem permissão (mobile)
    }
    // Mesmo update dos outros "Copiar link" (Pacientes, Cadastrar): marcar
    // 'enviado' renova a validade de 7 dias no banco. Depois de copiar, para a
    // falha não impedir.
    const r = await gravar(supabase.from('pacientes_pendentes')
      .update({ status: 'enviado' }).eq('id', pendente.id),
      { rotulo: 'marcar o convite como enviado' });
    if (!r.ok) avisarJanela(r.msg);
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
      padding: '10px 14px', marginBottom: 12, borderRadius: 10,
      background: 'var(--green-bg, #ecfdf5)',
      border: '0.5px solid var(--green, #10b981)',
      borderLeft: '3px solid var(--green, #10b981)',
    }}>
      <i className="ti ti-check" style={{ fontSize: 16, color: 'var(--green)' }} aria-hidden="true"></i>
      <div style={{ flex: 1, minWidth: 160 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--green)' }}>
          {primeiroNome} cadastrada
        </div>
        <div style={{ fontSize: 11, color: 'var(--text2)' }}>
          {pendente
            ? 'Envie o link de primeiro acesso — ela só precisa criar a senha.'
            : 'Cadastro criado.'}
        </div>
        {avisoPendente && (
          <div style={{ fontSize: 11, color: 'var(--orange)', marginTop: 3, lineHeight: 1.45 }}>
            <i className="ti ti-alert-triangle" style={{ fontSize: 12 }} aria-hidden="true"></i>{' '}
            {avisoPendente}
          </div>
        )}
      </div>

      {pendente && (
        <>
          <button className="btn-outline" onClick={copiar}
            style={{ fontSize: 11, padding: '4px 10px' }}>
            <i className={`ti ti-${copiado ? 'check' : 'copy'}`} aria-hidden="true"></i>
            {copiado ? 'Copiado' : 'Copiar link'}
          </button>
          <a className="btn-outline"
            href={telefoneValido(pendente.telefone)
              ? `https://wa.me/${normalizarTelefone(pendente.telefone)}?text=${msg}`
              : `https://wa.me/?text=${msg}`}
            target="_blank" rel="noreferrer"
            style={{ fontSize: 11, padding: '4px 10px', textDecoration: 'none' }}>
            <i className="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp
            {!telefoneValido(pendente.telefone) && (
              <span style={{ marginLeft: 4, fontSize: 10, opacity: 0.7 }}>sem número</span>
            )}
          </a>
        </>
      )}

      <button onClick={onDispensar} title="Dispensar"
        style={{
          background: 'none', border: 'none', cursor: 'pointer',
          fontSize: 14, color: 'var(--text3)', padding: 0,
        }}>
        <i className="ti ti-x" aria-hidden="true"></i>
      </button>
    </div>
  );
}

/* ============================================================
   PAINEL DE LEMBRETES DA SEMANA
   ============================================================ */
function PainelLembretes({ lembretes, confirmadas = 0, semConfirmacao = 0, locais, enviadosLocais, onEnviar, onDesfazer, onCorrigirLocal }) {
  const { profile: perfilMensagens } = useSession();
  const [copiadoId, setCopiadoId] = useState(null);

  async function copiarMensagem(id, texto) {
    try { await navigator.clipboard.writeText(texto); }
    catch { avisarJanela(texto); } // fallback caso sem permissão (mobile)
    setCopiadoId(id);
    setTimeout(() => setCopiadoId(null), 2000);
  }

  const [verEnviados, setVerEnviados] = useState(false);
  const [verTodos, setVerTodos] = useState(false);
  // A função por referência, não chamada: o localStorage é lido uma vez na
  // montagem, e não a cada render.
  const [recolhido, setRecolhido] = useState(lerRecolhido);

  function alternarRecolhido() {
    const proximo = !recolhido;
    try { localStorage.setItem(CHAVE_RECOLHIDO, proximo ? '1' : '0'); } catch { /* modo privado */ }
    setRecolhido(proximo);
  }

  const foiEnviado = l =>
    !!enviadosLocais.get(l.id) || !!l.lembrete_enviado_em || !!l.lembrete_enviado;

  // Confirmada fica SEMPRE na lista principal, mesmo com o lembrete já enviado:
  // a paciente costuma confirmar justamente em resposta a ele, e escondê-la em
  // "já enviados" fazia a confirmação sumir do painel. O cartão mostra os dois
  // rótulos (Enviado e Confirmada).
  const pendentesList = lembretes.filter(l => !foiEnviado(l) || !!l.confirmada_em);
  const enviadosList  = lembretes.filter(l => foiEnviado(l) && !l.confirmada_em);
  const pendentes = pendentesList.filter(l => !l.confirmada_em).length;

  const visiveis = verTodos ? pendentesList : pendentesList.slice(0, LIMITE_PENDENTES);
  const ocultos = pendentesList.length - visiveis.length;

  // chaveDia e rotuloDoDia vivem no escopo do módulo — a lista de consultas
  // agrupada por dia usa as mesmas.

  // Uma lista só, com marcadores, para o cartão do lembrete não precisar ser
  // duplicado entre a seção de pendentes e a de enviados.
  const itens = [];
  let ultimoRotulo = null;
  for (const l of visiveis) {
    const r = rotuloDoDia(new Date(l.data_hora));
    if (r !== ultimoRotulo) { itens.push({ tipo: 'sep', chave: 'sep-' + r, label: r }); ultimoRotulo = r; }
    itens.push({ tipo: 'card', chave: l.id, l });
  }
  if (ocultos > 0) itens.push({ tipo: 'mais', chave: 'mais' });
  if (enviadosList.length > 0) {
    itens.push({ tipo: 'toggle', chave: 'toggle' });
    if (verEnviados) for (const l of enviadosList) itens.push({ tipo: 'card', chave: l.id, l });
  }

  return (
    <div style={{
      marginBottom: 16, borderRadius: 12,
      border: '1px solid var(--orange)',
      background: 'var(--orange-bg)',
      overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '12px 16px',
        // Recolhido não há corpo embaixo, e a borda viraria um risco solto
        // atravessando o fim do cartão.
        borderBottom: recolhido ? 'none' : '0.5px solid var(--orange)',
      }}>
        <i className="ti ti-bell" style={{ fontSize: 16, color: 'var(--orange)' }} aria-hidden="true" />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--orange)' }}>
            Lembretes da semana
          </div>
          {/* Esta linha é o que sobra quando o painel está fechado — por isso
              ela não muda com o recolher: é justamente o resumo que justifica
              poder fechar o resto. */}
          <div style={{ fontSize: 11, color: 'var(--orange)', opacity: 0.85 }}>
            {pendentes === 0 ? 'Nada pendente ✓' : `${pendentes} pendente${pendentes > 1 ? 's' : ''} · próximos 7 dias`}
            {confirmadas > 0 && ` · ${confirmadas} confirmada${confirmadas > 1 ? 's' : ''}`}
            {semConfirmacao > 0 && ` · ${semConfirmacao} sem confirmação`}
          </div>
        </div>

        {/* Mesmo idioma dos dois toggles de dentro do painel — chevron apontando
            para cima quando aberto —, mas compacto: aqui é cabeçalho, não linha
            de lista, então sem o btn-outline de largura inteira.

            O cabeçalho inteiro não vira botão porque ele tem <div> dentro, e
            <button> só aceita conteúdo de frase. */}
        <button
          type="button"
          onClick={alternarRecolhido}
          aria-expanded={!recolhido}
          aria-controls="painel-lembretes-corpo"
          title={recolhido ? 'Expandir lembretes' : 'Recolher lembretes'}
          style={{
            background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--orange)', padding: 4, lineHeight: 1, flexShrink: 0,
          }}
        >
          <i className={`ti ti-chevron-${recolhido ? 'down' : 'up'}`}
             style={{ fontSize: 16 }} aria-hidden="true" />
        </button>
      </div>

      {/* Rows */}
      {/* Não renderiza, em vez de esconder com display:none: cada cartão monta
          um templateLembrete() e um encodeURIComponent da mensagem inteira, e
          com 28 pendentes esse trabalho todo deixa de acontecer quando está
          fechado. O conteúdo abaixo NÃO foi reindentado ao ganhar este wrapper
          — reindentar ~190 linhas esconderia a mudança real no diff.

          `verTodos` e `verEnviados` vivem neste componente, então sobrevivem a
          recolher e expandir: o "Mostrar mais" já clicado continua valendo. */}
      {!recolhido && (
      <div id="painel-lembretes-corpo" style={{ padding: '8px 12px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {itens.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--orange)', opacity: 0.85, padding: '4px 2px' }}>
            Nenhum lembrete pendente nos próximos 7 dias.
          </div>
        )}
        {itens.map(it => {
          if (it.tipo === 'sep') return (
            <div key={it.chave} style={{
              fontSize: 11, fontWeight: 600, color: 'var(--orange)',
              opacity: 0.75, textTransform: 'uppercase', letterSpacing: 0.4,
              padding: '4px 2px 0',
            }}>{it.label}</div>
          );
          if (it.tipo === 'mais') return (
            <button key={it.chave} className="btn-outline" onClick={() => setVerTodos(true)}
              style={{ fontSize: 12, minHeight: 38, justifyContent: 'center' }}>
              Mostrar mais {ocultos}
            </button>
          );
          if (it.tipo === 'toggle') return (
            <button key={it.chave} className="btn-outline" onClick={() => setVerEnviados(v => !v)}
              style={{ fontSize: 12, minHeight: 38, justifyContent: 'center', color: 'var(--text3)' }}>
              <i className={`ti ti-chevron-${verEnviados ? 'up' : 'down'}`} aria-hidden="true" />
              {verEnviados ? 'Ocultar enviados' : `Ver ${enviadosList.length} já enviado${enviadosList.length > 1 ? 's' : ''}`}
            </button>
          );
          const l = it.l;
          const dt = new Date(l.data_hora);
          const horaConsulta = horaConsultaBR(l.data_hora);
          const dataFormatada = dt.toLocaleDateString('pt-BR', { timeZone: TZ_CLINICA, day: '2-digit', month: '2-digit' });
          const diaSemana = dt.toLocaleDateString('pt-BR', { timeZone: TZ_CLINICA, weekday: 'long' });
          const pacNome = l.paciente?.nome ?? '';
          const temTelefone = !!(l.paciente?.telefone?.trim());
          const telFormatado = temTelefone ? normalizarTelefone(l.paciente.telefone) : '';

          // Os quatro buracos possíveis colapsam num só teste: local_id nulo,
          // local apagado, endereço vazio e `locais` ainda não carregada dão
          // todos endereco = ''. O nome do local serve de endereço quando o
          // cadastro dele está incompleto.
          //
          // O nome vem JUNTO do endereço na mensagem, porque "R. dos
          // Mundurucus, 4402" sozinho não diz à paciente que é o CTO. A junção
          // é por partes, e não `${nome} — ${endereco}`: quando só o nome
          // existe, a concatenação ingênua escreveria "CTO — CTO".
          const local = l.local_id ? (locais ?? []).find(x => x.id === l.local_id) : null;
          const nomeLocal = local?.nome?.trim() || '';
          const enderecoLocal = local?.endereco?.trim() || '';
          const endereco = [nomeLocal, enderecoLocal].filter(Boolean).join(' — ');
          const enderecoOk = l.modalidade !== 'presencial' || !!endereco;
          // Local gravado que não atende no dia da consulta (ex.: CTO numa terça).
          const previsto = localDivergente({
            modalidade: l.modalidade, localId: l.local_id, locais, dataISO: partesLocaisISO(l.data_hora).data,
          });

          const msgTexto = templateLembrete({
            modalidade: l.modalidade,
            nome: pacNome.split(' ')[0],
            data: dataFormatada,
            diaSemana,
            confirmada: !!l.confirmada_em,
            hoje: dt.toLocaleDateString('en-CA', { timeZone: TZ_CLINICA })
                  === new Date().toLocaleDateString('en-CA', { timeZone: TZ_CLINICA }),
            hora: horaConsulta,
            endereco,
            aviso: avisoDoLocal(nomeLocal),
          });
          const msgEncoded = encodeURIComponent(msgTexto);
          // Aviso de remarcação (outra mensagem, outro botão): não conta como
          // lembrete enviado.
          const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ_CLINICA });
          const amanhaYmd = ymd(new Date(Date.now() + 24 * 3600 * 1000));
          const quandoRemarcar = ymd(dt) === ymd(new Date()) ? 'hoje'
            : ymd(dt) === amanhaYmd ? `amanhã, ${dataFormatada}`
            : `${diaSemana}, ${dataFormatada}`;
          const msgRemarcarEncoded = encodeURIComponent(mensagemRemarcacao({
            nome: pacNome.split(' ')[0], quando: quandoRemarcar, hora: horaConsulta,
            modelo: modeloSalvo(perfilMensagens?.mensagens_modelos, 'remarcacao'),
          }));

          const msgCancelarEncoded = encodeURIComponent(mensagemCancelamento({
            nome: pacNome.split(' ')[0], quando: quandoRemarcar, hora: horaConsulta,
            modelo: modeloSalvo(perfilMensagens?.mensagens_modelos, 'cancelamento'),
          }));

          // Cache local tem prioridade para exibição imediata; fonte da verdade é o Supabase
          const localTs = enviadosLocais.get(l.id);
          const dbTs = l.lembrete_enviado_em;
          const enviado = !!localTs || !!dbTs || l.lembrete_enviado;
          const enviadoTs = localTs ?? dbTs; // ISO string ou null
          const enviadoLabel = enviadoTs
            ? `Enviado em ${new Date(enviadoTs).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${new Date(enviadoTs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
            : 'Enviado';

          const copiado = copiadoId === l.id;

          return (
            <div key={l.id} style={{
              background: enviado ? '#f0fdf4' : 'var(--white)',
              borderRadius: 10,
              border: `1px solid ${enviado ? '#bbf7d0' : 'var(--border)'}`,
              padding: '12px 14px',
            }}>
              {/* Info */}
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--dark)' }}>{pacNome}</div>
                  <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                    {dataFormatada} ({diaSemana}) às {horaConsulta}
                  </div>
                  {l.oculta_paciente && (
                    <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2 }}
                      title="A paciente não vê esta data no app. Confira se ela já está definitiva antes de enviar.">
                      <i className="ti ti-eye-off" style={{ fontSize: 11 }} aria-hidden="true" /> Data oculta da paciente no app
                    </div>
                  )}
                  {l.paciente?.telefone && (
                    <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 1 }}>
                      <i className="ti ti-phone" style={{ fontSize: 11 }} aria-hidden="true" /> {l.paciente.telefone}
                    </div>
                  )}
                </div>
                {enviado ? (
                  <span style={{
                    fontSize: 11, padding: '3px 9px', borderRadius: 20, fontWeight: 500,
                    background: '#dcfce7', color: '#15803d', flexShrink: 0,
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                  }}>
                    <i className="ti ti-check" aria-hidden="true" /> {enviadoLabel}
                  </span>
                ) : (
                  <span style={{
                    fontSize: 11, padding: '3px 9px', borderRadius: 20, fontWeight: 500,
                    background: l.confirmada_em ? '#e0f2fe' : 'var(--orange-bg)',
                    color: l.confirmada_em ? '#0369a1' : 'var(--orange)', flexShrink: 0,
                  }}>
                    {l.confirmada_em ? 'Confirmada' : 'Lembrete pendente'}
                  </span>
                )}
              </div>

              {previsto && (
                <div role="alert" style={{
                  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8,
                  padding: '8px 10px', borderRadius: 8, fontSize: 12,
                  background: 'var(--orange-bg)', color: 'var(--orange)', border: '1px solid var(--orange)',
                }}>
                  <i className="ti ti-alert-triangle" aria-hidden="true" />
                  <span style={{ flex: 1, minWidth: 180 }}>
                    O endereço desta consulta ({nomeLocal || 'local gravado'}) não atende em {diaSemana}. O previsto para este dia é {previsto.nome}.
                  </span>
                  <button type="button" className="btn-outline"
                    onClick={() => onCorrigirLocal(l.id, previsto.id)}
                    style={{ fontSize: 12, padding: '4px 10px' }}>
                    Corrigir para {previsto.nome}
                  </button>
                </div>
              )}

              {/* Ações */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!enderecoOk ? (
                  // Sem endereço o texto do presencial sai incompleto, então
                  // não se oferece nem enviar nem copiar — só o aviso.
                  <div style={{
                    flex: 1, display: 'flex', alignItems: 'center', gap: 6,
                    fontSize: 12, color: 'var(--orange)', fontStyle: 'italic',
                  }}>
                    <i className="ti ti-alert-triangle" aria-hidden="true" /> Sem endereço — escolha o local na consulta
                  </div>
                ) : !enviado ? (
                  temTelefone ? (
                    <a
                      href={`https://wa.me/${telFormatado}?text=${msgEncoded}`}
                      target="_blank" rel="noreferrer"
                      className="btn"
                      onClick={() => onEnviar(l.id)}
                      style={{
                        flex: 1, minWidth: 160, justifyContent: 'center',
                        textDecoration: 'none', fontSize: 13,
                        minHeight: 44, display: 'inline-flex', alignItems: 'center', gap: 6,
                      }}
                    >
                      <i className="ti ti-brand-whatsapp" aria-hidden="true" /> Enviar pelo WhatsApp
                    </a>
                  ) : (
                    <div style={{
                      flex: 1, display: 'flex', alignItems: 'center', gap: 6,
                      fontSize: 12, color: 'var(--orange)', fontStyle: 'italic',
                    }}>
                      <i className="ti ti-alert-triangle" aria-hidden="true" /> Sem telefone cadastrado
                    </div>
                  )
                ) : (
                  temTelefone && (
                    <a
                      href={`https://wa.me/${telFormatado}?text=${msgEncoded}`}
                      target="_blank" rel="noreferrer"
                      className="btn-outline"
                      onClick={() => onEnviar(l.id)}
                      style={{
                        fontSize: 12, minHeight: 40, padding: '0 14px',
                        textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6,
                      }}
                    >
                      <i className="ti ti-refresh" aria-hidden="true" /> Reenviar
                    </a>
                  )
                )}

                {enderecoOk && (
                  <button
                    className="btn-outline"
                    onClick={() => copiarMensagem(l.id, msgTexto)}
                    style={{
                      fontSize: 12, minHeight: enviado ? 40 : 44, padding: '0 14px',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      color: copiado ? 'var(--green)' : undefined,
                      borderColor: copiado ? 'var(--green)' : undefined,
                    }}
                  >
                    <i className={`ti ti-${copiado ? 'check' : 'copy'}`} aria-hidden="true" />
                    {copiado ? 'Copiado!' : 'Copiar mensagem'}
                  </button>
                )}

                {temTelefone && (
                  <a
                    href={`https://wa.me/${telFormatado}?text=${msgRemarcarEncoded}`}
                    target="_blank" rel="noreferrer"
                    className="btn-outline"
                    title="Abre o WhatsApp avisando que a consulta será remarcada e que a equipe entra em contato com a nova data"
                    style={{
                      fontSize: 12, minHeight: enviado ? 40 : 44, padding: '0 14px',
                      textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6,
                    }}
                  >
                    <i className="ti ti-calendar-event" aria-hidden="true" /> Avisar remarcação
                  </a>
                )}

                {temTelefone && (
                  <a
                    href={`https://wa.me/${telFormatado}?text=${msgCancelarEncoded}`}
                    target="_blank" rel="noreferrer"
                    className="btn-outline"
                    title="Abre o WhatsApp avisando que a consulta foi cancelada. Só abre a mensagem: o cancelamento no app é feito à parte"
                    style={{
                      fontSize: 12, minHeight: enviado ? 40 : 44, padding: '0 14px',
                      textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6,
                    }}
                  >
                    <i className="ti ti-calendar-off" aria-hidden="true" /> Avisar cancelamento
                  </a>
                )}

                {enviado && (
                  <button
                    className="btn-outline"
                    onClick={() => onDesfazer(l.id)}
                    style={{
                      fontSize: 12, minHeight: 40, padding: '0 14px',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      color: 'var(--text3)',
                    }}
                  >
                    <i className="ti ti-arrow-back-up" aria-hidden="true" /> Desfazer
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}

/* ============================================================
   CALENDÁRIO MENSAL
   ============================================================ */
function CalendarioMensal({ mesVisivel, diaSelecionado, consultas, tarefas, bloqueios, onMudarMes, onSelecionarDia }) {
  const dias = useMemo(() => gerarDiasCalendario(mesVisivel), [mesVisivel]);
  const hoje = new Date();

  // Mapa data → consultas (ativas, ignorando canceladas)
  const consultasPorDia = useMemo(() => {
    const m = new Map();
    for (const c of consultas) {
      if (c.status === 'cancelada') continue;
      const d = new Date(c.data_hora);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(c);
    }
    return m;
  }, [consultas]);

  // Mapa data → tarefas da nutri (lembretes_nutri). A chave sai do TEXTO
  // 'YYYY-MM-DD', sem construir Date nenhuma: é o único caminho que não tem
  // como errar fuso. Formato igual ao de consultasPorDia.
  // Tarefa sem data não entra: ela não tem dia, e vive no bloco fixo lá embaixo.
  const tarefasPorDia = useMemo(() => {
    const m = new Map();
    for (const t of tarefas ?? []) {
      if (!t.data) continue;
      const [y, mes, dia] = t.data.split('-').map(Number);
      const key = `${y}-${mes - 1}-${dia}`;
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(t);
    }
    return m;
  }, [tarefas]);

  // Chave pelo TEXTO 'YYYY-MM-DD', como tarefasPorDia e ao contrário de
  // consultasPorDia — que monta Date e lê no fuso do NAVEGADOR. Aquele é um
  // bug conhecido, tratado em separado, e não vai ser replicado aqui.
  const bloqueiosPorDia = useMemo(() => {
    const m = new Map();
    for (const b of bloqueios ?? []) {
      if (!b.data) continue;
      const [y, mes, dia] = b.data.split('-').map(Number);
      const key = `${y}-${mes - 1}-${dia}`;
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(b);
    }
    return m;
  }, [bloqueios]);

  const mudarMes = (delta) => {
    const novo = new Date(mesVisivel);
    novo.setMonth(novo.getMonth() + delta);
    onMudarMes(novo);
  };

  return (
    <div className="card" style={{ padding: '16px 16px 12px', marginBottom: 14 }}>
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        marginBottom: 12,
      }}>
        <button onClick={() => mudarMes(-1)}
          style={{
            background: 'none', border: '0.5px solid var(--border)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            color: 'var(--text2)', fontSize: 14,
          }}>
          <i className="ti ti-chevron-left" aria-hidden="true"></i>
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: 18, color: 'var(--dark)' }}>
            {mesAnoExtenso(mesVisivel)}
          </span>
          <button onClick={() => { onMudarMes(new Date(hoje.getFullYear(), hoje.getMonth(), 1)); onSelecionarDia(hoje); }}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              fontSize: 12, color: 'var(--gold-deep, #a08456)', fontWeight: 500,
            }}>
            Hoje
          </button>
        </div>
        <button onClick={() => mudarMes(1)}
          style={{
            background: 'none', border: '0.5px solid var(--border)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            color: 'var(--text2)', fontSize: 14,
          }}>
          <i className="ti ti-chevron-right" aria-hidden="true"></i>
        </button>
      </div>

      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)',
        gap: 2, marginBottom: 4,
      }}>
        {DIAS_SEMANA_CURTOS.map((d, di) => {
          const cto = di === 1 || di === 5;
          return (
            <div key={d} title={cto ? 'Dia de atendimento no CTO' : undefined} style={{
              fontSize: 11, letterSpacing: 1, textTransform: 'uppercase',
              color: cto ? COR_CTO : 'var(--text3)', textAlign: 'center', padding: '6px 0', fontWeight: cto ? 700 : 500,
              background: cto ? COR_CTO_BG : 'transparent', borderRadius: 6,
            }}>
              {d}{cto && <div style={{ fontSize: 9, letterSpacing: 1.2 }}>CTO</div>}
            </div>
          );
        })}
      </div>

      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2,
      }}>
        {dias.map((d, i) => {
          const key = `${d.data.getFullYear()}-${d.data.getMonth()}-${d.data.getDate()}`;
          const cs = consultasPorDia.get(key) ?? [];
          const ts = tarefasPorDia.get(key) ?? [];
          const bs = bloqueiosPorDia.get(key) ?? [];
          const temDiaInteiro = bs.some(b => !b.hora_inicio);
          const feriado = feriadoDe(isoLocalDeData(d.data));
          // Um quadradinho por DIA, não por tarefa: a célula responde "tem
          // tarefa?", a lista abaixo responde "quais". Um por tarefa também
          // estouraria a linha, que já pode ter 4 bolinhas e o "+N".
          const tarefasFeitas = ts.length > 0 && ts.every(t => t.concluido_em);
          const isToday = ehMesmoDia(d.data, hoje);
          const isSelected = ehMesmoDia(d.data, diaSelecionado);
          return (
            <button key={i}
              onClick={() => onSelecionarDia(new Date(d.data))}
              title={feriado ? `Feriado: ${feriado}`
                : bs.length === 0 ? undefined
                : temDiaInteiro ? 'Dia bloqueado'
                : bs.length === 1 ? '1 horário bloqueado'
                : `${bs.length} horários bloqueados`}
              style={{
                position: 'relative',
                background: isSelected ? 'var(--dark)' : isToday ? 'var(--orange-bg)' : ehDiaCTO(d.data) ? COR_CTO_BG : 'var(--white)',
                border: '0.5px solid ' + (isSelected ? 'var(--dark)' : 'var(--border)'),
                borderRadius: 6,
                padding: '6px 4px',
                minHeight: 60,
                cursor: 'pointer',
                display: 'flex', flexDirection: 'column', alignItems: 'flex-start',
                opacity: d.foraDoMes ? .35 : 1,
                fontFamily: 'var(--font-sans)',
                transition: 'background .15s',
              }}>
              {/* Bloqueio é ESTADO DO DIA, não coisa agendada — por isso fundo
                  hachurado, e não mais uma bolinha na fileira. Bolinha e
                  quadrado contam itens, e a linha já vai até "4 + N + quadrado".
                  Overlay em vez de trocar o background: assim funciona sobre os
                  três estados da célula (normal, hoje, selecionado).
                  currentColor herda a cor do texto — clara no dia selecionado,
                  escura nos demais —, então a hachura acompanha sozinha.
                  Dia inteiro e faixa parcial usam a MESMA marca; quem distingue
                  é o title. A célula responde "tem bloqueio?", o painel do dia
                  responde "qual". */}
              {(bs.length > 0 || feriado) && (
                <span aria-hidden="true" style={{
                  position: 'absolute', inset: 0, borderRadius: 6,
                  pointerEvents: 'none',
                  background: 'repeating-linear-gradient(45deg, currentColor 0 4px, transparent 4px 8px)',
                  opacity: .14,
                }} />
              )}
              <span style={{
                fontSize: 14,
                fontWeight: isToday || isSelected ? 600 : 400,
                color: isSelected ? 'var(--white)' : isToday ? 'var(--orange)' : 'var(--dark)',
                marginBottom: 4,
              }}>
                {d.data.getDate()}
              </span>
              {feriado && (
                <span style={{ fontSize: 9, letterSpacing: .4, textTransform: 'uppercase', fontWeight: 700,
                  color: isSelected ? 'var(--white)' : 'var(--red)', marginBottom: 2 }}>Feriado</span>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center' }}>
                {cs.slice(0, 4).map((c, ci) => (
                  <span key={ci} style={{
                    width: 6, height: 6, borderRadius: '50%',
                    background: tipoColor(c.tipo),
                    boxShadow: isSelected ? '0 0 0 0.5px var(--white)' : 'none',
                  }} title={`${horaConsultaBR(c.data_hora)} · ${c.paciente?.nome}`} />
                ))}
                {cs.length > 4 && (
                  <span style={{
                    fontSize: 10,
                    color: isSelected ? 'var(--white)' : 'var(--text3)',
                    marginLeft: 2,
                  }}>+{cs.length - 4}</span>
                )}
                {/* Tarefa da nutri: QUADRADO e cor --gold-deep, de propósito.
                    A forma distingue mesmo em 6px, no fundo escuro do dia
                    selecionado e para quem não separa bem as cores; e --orange
                    já está triplamente ocupado (tipo "Avaliação", fundo do dia
                    de hoje, marca de atraso na Visão).
                    Oco quando tudo está concluído, em vez de sumir: o dia
                    continua marcado e ainda diz que está feito. */}
                {ts.length > 0 && (
                  <span style={{
                    width: 6, height: 6, borderRadius: 2,
                    background: tarefasFeitas ? 'transparent' : 'var(--gold-deep)',
                    border: tarefasFeitas ? '1px solid var(--gold-deep)' : 'none',
                    boxSizing: 'border-box',
                    boxShadow: isSelected ? '0 0 0 0.5px var(--white)' : 'none',
                    marginLeft: cs.length > 0 ? 3 : 0,
                  }} title={ts.length === 1 ? '1 tarefa' : `${ts.length} tarefas`} />
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 14, marginTop: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Legenda cor="var(--blue)" label="1ª consulta" />
        <Legenda cor="var(--green)" label="Retorno" />
        <Legenda cor="var(--orange)" label="Avaliação" />
        <Legenda cor="var(--gold-deep)" label="Tarefa" quadrado />
        <Legenda label="Bloqueado" hachura />
        <Legenda label="Feriado" hachura feriado />
      </div>
    </div>
  );
}

function Legenda({ cor, label, quadrado, hachura, feriado }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text3)' }}>
      <span style={{
        width: 7, height: 7,
        borderRadius: quadrado || hachura ? 2 : '50%',
        background: hachura
          ? 'repeating-linear-gradient(45deg, var(--text3) 0 2px, transparent 2px 4px)'
          : cor,
        border: hachura ? '0.5px solid var(--hair)' : 'none',
      }} />
      {feriado ? <span style={{ color: 'var(--red)', fontWeight: 600 }}>{label}</span> : label}
    </span>
  );
}

/* ============================================================
   LINHA DE TAREFA DA NUTRI (lembretes_nutri)
   Vocabulário visual copiado do card da Visão: caixinha, texto riscado
   quando concluída e um "desfazer" explícito. Sem o sufixo "· de {data}"
   que existe lá — aqui o dia já é o título da seção.
   ============================================================ */
/** Texto com URLs clicáveis (abrem em nova aba; o clique no link não abre a edição). */
function TextoComLinks({ texto }) {
  return partirComLinks(texto).map((p, i) => (p.tipo === 'link'
    ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer"
        onClick={e => e.stopPropagation()}
        style={{ color: 'var(--blue)', textDecoration: 'underline', wordBreak: 'break-all' }}>{p.valor}</a>
    : <Fragment key={i}>{p.valor}</Fragment>));
}

// `compacta`: dentro do card de consultas. Mesma medida de uma linha de consulta
// (12px/16px de respiro, título de 15px) e a observação em UMA linha, com "ver
// mais" para abrir inteira — uma observação longa (link de reunião, senha…) não
// pode virar um bloco maior que as consultas ao redor.
function LinhaTarefa({ t, onAlternar, onAbrir, compacta = false }) {
  const concluida = !!t.concluido_em;
  const [aberta, setAberta] = useState(false);
  const longa = !!t.obs && (t.obs.length > 90 || t.obs.includes('\n'));

  // A linha inteira abre a edição, MENOS a caixinha e o "desfazer". Sem os
  // stopPropagation abaixo, marcar como concluída abriria o modal por cima —
  // exatamente a armadilha que o ConsultaRow já documenta em alternarConfirmada.
  function alternar(e) {
    e.stopPropagation();
    onAlternar(t.id, !concluida);
  }
  function desfazer(e) {
    e.stopPropagation();
    onAlternar(t.id, false);
  }

  return (
    <div onClick={() => onAbrir?.(t)}
      style={{
        display: 'flex', alignItems: compacta ? 'center' : 'flex-start', gap: compacta ? 12 : 8,
        padding: compacta ? '12px 0' : '7px 0',
        borderBottom: compacta ? 'none' : '0.5px solid var(--hair-soft)',
        cursor: onAbrir ? 'pointer' : 'default',
      }}>
      <input type="checkbox" checked={concluida}
        onClick={e => e.stopPropagation()}
        onChange={alternar}
        aria-label={concluida ? `Reabrir: ${t.texto}` : `Concluir: ${t.texto}`}
        style={{ marginTop: compacta ? 0 : 3, flexShrink: 0, cursor: 'pointer' }} />
      <span style={{
        flex: 1, minWidth: 0, fontSize: compacta ? 15 : 13,
        color: concluida ? 'var(--text3)' : 'var(--text2)',
        textDecoration: concluida ? 'line-through' : 'none',
      }}>
        {t.texto}
        {/* A hora aparece na lista também: sem isso, a tarefa das 15:00 e a
            do dia inteiro ficariam idênticas fora da régua. */}
        {t.hora && (
          <span style={{ fontSize: 11, color: 'var(--text3)', marginLeft: 6, fontVariantNumeric: 'tabular-nums' }}>
            · {hhmm(t.hora)}
          </span>
        )}
        {t.obs && (
          <span style={{
            display: 'block', fontSize: 12, color: 'var(--text3)', marginTop: 2,
            textDecoration: 'none',
            ...(compacta && !aberta
              ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
              : { whiteSpace: 'pre-wrap' }),
          }}>
            <TextoComLinks texto={compacta && !aberta ? t.obs.split('\n')[0] : t.obs} />
          </span>
        )}
        {compacta && longa && (
          <button type="button"
            onClick={e => { e.stopPropagation(); setAberta(a => !a); }}
            style={{
              background: 'none', border: 'none', padding: 0, marginTop: 2, cursor: 'pointer',
              fontSize: 11, color: 'var(--gold-deep)', fontFamily: 'var(--font-sans)',
              display: 'block',
            }}>
            {aberta ? 'ver menos' : 'ver mais'}
          </button>
        )}
      </span>
      {/* O desfazer é explícito, e não só desmarcar a caixinha: a linha
          concluída fica na tela até a próxima carga justamente para ela poder
          voltar atrás sem procurar onde. */}
      {concluida && (
        <button onClick={desfazer}
          style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 11, color: 'var(--gold-deep)',
            fontFamily: 'var(--font-sans)', padding: 0, flexShrink: 0,
          }}>
          desfazer
        </button>
      )}
    </div>
  );
}

/**
 * Título de seção que abre e fecha a seção inteira. É o mesmo section-label
 * de sempre, só que botão de largura total: o clique pega a linha toda, e não
 * só a seta. Mesmos ícones do recolher de cada dia em "Todas as próximas".
 */
function TituloRecolhivel({ aberta, onAlternar, children }) {
  return (
    <button
      type="button"
      className="section-label"
      onClick={onAlternar}
      aria-expanded={aberta}
      style={{
        display: 'flex', alignItems: 'center', gap: 6,
        width: '100%', padding: 0, textAlign: 'left', marginTop: 20,
      }}>
      <span style={{ flex: 1 }}>{children}</span>
      <i className={`ti ti-chevron-${aberta ? 'up' : 'down'}`}
         style={{ fontSize: 14 }} aria-hidden="true" />
    </button>
  );
}

/**
 * Linha da seção de canceladas: a PACIENTE, não a consulta (pedido 8). Mesmo
 * avatar neutro do ConsultaRow; a linha inteira leva ao perfil, com o mesmo
 * state de volta que o nome clicável do ConsultaRow usa.
 */
function LinhaPacienteCancelada({ p, isLast }) {
  const navigate = useNavigate();
  return (
    <div
      onClick={() => navigate(`/nutri/pacientes/${p.paciente_id}`, { state: { from: '/nutri/agenda', label: 'Agenda' } })}
      title="Ver perfil da paciente"
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 16px',
        borderBottom: isLast ? 'none' : '0.5px solid #f5f0e8',
        cursor: 'pointer', transition: 'background .15s',
      }}
      onMouseEnter={e => e.currentTarget.style.background = '#faf8f5'}
      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
    >
      <div style={{
        width: 36, height: 36, borderRadius: '50%',
        background: 'var(--bg2)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 13, fontWeight: 600, color: 'var(--dark)', flexShrink: 0,
      }}>{iniciais(p.nome)}</div>
      <div style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 500 }}>{p.nome}</div>
      <i className="ti ti-chevron-right" style={{ fontSize: 14, color: 'var(--text3)' }} aria-hidden="true"></i>
    </div>
  );
}

/* ============================================================
   LINHA DE CONSULTA
   ============================================================ */
// corDoTipo: a linha inteira na cor do tipo — fundo suave e faixa de 3px —, na
// lista do dia, em "A definir" e em "Todas as próximas" (pedido 6, 2026-10-08).
// A faixa laranja de "falta confirmar" sai dali: o botão "Marcar confirmada"
// continua mostrando o que falta. Sem a prop, a linha é a de antes.
//
// remarcandoAgora: o Remarcar da linha está gravando (mandarParaADefinir) —
// o botão fica desabilitado até a resposta do banco.
function ConsultaRow({ c, isLast, onClick, onToggleConfirmada, onToggleNaoConfirmada, onToggleOculta, onRemarcar, onResolver, notaPendente = false, remarcandoAgora = false, corDoTipo = false }) {
  const navigate = useNavigate();
  const { profile } = useSession();
  const quemAgendou = rotuloAgendadaPor(c.agendada_por, profile?.nome);
  const cor = tipoColor(c.tipo);
  const confirmavel = podeConfirmar(c) && typeof onToggleConfirmada === 'function';
  const confirmada = !!c.confirmada_em;
  const naoConfirmou = !!c.nao_confirmada_em;
  // Quem confirmou. O dado existe desde 2026-07-23 e nunca tinha sido lido no
  // render: até aqui, nutri e paciente pintavam o mesmo verde.
  const confirmouPelaPaciente = confirmada && c.confirmada_por === 'paciente';
  // Pendente de verdade = nenhuma das duas respostas. Mesmo critério do
  // contador do topo e do painel de lembretes.
  const semResposta = !confirmada && !naoConfirmou;
  const mod = modalidadeInfo(c.modalidade);
  // Consulta já realizada aparece riscada, como no card do dia na Visão geral.
  const feita = c.status === 'realizada';

  // A condição de status espelha a do botão dentro do modal. O teste de
  // data_hora é próprio da linha: em "A definir" não há data para remarcar — ali
  // o caminho é abrir e agendar.
  const remarcavel = typeof onRemarcar === 'function' && c.status === 'agendada' && !!c.data_hora;
  // Consulta NOVA que já terminou e segue agendada: Compareceu / Faltou /
  // Cancelou direto na linha (mesma regra do cartão "Para resolver").
  const resolvivel = typeof onResolver === 'function' && precisaResolver(c, new Date())
    && new Date(c.data_hora).getTime() >= new Date(PARA_RESOLVER_DESDE).getTime();
  const faltou = c.status === 'agendada' && !!c.faltou_em;
  // Na consulta que já passou (linha de "Para resolver") o "Marcar confirmada" /
  // "Confirmou no app" continua à mostra: saber se ela tinha confirmado ajuda a
  // decidir entre Compareceu e Faltou. O "Não confirmou" também (pedido de 01/12).
  const confirmarPassada = resolvivel && typeof onToggleConfirmada === 'function' && !!c.data_hora;
  const [resolvendo, setResolvendo] = useState(false);
  async function resolver(e, acao) {
    e.stopPropagation();
    if (resolvendo) return;
    setResolvendo(true);
    try { await onResolver(c, acao); } finally { setResolvendo(false); }
  }

  // Mesmo motivo do alternarConfirmada: sem stopPropagation o clique no nome
  // subiria para o wrapper e abriria o modal da consulta por cima do perfil.
  function abrirPerfil(e) {
    e.stopPropagation();
    navigate(`/nutri/pacientes/${c.paciente.id}`, { state: { from: '/nutri/agenda', label: 'Agenda' } });
  }

  // stopPropagation obrigatório: o wrapper da linha tem onClick que abre o
  // modal — sem isso, cada marcação abriria o modal por cima.
  function alternarConfirmada(e) {
    e.stopPropagation();
    onToggleConfirmada(c.id, !confirmada);
  }

  // Mesmo stopPropagation, mesma razão.
  function alternarNaoConfirmada(e) {
    e.stopPropagation();
    onToggleNaoConfirmada(c.id, !naoConfirmou);
  }

  function alternarOculta(e) {
    e.stopPropagation();
    onToggleOculta(c.id, !c.oculta_paciente);
  }

  // Sem o stopPropagation o clique subiria para o wrapper e abriria o modal em
  // modo normal, por cima do que o onRemarcar acabou de pedir.
  function acionarRemarcar(e) {
    e.stopPropagation();
    onRemarcar();
  }

  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 16px',
        borderBottom: isLast ? 'none' : '0.5px solid #f5f0e8',
        // Faixa laranja à esquerda = falta resposta. Quem já disse que não vem
        // não acende: a resposta chegou, não há o que cobrar. Transparente nos
        // outros casos para o conteúdo não deslocar 3px entre linhas.
        borderLeft: `3px solid ${confirmavel && semResposta ? 'var(--orange)' : 'transparent'}`,
        cursor: 'pointer', transition: 'background .15s',
        // Com corDoTipo a faixa é a cor do tipo e o fundo, a versão clara dela.
        // O hover escurece com filter, e não troca o background: trocar
        // apagaria o fundo do tipo ao tirar o mouse.
        ...(corDoTipo && {
          background: tipoColorSoft(c.tipo),
          borderLeft: `3px solid ${cor}`,
          transition: 'filter .15s',
        }),
      }}
      onMouseEnter={corDoTipo
        ? e => { e.currentTarget.style.filter = 'brightness(.97)'; }
        : e => e.currentTarget.style.background = '#faf8f5'}
      onMouseLeave={corDoTipo
        ? e => { e.currentTarget.style.filter = ''; }
        : e => e.currentTarget.style.background = 'transparent'}
    >
      <div style={{
        width: 36, height: 36, borderRadius: '50%',
        background: 'var(--bg2)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 13, fontWeight: 600, color: 'var(--dark)', flexShrink: 0,
      }}>{iniciais(c.paciente?.nome)}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 500, textDecoration: feita ? 'line-through' : 'none' }}>
          {c.paciente?.id ? (
            <button
              type="button"
              onClick={abrirPerfil}
              title="Ver perfil da paciente"
              style={{
                background: 'none', border: 'none', padding: 0, margin: 0,
                font: 'inherit', color: 'inherit', textAlign: 'left',
                textDecoration: 'inherit', cursor: 'pointer',
              }}>
              {c.paciente.nome}
            </button>
          ) : (c.paciente?.nome ?? '—')}
        </div>
        <div style={{
          fontSize: 12, color: 'var(--text3)', marginTop: 2,
          display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
        }}>
          <span style={{ textDecoration: feita ? 'line-through' : 'none' }}>
            {c.data_hora ? dataConsultaBR(c.data_hora) : 'A definir'} · {c.duracao_min}min
            {c.status === 'realizada' && ' · ✓ realizada'}
          </span>
          {c.remarcada_de && c.status === 'agendada' && (
            <span style={{ fontSize: 11, color: 'var(--text3)', whiteSpace: 'nowrap' }}>
              {c.data_hora
                ? `Remarcada de ${dataConsultaBR(c.remarcada_de)}`
                : `Era ${dataConsultaBR(c.remarcada_de)} · cancelada`}
            </span>
          )}
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 3,
            padding: '1px 7px', borderRadius: 20, whiteSpace: 'nowrap',
            background: 'var(--bg2)', color: 'var(--text2)',
            fontSize: 11, fontWeight: 500,
          }}>
            <i className={`ti ${mod.icone}`} aria-hidden="true" style={{ fontSize: 12 }} /> {mod.label}
          </span>
          {notaPendente && c.tipo === 'primeira' && (
            <button type="button" title="Nota fiscal desta paciente ainda não emitida — abrir o perfil"
              onClick={(e) => { e.stopPropagation(); navigate(`/nutri/pacientes/${c.paciente?.id ?? c.paciente_id}`, { state: { from: '/nutri/agenda', label: 'Agenda' } }); }}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer',
                padding: '1px 7px', borderRadius: 20, whiteSpace: 'nowrap',
                background: '#faf5ea', color: 'var(--gold-deep, #8a6d3b)',
                border: '1px solid var(--gold-deep, #a08456)',
                fontSize: 11, fontWeight: 600, fontFamily: 'inherit',
              }}>
              <i className="ti ti-file-invoice" aria-hidden="true" style={{ fontSize: 12 }} /> NF pendente
            </button>
          )}
          {quemAgendou && (
            <span title="Quem criou esta consulta" style={{
              display: 'inline-flex', alignItems: 'center', gap: 3,
              padding: '1px 7px', borderRadius: 20, whiteSpace: 'nowrap',
              background: c.agendada_por === 'secretaria' ? '#eef3fb' : 'var(--bg2)',
              color: c.agendada_por === 'secretaria' ? '#2c4f85' : 'var(--text2)',
              fontSize: 11, fontWeight: 500,
            }}>
              <i className="ti ti-user" aria-hidden="true" style={{ fontSize: 12 }} /> {quemAgendou}
            </span>
          )}
        </div>
        {/* Observação da consulta (pedido 10), abaixo de data e horário. Até
            duas linhas; o texto inteiro fica no title. */}
        {c.obs?.trim() && (
          <div title={c.obs} style={{
            fontSize: 12, color: 'var(--text2)', marginTop: 3, lineHeight: 1.4,
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
            overflow: 'hidden', overflowWrap: 'anywhere',
          }}>
            {c.obs.trim()}
          </div>
        )}
        {/* flexWrap para os botões quebrarem em vez de espremer o nome da
            paciente no celular. */}
        {(confirmavel || remarcavel || resolvivel || faltou) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            {resolvivel && [
              ['compareceu', 'Compareceu', 'ti-check', '#2f6b3a', '#eaf5ec', 'Marcar como realizada'],
              ['faltou', 'Faltou', 'ti-calendar-x', '#a33a2a', '#fdeceb', 'A paciente não veio'],
              ['cancelou', 'Cancelou', 'ti-x', '#5a4a32', '#f6f1e8', 'Avisou em cima da hora: conta como cancelamento'],
            ].map(([acao, rotulo, icone, cor, fundo, dica]) => (
              <button key={acao} disabled={resolvendo} onClick={(e) => resolver(e, acao)} title={dica}
                style={{
                  minHeight: 30, padding: '0 11px', borderRadius: 20, cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', fontSize: 11.5, fontWeight: 600,
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  background: fundo, color: cor, border: `1px solid ${cor}`,
                }}>
                <i className={`ti ${icone}`} aria-hidden="true" /> {rotulo}
              </button>
            ))}
            {faltou && (
              <span title="Falta registrada. Para voltar ao normal, remarque a consulta."
                style={{
                  minHeight: 30, padding: '0 11px', borderRadius: 20, display: 'inline-flex',
                  alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600,
                  background: '#fdeceb', color: '#a33a2a', border: '1px solid #a33a2a',
                }}>
                <i className="ti ti-calendar-x" aria-hidden="true" /> Faltou
              </span>
            )}
            {(confirmavel || confirmarPassada) && (
              <button
                onClick={alternarConfirmada}
                title={confirmada
                  ? (confirmouPelaPaciente
                      ? 'A paciente confirmou pelo app — toque para desmarcar'
                      : 'Você marcou como confirmada — toque para desmarcar')
                  : 'Marcar como confirmada (a paciente avisou pelo WhatsApp)'}
                style={{
                  minHeight: 30, padding: '0 11px',
                  borderRadius: 20, cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', fontSize: 11.5, fontWeight: 500,
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  // Três aparências, não duas: o verde cheio fica reservado para
                  // a confirmação que veio DELA. A marcação manual da nutri usa
                  // o mesmo verde em contorno — é informação de segunda mão, e a
                  // tela não deve dar a ela o mesmo peso.
                  background: confirmada
                    ? (confirmouPelaPaciente ? '#dcfce7' : 'transparent')
                    : 'var(--orange-bg)',
                  color:  confirmada ? '#15803d' : 'var(--orange)',
                  border: `1px solid ${confirmada ? '#bbf7d0' : 'var(--orange)'}`,
                }}>
                {confirmada
                  ? (confirmouPelaPaciente
                      ? <><i className="ti ti-check" aria-hidden="true" /> Confirmou no app</>
                      : <><i className="ti ti-check" aria-hidden="true" /> Confirmada por você</>)
                  : 'Marcar confirmada'}
              </button>
            )}
            {/* Cinza forte, não vermelho: a consulta não foi cancelada nem deu
                erro — ela segue agendada, só sem confirmação. Vermelho nesta
                fileira leria como cancelamento. Ativo inverte para fundo
                escuro, para não se confundir com o "Remarcar" ao lado. */}
            {(confirmavel || confirmarPassada) && typeof onToggleNaoConfirmada === 'function' && (
              <button
                onClick={alternarNaoConfirmada}
                title={naoConfirmou
                  ? (c.nao_confirmada_por === 'paciente'
                      ? 'A paciente avisou pelo app que não irá — toque para voltar a pendente'
                      : 'Marcada como "não confirmou" — toque para voltar a pendente')
                  : 'Marcar que a paciente não confirmou / provavelmente não vem'}
                style={{
                  minHeight: 30, padding: '0 11px',
                  borderRadius: 20, cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', fontSize: 11.5, fontWeight: 500,
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  background: naoConfirmou ? 'var(--dark)'   : 'var(--bg2)',
                  color:      naoConfirmou ? '#ffffff'       : 'var(--text2)',
                  border: `1px solid ${naoConfirmou ? 'var(--dark)' : 'var(--border)'}`,
                }}>
                {naoConfirmou
                  ? <><i className="ti ti-x" aria-hidden="true" /> {c.nao_confirmada_por === 'paciente' ? 'Avisou que não irá' : 'Não confirmou'}</>
                  : 'Não confirmou'}
              </button>
            )}
            {/* Esconde a data da paciente enquanto a nutri reagenda. Ligado = fundo
                escuro, como o "Avisou que não irá": é um estado, não uma ação. */}
            {remarcavel && typeof onToggleOculta === 'function' && (
              <button
                onClick={alternarOculta}
                title={c.oculta_paciente
                  ? 'A paciente não vê a data desta consulta — toque para mostrar de novo'
                  : 'Esconder a data desta consulta da paciente (para reagendar)'}
                style={{
                  minHeight: 30, padding: '0 11px',
                  borderRadius: 20, cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', fontSize: 11.5, fontWeight: 500,
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  background: c.oculta_paciente ? 'var(--dark)' : 'var(--bg2)',
                  color:      c.oculta_paciente ? '#ffffff'     : 'var(--text2)',
                  border: `1px solid ${c.oculta_paciente ? 'var(--dark)' : 'var(--border)'}`,
                }}>
                <i className={`ti ${c.oculta_paciente ? 'ti-eye-off' : 'ti-eye'}`} aria-hidden="true" />
                {c.oculta_paciente ? 'Data oculta da paciente' : 'Ocultar da paciente'}
              </button>
            )}
            {/* Neutro de propósito: o laranja do confirmar é o que pede ação. */}
            {remarcavel && (
              <button
                onClick={acionarRemarcar}
                disabled={remarcandoAgora}
                title="Remarcar: escolher a nova data"
                style={{
                  minHeight: 30, padding: '0 11px',
                  borderRadius: 20, cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', fontSize: 11.5, fontWeight: 500,
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  background: 'var(--bg2)', color: 'var(--text2)',
                  border: '1px solid var(--border)',
                }}>
                <i className="ti ti-calendar-event" aria-hidden="true" /> Remarcar
              </button>
            )}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
        <span style={{
          fontSize: 11, padding: '2px 7px', borderRadius: 20, fontWeight: 500,
          background: cor + '20', color: cor,
        }}>
          {tipoLabel(c.tipo)}
        </span>
        {c.data_hora && (
          <span style={{ fontSize: 11, color: 'var(--text3)' }}>{textoDias(c.data_hora)}</span>
        )}
        <i className="ti ti-chevron-right" style={{ fontSize: 14, color: 'var(--text3)' }} aria-hidden="true"></i>
      </div>
    </div>
  );
}

/* ============================================================
   MODAL CONSULTA
   ============================================================ */
// Destaque nos campos Data e Horário enquanto a remarcação está em curso.
const destaqueRemarcacao = {
  borderColor: 'var(--orange)',
  boxShadow: '0 0 0 2px var(--orange-bg)',
};

/**
 * Campo de paciente com busca. Substituiu o <select> nativo, que despejava as
 * ~93 pacientes numa lista só, sem filtro nenhum.
 *
 * Três regras que este componente NÃO pode quebrar, porque o modal inteiro
 * depende delas:
 *
 * 1. `onChange` é o ÚNICO ponto de escrita, e recebe só o id. Quem herda a
 *    modalidade do perfil e quem sugere o número da consulta continua sendo o
 *    ConsultaModal — este componente não sabe que isso existe, e é o que
 *    garante que trocar de paciente pela busca faça exatamente o mesmo que
 *    trocar pelo select antigo fazia.
 * 2. A lista NÃO filtra por status_paciente. As arquivadas aparecem hoje e
 *    continuam aparecendo: sumir com elas em silêncio quebraria o agendamento
 *    de quem voltou depois de um tempo.
 * 3. Fechado, o campo mostra o NOME escolhido, nunca o termo digitado. Sem
 *    isso, a paciente que o cadastro rápido já deixou escolhida pareceria
 *    vazia, e a nutri escolheria outra por cima.
 *
 * O dropdown é absoluto dentro do corpo do modal, que tem overflowY:auto.
 * Funciona porque Paciente é o PRIMEIRO campo — os 220px abrem na área
 * visível. Se um dia este campo descer na ordem, isto precisa virar portal.
 *
 * `limparAoEscolher` inverte a regra 3, e existe para o segundo uso: a busca
 * ampla da barra de ações, que é LANÇADOR e não campo. Lá não há seleção
 * persistente — escolher dispara o modal e o campo volta a vazio. Sem isso ele
 * ficaria marcado com o nome da última paciente agendada, sugerindo um estado
 * que não existe. Default false, então o uso de dentro do modal não muda.
 */
function SelectPacienteBusca({ pacientes, value, onChange, disabled, limparAoEscolher = false, placeholder, onCadastrarNova }) {
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState('');
  const [hoverId, setHoverId] = useState(null);
  const wrapRef = useRef(null);

  // No modo lançador não existe seleção: o campo fechado volta ao placeholder.
  const selecionada = limparAoEscolher ? null : (pacientes.find(p => p.id === value) ?? null);

  const filtradas = useMemo(() => {
    const q = normalizarBusca(termo);
    if (!q) return pacientes;
    return pacientes.filter(p => normalizarBusca(p.nome).includes(q));
  }, [pacientes, termo]);

  // Fecha ao clicar fora. 'mousedown' e não 'click': o clique num item da lista
  // dispara depois, e com 'click' o fechamento chegaria antes da escolha.
  useEffect(() => {
    if (!aberto) return;
    function fora(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setAberto(false);
    }
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  // O guarda do `aberto` importa: sem ele, um segundo clique no campo já aberto
  // apagaria o que a nutri acabou de digitar.
  function abrir() {
    if (disabled || aberto) return;
    setTermo('');
    setAberto(true);
  }

  function escolher(id) {
    onChange(id);
    setTermo('');
    setAberto(false);
  }

  // Em edição a paciente não muda — mesmo comportamento do <select disabled>
  // que estava aqui antes.
  if (disabled) {
    return <input value={selecionada?.nome ?? ''} readOnly disabled />;
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <input
        value={aberto ? termo : (selecionada?.nome ?? '')}
        onChange={e => { setTermo(e.target.value); setAberto(true); }}
        onFocus={abrir}
        onClick={abrir}
        placeholder={aberto ? 'Digite para buscar…' : (placeholder ?? 'Escolha a paciente')}
        style={{ paddingRight: 32 }}
        role="combobox"
        aria-expanded={aberto}
        aria-autocomplete="list"
        onKeyDown={e => {
          if (e.key === 'Escape') setAberto(false);
          else if (e.key === 'ArrowDown') setAberto(true);
          else if (e.key === 'Enter' && aberto) {
            // Sem isto o Enter submeteria o modal com a busca pela metade.
            e.preventDefault();
            if (filtradas.length > 0) escolher(filtradas[0].id);
          }
        }}
      />
      <i
        className={aberto ? 'ti ti-search' : 'ti ti-chevron-down'}
        aria-hidden="true"
        style={{
          position: 'absolute', right: 10, top: 11,
          fontSize: 14, color: 'var(--text3)', pointerEvents: 'none',
        }}
      />

      {aberto && (
        <div
          role="listbox"
          style={{
            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 5,
            marginTop: 4, maxHeight: 220, overflowY: 'auto',
            background: 'var(--white)', borderRadius: 8,
            border: '0.5px solid var(--border)',
            boxShadow: '0 4px 16px rgba(28,23,18,.12)',
          }}>
          {onCadastrarNova && (
            <div
              role="option"
              aria-selected={false}
              onClick={() => { setAberto(false); setTermo(''); onCadastrarNova(); }}
              style={{
                position: 'sticky', top: 0, padding: '9px 12px', cursor: 'pointer', fontSize: 13,
                display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600,
                background: 'var(--gold-soft, #faf6ee)', color: 'var(--gold-deep, #a08456)',
                borderBottom: '0.5px solid var(--border)',
              }}>
              <i className="ti ti-user-plus" aria-hidden="true" style={{ fontSize: 14 }} />
              <span style={{ flex: 1 }}>Cadastrar nova paciente</span>
            </div>
          )}
          {filtradas.length === 0 ? (
            <div style={{ padding: '14px 12px', textAlign: 'center', color: 'var(--text3)', fontSize: 13 }}>
              Nenhuma paciente encontrada.
            </div>
          ) : filtradas.map(p => {
            const escolhida = p.id === value;
            return (
              <div
                key={p.id}
                role="option"
                aria-selected={escolhida}
                onClick={() => escolher(p.id)}
                onMouseEnter={() => setHoverId(p.id)}
                onMouseLeave={() => setHoverId(null)}
                style={{
                  padding: '9px 12px', cursor: 'pointer', fontSize: 13,
                  display: 'flex', alignItems: 'center', gap: 8,
                  background: hoverId === p.id ? 'var(--bg2)' : 'transparent',
                  color: escolhida ? 'var(--dark)' : 'var(--text2, var(--dark))',
                  fontWeight: escolhida ? 500 : 400,
                }}>
                <i
                  className="ti ti-check"
                  aria-hidden="true"
                  style={{ fontSize: 13, color: 'var(--gold-deep, #a08456)', visibility: escolhida ? 'visible' : 'hidden' }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>{p.nome}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ============================================================
   MODAL DE TAREFA — criar, editar e excluir

   Casca copiada do ConsultaModal logo abaixo, e não do ModalShell: a
   Agenda nunca usou o ModalShell, e dois modais irmãos com bordas
   diferentes na mesma tela ficariam estranhos.

   Os dois campos opcionais têm significado, não são "em branco":
     data vazia  → tarefa SEM PRAZO, vai para o bloco fixo
     hora vazia  → tarefa do DIA INTEIRO, faixa do topo da régua
   ============================================================ */
function TarefaModal({ tarefa, nutriId, dataInicial, onClose, onSaved }) {
  const isEdit = !!tarefa;
  const [texto, setTexto] = useState(tarefa?.texto ?? '');
  const [data, setData]   = useState(tarefa?.data ?? dataInicial ?? '');
  // hhmm() porque o PostgREST devolve `time` como 'HH:MM:SS' e o <select>
  // tem opções 'HH:MM' — sem o corte, nenhuma opção casaria e o campo
  // apareceria vazio numa tarefa que TEM hora.
  const [hora, setHora]   = useState(hhmm(tarefa?.hora ?? ''));
  const [obs, setObs]     = useState(tarefa?.obs ?? '');
  const [busy, setBusy]   = useState(false);
  const [erro, setErro]   = useState(null);

  // Limpar a data limpa a hora junto: o banco recusaria hora sem data
  // (check lembretes_nutri_hora_exige_data), e deixar o horário na tela
  // depois de apagar o dia prometeria algo que não seria salvo.
  function trocarData(novaData) {
    setData(novaData);
    if (!novaData) setHora('');
  }

  // Fechar clicando fora é conveniente numa visualização, mas este modal
  // guarda texto digitado. Foi assim que "tarefa sumiu": o clique caía no
  // backdrop, o modal fechava com cara de salvo, e nada tinha sido gravado.
  // Com texto na tela o clique fora é recusado, e a saída vira explícita.
  function fecharPeloBackdrop() {
    if (texto.trim()) {
      setErro('Tem texto não salvo aqui. Use "Salvar" para gravar, ou "Fechar" para descartar.');
      return;
    }
    onClose();
  }

  async function salvar() {
    const limpo = texto.trim();
    if (!limpo) { setErro('Escreva o texto da tarefa.'); return; }
    setBusy(true);
    setErro(null);
    const payload = {
      texto: limpo,
      data: data || null,
      hora: data ? (hora || null) : null,
    };
    // `obs` só entra no envio quando há o que gravar (ou o que apagar): assim,
    // antes de a coluna existir no banco, tarefa sem observação segue salvando.
    if (obs.trim() || tarefa?.obs) payload.obs = obs.trim() || null;
    let msgErro = null;
    if (isEdit) {
      const r = await gravar(supabase.from('lembretes_nutri').update(payload).eq('id', tarefa.id),
        { rotulo: 'salvar a tarefa' });
      if (!r.ok) msgErro = r.msg;
    } else {
      const { error } = await supabase.from('lembretes_nutri').insert({ ...payload, nutri_id: nutriId });
      if (error) msgErro = error.message;
    }
    setBusy(false);
    if (msgErro) { setErro(msgErro); return; }
    onSaved();
  }

  async function excluir() {
    if (!await confirmarJanela(`Excluir a tarefa "${tarefa.texto}"? Esta ação não pode ser desfeita.`)) return;
    setBusy(true);
    setErro(null);
    const r = await gravar(supabase.from('lembretes_nutri').delete().eq('id', tarefa.id),
      { rotulo: 'excluir a tarefa' });
    setBusy(false);
    if (!r.ok) { setErro(r.msg); return; }
    onSaved();
  }

  return (
    <div style={{
      position: 'fixed', inset: 0,
      background: 'rgba(28,23,18,.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
    }} onClick={fecharPeloBackdrop}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12, padding: 22,
        width: 420, maxWidth: '92vw', maxHeight: '92vh', overflowY: 'auto',
        border: '0.5px solid var(--border)',
      }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, marginBottom: 4 }}>
          {isEdit ? 'Editar tarefa' : 'Nova tarefa'}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 14 }}>
          Sua, não da paciente. Sem data ela fica sempre à vista; sem hora, aparece como dia inteiro.
        </div>

        <label className="form-lbl">Tarefa</label>
        <input value={texto} onChange={e => setTexto(e.target.value)}
          placeholder="Ex: ligar pro contador" autoFocus />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
          <div>
            <label className="form-lbl">Data</label>
            <DateInput value={data} onChange={e => trocarData(e.target.value)} />
            {!data && (
              <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
                Sem prazo
              </div>
            )}
          </div>
          <div>
            <label className="form-lbl">Hora</label>
            {/* Lista própria, derivada dos limites da RÉGUA — não
                HORARIOS_CONSULTA, que para às 18:00 porque é o último
                horário em que ela começa a atender. Assim não dá para criar
                tarefa num horário que a régua não saberia desenhar. */}
            <select value={hora} onChange={e => setHora(e.target.value)} disabled={!data}>
              <option value="">Dia inteiro</option>
              {HORARIOS_TAREFA.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            {!data && (
              <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
                Escolha uma data primeiro
              </div>
            )}
          </div>
        </div>

        <label className="form-lbl" style={{ marginTop: 10 }}>Observação (opcional)</label>
        <textarea value={obs} onChange={e => setObs(e.target.value)} rows={3}
          placeholder="Ex: levar o contrato impresso; link da reunião…" />

        {erro && (
          <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 10 }}>{erro}</div>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
          <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }}
            onClick={onClose} disabled={busy}>
            Fechar
          </button>
          <button className="btn" style={{ flex: 1, justifyContent: 'center' }}
            onClick={salvar} disabled={busy || !texto.trim()}>
            {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </div>

        {isEdit && (
          <button onClick={excluir} disabled={busy}
            style={{
              marginTop: 12, width: '100%', padding: '8px 0',
              background: 'none', border: '0.5px solid var(--red)', borderRadius: 8,
              color: 'var(--red)', cursor: 'pointer', fontSize: 13,
              fontFamily: 'var(--font-sans)',
            }}>
            <i className="ti ti-trash" aria-hidden="true" /> Excluir tarefa
          </button>
        )}
      </div>
    </div>
  );
}

/** " das 14:00 às 16:00", ou "" no dia inteiro. Linha da lista e confirmações
 *  de remoção usam o mesmo texto, para não divergirem. */
function textoFaixaBloqueio(b) {
  return b.hora_inicio ? ` das ${hhmm(b.hora_inicio)} às ${hhmm(b.hora_fim)}` : '';
}

// ─── Modal: bloquear dia ou horário ─────────────────────────────────────────
// Espelha o TarefaModal na forma. NÃO tem modo de edição, de propósito:
// bloqueio não tem ciclo de vida como a tarefa (que conclui, remarca, muda de
// texto). Mudar um bloqueio é removê-lo e criar outro, e a lixeira da lista faz
// isso em dois cliques — um modal de edição para três campos sem estado seria
// cerimônia.
function BloqueioModal({ nutriId, dataInicial, onClose, onSaved }) {
  const [data, setData]             = useState(dataInicial ?? '');
  const [horaInicio, setHoraInicio] = useState('');
  const [horaFim, setHoraFim]       = useState('');
  const [motivo, setMotivo]         = useState('');
  const [busy, setBusy]             = useState(false);
  const [erro, setErro]             = useState(null);

  // Mesma regra do TarefaModal: com texto na tela o clique fora é recusado, e
  // a saída vira explícita. Só o motivo é digitado — data e horas são selects.
  function fecharPeloBackdrop() {
    if (motivo.trim()) {
      setErro('Tem texto não salvo aqui. Use "Bloquear" para gravar, ou "Fechar" para descartar.');
      return;
    }
    onClose();
  }

  async function salvar() {
    if (!data) { setErro('Escolha a data.'); return; }

    // Um só preenchido é o engano provável: escolher "das 14:00" e esquecer o
    // "até". O check bloqueio_faixa_coerente do banco recusaria, mas erro cru
    // de banco na tela não diz o que fazer.
    if (!!horaInicio !== !!horaFim) {
      setErro('Preencha os dois horários, ou deixe os dois vazios para bloquear o dia inteiro.');
      return;
    }
    // Comparação de string funciona porque 'HH:MM' tem largura fixa e zero à
    // esquerda: '09:00' < '14:00'. A ordem lexicográfica é a ordem do relógio.
    if (horaInicio && horaFim <= horaInicio) {
      setErro('O fim precisa ser depois do início.');
      return;
    }

    setBusy(true);
    setErro(null);
    try {
      // AVISO SOBRE O QUE JÁ ESTÁ MARCADO. Bloquear não cancela nada — só
      // impede marcar novas. Sem este aviso o bloqueio dá falsa sensação de
      // "limpei o dia", e as pacientes seguiriam agendadas sem ninguém saber.
      //
      // Conta pelo dia ESCOLHIDO, não pelo dia aberto: o campo de data é
      // editável, e avisar sobre o dia errado é pior do que não avisar.
      const { data: doDia, error: errLer } = await supabase
        .from('consultas')
        .select('id, data_hora, duracao_min')
        .eq('nutri_id', nutriId)
        .neq('status', 'cancelada')
        .not('data_hora', 'is', null)
        .gte('data_hora', montarDataHoraISO(data, '00:00'))
        .lte('data_hora', montarDataHoraISO(data, '23:30'));
      if (errLer) throw errLer;

      // bloqueioCobre é a MESMA função que a validação de salvamento usa. Sem
      // reaproveitá-la haveria duas definições de "coberto pelo bloqueio", e
      // elas discordariam no primeiro caso de borda — o fim exclusivo, por
      // exemplo.
      const candidato = {
        data,
        hora_inicio: horaInicio || null,
        hora_fim:    horaFim    || null,
      };
      const afetadas = (doDia ?? []).filter(c => {
        const p = partesLocaisISO(c.data_hora);
        return bloqueioCobre(candidato, { data: p.data, hora: p.hora, duracaoMin: c.duracao_min });
      });

      if (afetadas.length && !await confirmarJanela(
        `${afetadas.length === 1
          ? 'Já existe 1 consulta marcada'
          : `Já existem ${afetadas.length} consultas marcadas`} neste horário.\n\n` +
        'O bloqueio NÃO cancela nenhuma delas — só impede marcar novas.\n\n' +
        'Bloquear mesmo assim?'
      )) return;

      const { error } = await supabase.from('bloqueios_agenda').insert({
        nutri_id:    nutriId,
        data,
        hora_inicio: horaInicio || null,
        hora_fim:    horaFim    || null,
        motivo:      motivo.trim() || null,
      });
      if (error) {
        // 23505 nesta tabela só pode ser o índice parcial
        // bloqueios_agenda_dia_inteiro_unico. A mensagem do Postgres diria
        // "duplicate key value violates unique constraint", que não ajuda.
        setErro(error.code === '23505'
          ? 'Este dia já está bloqueado por inteiro.'
          : error.message);
        return;
      }
      onSaved();
    } catch (e) {
      setErro(e?.message || 'Erro ao bloquear.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0,
      background: 'rgba(28,23,18,.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
    }} onClick={fecharPeloBackdrop}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12, padding: 22,
        width: 420, maxWidth: '92vw', maxHeight: '92vh', overflowY: 'auto',
        border: '0.5px solid var(--border)',
      }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, marginBottom: 4 }}>
          Bloquear agenda
        </div>
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 14 }}>
          Nenhuma consulta nova pode ser marcada num horário bloqueado. As já marcadas continuam.
        </div>

        <label className="form-lbl">Data</label>
        <DateInput value={data} onChange={e => setData(e.target.value)} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
          <div>
            <label className="form-lbl">Das</label>
            <select value={horaInicio} onChange={e => setHoraInicio(e.target.value)}>
              <option value="">—</option>
              {HORARIOS_CONSULTA.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
          </div>
          <div>
            <label className="form-lbl">Até</label>
            <select value={horaFim} onChange={e => setHoraFim(e.target.value)}>
              <option value="">—</option>
              {HORARIOS_CONSULTA.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
          </div>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
          Deixe os dois vazios para bloquear o dia inteiro. O fim é exclusivo: das 14:00 às 16:00 deixa as 16:00 livres.
        </div>

        <label className="form-lbl" style={{ marginTop: 10 }}>Motivo</label>
        <input value={motivo} onChange={e => setMotivo(e.target.value)}
          placeholder="Ex: congresso (opcional)" />
        <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
          Aparece na mensagem quando alguém tentar agendar nesse horário.
        </div>

        {erro && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 10 }}>{erro}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button className="btn-outline" onClick={onClose} disabled={busy}>Fechar</button>
          <button className="btn" onClick={salvar} disabled={busy}>
            {busy ? 'Bloqueando…' : 'Bloquear'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ConsultaModal({ consulta, pacientes, locais, nutriId, pacienteInicialId, remarcarAoAbrir, dataInicial, horaInicial, pacienteNovaId, onCadastrarNova, onClose, onSaved, onToggleConfirmada, onADefinir }) {
  const isEdit = !!consulta;
  const navigate = useNavigate();
  const { profile: perfilModal } = useSession();
  const nomeNutriModal = perfilModal?.nome;

  // Paciente de partida ao CRIAR: a recém-cadastrada pelo fluxo rápido da
  // Agenda, quando houver; senão a primeira da lista, como sempre foi.
  const pacienteInicial = pacientes.find(p => p.id === pacienteInicialId) ?? pacientes[0];
  const modalidadeInicial = modalidadeDaPaciente(pacienteInicial?.modalidade);

  // Data e hora de partida ao EDITAR, lidas no fuso da CLÍNICA — o mesmo em que
  // salvar() grava. Ler no fuso do aparelho e gravar em Belém deslocaria a
  // consulta a cada save fora de UTC-3; é o outro lado do mesmo par.
  // Guard obrigatório: com data_hora null ("A definir"), partesLocaisISO cai na
  // epoch em vez de devolver vazio.
  const partesIniciais = consulta?.data_hora ? partesLocaisISO(consulta.data_hora) : null;

  const initial = consulta
    ? {
        pacienteId: consulta.paciente?.id ?? '',
        data: partesIniciais?.data ?? '',
        hora: partesIniciais?.hora ?? HORARIO_CONSULTA_PADRAO,
        duracao: consulta.duracao_min ?? 30,
        tipo: consulta.tipo ?? 'primeira',
        modalidade: consulta.modalidade ?? 'online',
        localId: consulta.local_id ?? '',
        status: consulta.status ?? 'agendada',
        obs: consulta.obs ?? '',
      }
    : { pacienteId: pacienteInicial?.id ?? '', data: dataInicial ?? '', hora: horaInicial ?? HORARIO_CONSULTA_PADRAO, duracao: 30, tipo: 'primeira', modalidade: modalidadeInicial, localId: modalidadeInicial === 'presencial' ? localPadrao(locais, dataInicial || undefined) : '', status: 'agendada', obs: '' };

  const [pacienteId, setPacienteId] = useState(initial.pacienteId);
  const [data, setData] = useState(initial.data);
  const [hora, setHora] = useState(initial.hora);
  const [duracao, setDuracao] = useState(initial.duracao);
  const [tipo, setTipo] = useState(initial.tipo);
  const [modalidade, setModalidade] = useState(initial.modalidade);
  const [localId, setLocalId] = useState(initial.localId);
  // Nasce TRUE ao editar consulta que já tem local salvo: aquele local foi uma
  // decisão, e mudar a data de uma consulta existente não pode atropelá-la.
  // Numa consulta nova nasce false, para a regra de dia da semana poder
  // preencher assim que a nutri escolher a data.
  const [localEditado, setLocalEditado] = useState(!!consulta && !!consulta.local_id);
  const [status, setStatus] = useState(initial.status);
  const [obs, setObs] = useState(initial.obs);
  const [lembreteAtivo, setLembreteAtivo] = useState(consulta?.lembrete_ativo ?? true);
  const [confirmada, setConfirmada] = useState(!!consulta?.confirmada_em);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);
  const [remarcando, setRemarcando] = useState(!!remarcarAoAbrir);
  const campoDataRef = useRef(null);

  // Horários livres do dia (pedido de 2026-10-06). A ocupação é lida do banco
  // a cada data, com as mesmas consultas da trava; a duração só recalcula a
  // lista, sem nova ida ao banco. `ocupacao.data` diz de qual dia é a resposta
  // em mãos: "carregando" é derivado disso, e não estado, e uma resposta
  // atrasada de um dia anterior é descartada pelo `vivo`.
  const [ocupacao, setOcupacao] = useState({ data: null, consultas: [], bloqueios: [], falhou: false });
  useEffect(() => {
    if (!data) return;
    let vivo = true;
    carregarOcupacaoDoDia(supabase, { nutriId, data })
      .then(r => { if (vivo) setOcupacao({ data, ...r, falhou: false }); })
      // Leitura falhou: não bloqueia. A lista volta a ser a grade inteira e a
      // trava do salvar (verificarAgenda) segue como rede de segurança.
      .catch(() => { if (vivo) setOcupacao({ data, consultas: [], bloqueios: [], falhou: true }); });
    return () => { vivo = false; };
  }, [data, nutriId]);

  const idEditado = isEdit ? consulta.id : null;
  const carregandoHorarios = !!data && ocupacao.data !== data;
  // Local com regra própria (Wandenkolk: tarde só a partir das 14:30). Online
  // não tem local, mas o dia vale igual: fora do CTO a tarde também só começa
  // às 14:30 (pedido de 2026-11-24).
  // A regra só AVISA (pedido de 2026-12-22): a lista traz a grade inteira, e o
  // que a regra esconderia vem marcado "(fora do horário do local)".
  const localDaRegra = useMemo(
    () => (modalidade === 'presencial' ? localComRegra((locais ?? []).find(l => l.id === localId), data) : localDoDia(locais, data)),
    [modalidade, localId, locais, data],
  );
  const grade = HORARIOS_CONSULTA;
  const foraDaRegra = useMemo(() => foraDaRegraDoLocal(localDaRegra), [localDaRegra]);
  const livres = useMemo(() => {
    if (!data || carregandoHorarios) return [];
    if (ocupacao.falhou) return grade;
    return horariosLivres({
      data, duracaoMin: Number(duracao),
      consultas: ocupacao.consultas, bloqueios: ocupacao.bloqueios,
      ignorarIds: idEditado ? [idEditado] : [],
      grade,
    });
  }, [data, duracao, ocupacao, carregandoHorarios, idEditado, grade]);

  // "(atual)" só no dia original: em outro dia o horário de antes não é
  // referência de nada. `valor` é o que o select mostra E o que o salvar grava.
  const selectHorario = opcoesHorario({
    livres,
    atual: isEdit && data === initial.data ? initial.hora : null,
    hora,
    preferido: isEdit ? initial.hora : (horaInicial ?? HORARIO_CONSULTA_PADRAO),
    carregando: carregandoHorarios,
    temData: !!data,
    foraDaRegra,
    // Opção B (2026-10-06): ao editar/remarcar o horário não troca sozinho.
    escolherSozinho: !isEdit,
  });
  const horaEfetiva = selectHorario.valor;
  // Sem horário escolhível, não há o que salvar: carregando, nenhum livre, ou
  // editando com o horário original indisponível e nada escolhido ainda.
  const salvarBloqueado = carregandoHorarios || selectHorario.semHorario || selectHorario.precisaEscolher;

  // Remarcar não tem lógica própria: trocar data/horário e salvar já dispara o
  // trigger que zera a confirmação. O botão só dá nome e caminho para isso —
  // leva a nutri até os campos e explica o que vai acontecer ao salvar.
  function iniciarRemarcacao() {
    setRemarcando(true);
    campoDataRef.current?.focus({ preventScroll: true });
    campoDataRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // Aberto pelo botão "Remarcar" da linha da lista. O estado já nasceu true no
  // useState acima — aqui só falta o foco e a rolagem, que dependem do campo
  // existir no DOM e por isso não podem acontecer no corpo do componente.
  useEffect(() => {
    if (!remarcarAoAbrir) return;
    campoDataRef.current?.focus({ preventScroll: true });
    campoDataRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [remarcarAoAbrir]);

  // Consultas já lançadas da paciente (tipo, status, data): alimentam o estado
  // das vagas na lista de Tipo e o aviso de vaga repetida. A SUGESTÃO do tipo
  // só roda ao CRIAR.
  const [lancadasDaPaciente, setLancadasDaPaciente] = useState([]);
  useEffect(() => {
    if (!pacienteId) { setLancadasDaPaciente([]); return; }
    let active = true;
    (async () => {
      const { data: lancadas } = await supabase
        .from('consultas')
        .select('id, tipo, status, data_hora')
        .eq('paciente_id', pacienteId)
        .neq('status', 'cancelada');
      if (!active) return;
      setLancadasDaPaciente(lancadas ?? []);
      if (isEdit) return;
      const tipos = (lancadas ?? []).map(c => c.tipo);
      const essentia = pacientes.find(x => x.id === pacienteId)?.tipo_plano === 'essentia';
      if (essentia) {
        // Essentia: puxa do pacote da paciente — primeira vaga livre entre a 1ª
        // e a Consulta 06 (ver proximoTipoDoPacote). Pacote cheio: avulsa.
        setTipo(proximoTipoDoPacote(tipos));
        return;
      }
      // Demais pacientes: como sempre — conta as consultas (sem avaliação) + 1.
      // Para na consulta_6 e depois sugere 'avulsa' (pedido 10): o select não
      // oferece mais consulta_7 em diante.
      const n = tipos.filter(t => t !== 'avaliacao').length;
      setTipo(tipoSugerido(n + 1));
    })();
    return () => { active = false; };
  }, [pacienteId, isEdit]);

  const ehEssentia = pacientes.find(x => x.id === pacienteId)?.tipo_plano === 'essentia';
  const vagasDoTipo = vagasLancadas(lancadasDaPaciente, consulta?.id ?? null);
  const usadasPacote = vagasUsadasDoPacote(vagasDoTipo);
  const sugeridoEssentia = proximoTipoDoPacote([...vagasDoTipo.keys()]);
  const dataCurtaDe = (iso) => {
    if (!iso) return 'sem data';
    const [, m, d] = partesLocaisISO(iso).data.split('-');
    return `${d}/${m}`;
  };
  // Escolheu uma vaga do pacote que já está lançada (e não é a da própria consulta).
  // Criando para Essentia: se o tipo marcado é uma vaga já realizada (some da
  // lista), volta para a sugerida em vez de mostrar um valor que não existe.
  const tipoRealizado = !isEdit && ehEssentia && vagasDoTipo.get(tipo)?.status === 'realizada';
  useEffect(() => {
    if (tipoRealizado) setTipo(sugeridoEssentia);
  }, [tipoRealizado, sugeridoEssentia]);
  const vagaRepetida = (tipo === 'primeira' || /^consulta_\d+$/.test(tipo)) ? (vagasDoTipo.get(tipo) ?? null) : null;

  // Troca de paciente no dropdown: além do id, re-sugere a modalidade a partir
  // do perfil dela. Só ao CRIAR — em edição o select fica desabilitado e o que
  // vale é o que já está salvo na consulta. A primeira sugestão vem do initial.
  function trocarPaciente(novoId) {
    setPacienteId(novoId);
    if (isEdit) return;
    const p = pacientes.find(x => x.id === novoId);
    trocarModalidade(modalidadeDaPaciente(p?.modalidade));
  }

  // Paciente cadastrada na hora, a partir deste modal: entra escolhida, sem
  // perder a data, o horário e o tipo que já estavam preenchidos. O objeto
  // muda a cada cadastro (n), então cadastrar duas seguidas funciona.
  useEffect(() => {
    if (!pacienteNovaId?.id || isEdit) return;
    if (pacientes.some(x => x.id === pacienteNovaId.id)) trocarPaciente(pacienteNovaId.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pacienteNovaId, pacientes]);

  // Online não tem local: zera o state para não gravar lixo (e não esbarrar em
  // consultas_local_modalidade_check). Voltando para presencial, recupera o que
  // já estava escolhido; se nada estava, tenta o local único.
  function trocarModalidade(nova) {
    setModalidade(nova);
    // Agora com a data: voltando para presencial, a regra de dia decide, a não
    // ser que já exista escolha (a dela, ou a que a data já tinha aplicado).
    setLocalId(nova === 'presencial' ? (localId || localPadrao(locais, data)) : '');
  }

  // Terceiro ponto de integração da regra de dia da semana, e o único que
  // funciona numa consulta NOVA: quando o modal abre, `data` é string vazia e
  // localPadrao não tem dia nenhum para consultar. É aqui, quando a nutri
  // escolhe a data, que o local pode ser pré-selecionado.
  //
  // Só mexe no local enquanto ela não tiver escolhido um: depois disso, trocar
  // a data mantém a escolha dela.
  function trocarData(nova) {
    setData(nova);
    if (modalidade === 'presencial' && !localEditado) {
      setLocalId(localPadrao(locais, nova));
    }
  }

  // Ativos, mais o local já salvo nesta consulta mesmo se aposentado — sem ele
  // o select abriria vazio e o save silenciosamente trocaria o local.
  const locaisDisponiveis = (locais ?? []).filter(l => l.ativo || l.id === localId);
  const localEscolhido = (locais ?? []).find(l => l.id === localId) ?? null;

  async function salvar() {
    setErro(null);
    // Grava o horário que o select MOSTRA. Ele pode diferir do estado quando o
    // horário escolhido deixou de estar livre (troca de dia ou de duração).
    const hora = horaEfetiva;
    if (!pacienteId || !data || !hora) {
      setErro('Preencha paciente, data e horário.');
      return;
    }
    // Fora da grade só passa se for o horário que a consulta já tinha: o
    // "(atual)" de uma consulta legada (decisão de 2026-10-06). A grade em si
    // (HORARIOS_CONSULTA/horaConsultaValida) não muda.
    if (!horaConsultaValida(hora) && !(isEdit && hora === initial.hora)) {
      setErro('O horário deve ser um dos valores entre 08:00 e 18:00 (de 30 em 30 min).');
      return;
    }
    if (modalidade === 'presencial' && !localId) {
      setErro(locaisDisponiveis.length === 0
        ? 'Nenhum local de atendimento cadastrado — não dá para salvar como presencial.'
        : 'Escolha o local da consulta presencial.');
      return;
    }
    setBusy(true);
    try {
      // Feriado, fim de semana, bloqueio e conflito, numa pergunta só. Vale
      // para nova, editar e remarcar — o modal é o mesmo salvar(). Fica DENTRO
      // do try porque agora há ida ao banco: falhar aqui tem de virar mensagem
      // na tela, não exceção sem dono.
      const { impedimentos, avisos } = await verificarAgenda(supabase, {
        nutriId,
        // Separa conflito com outra paciente (trava) do conflito com a própria
        // (avisa).
        pacienteId,
        itens: [{ data, hora, duracaoMin: Number(duracao), modalidade, localId }],
        locais,
        // Ao editar, a própria consulta sempre "conflitaria" consigo mesma.
        ignorarIds: isEdit ? [consulta.id] : [],
      });

      // O que perdoar ao EDITAR mora em impedimentosQueTravam (fds sem mudar a
      // data, conflito legado sem mudar o horário, conflito ao salvar como
      // cancelada) e em avisosQueConfirmam (feriado sem mudar a data). Bloqueio
      // e duração inválida nunca são perdoados.
      const trava = impedimentosQueTravam(impedimentos, {
        isEdit, inicial: initial, atual: { data, hora, duracao, status },
      });
      if (trava.length) { setErro(textoImpedimentos(trava)); return; }
      const confirmar = avisosQueConfirmam(avisos, {
        isEdit, inicial: initial, atual: { data, hora, duracao, status },
      });
      if (confirmar.length && !await confirmarJanela(textoConfirmacao(confirmar))) return;

      // "14:00" é 14:00 em BELÉM, não no fuso do aparelho de quem agenda —
      // mesmo helper que o PacientePerfil já usa para gravar consulta.
      const dataHora = montarDataHoraISO(data, hora);
      const payload = {
        paciente_id: pacienteId,
        nutri_id: nutriId,
        data_hora: dataHora,
        duracao_min: Number(duracao),
        tipo,
        modalidade,
        // Nunca manda local em consulta online — o check do banco recusaria.
        local_id: modalidade === 'presencial' ? (localId || null) : null,
        status,
        obs: obs.trim() || null,
        lembrete_ativo: lembreteAtivo,
      };
      // Remarcou para outro dia sem mexer no local: o endereço segue a regra de
      // dias (consulta de segunda/CTO passada para terça não fica com o CTO).
      if (isEdit && modalidade === 'presencial' && localId === (consulta.local_id ?? '')) {
        const novoLocal = localAoRemarcar({ modalidade, localId, locais, dataISO: data });
        if (novoLocal) payload.local_id = novoLocal;
      }
      // Mudou a data de uma consulta que já tinha data: guarda a de antes, para
      // a Agenda mostrar "era dia X". Só quando o instante mudou de verdade.
      if (isEdit && consulta.data_hora && new Date(dataHora).getTime() !== new Date(consulta.data_hora).getTime()) {
        payload.remarcada_de = consulta.data_hora;
      }
      // Editar confere a linha alterada (gravar): um update barrado pelo RLS,
      // ou com a consulta já apagada, voltaria sem erro e o modal fecharia
      // como salvo. Criar segue como antes — insert barrado já devolve erro.
      if (isEdit) {
        const r = await gravar(
          supabase.from('consultas').update(payload).eq('id', consulta.id),
          { rotulo: 'salvar a consulta' },
        );
        if (!r.ok) { setErro(r.msg); return; }
      } else {
        const { error } = await supabase.from('consultas').insert(payload);
        if (error) throw error;
      }
      onSaved();
    } catch (err) {
      setErro(err?.message || 'Erro ao salvar consulta');
    } finally {
      setBusy(false);
    }
  }

  async function finalizarConsulta() {
    if (!await confirmarJanela('Marcar esta consulta como realizada?')) return;
    setBusy(true);
    const r = await gravar(
      supabase
        .from('consultas')
        .update({ status: 'realizada', encerrada_em: new Date().toISOString() })
        .eq('id', consulta.id),
      { rotulo: 'finalizar a consulta' },
    );
    setBusy(false);
    if (!r.ok) { setErro(r.msg); return; }
    onSaved();
  }

  async function cancelarConsulta() {
    if (!await confirmarJanela('Tem certeza que deseja cancelar esta consulta?')) return;
    setBusy(true);
    const r = await gravar(
      supabase
        .from('consultas')
        .update({ status: 'cancelada' })
        .eq('id', consulta.id),
      { rotulo: 'cancelar a consulta' },
    );
    setBusy(false);
    if (!r.ok) {
      setErro(r.msg);
      return;
    }
    onSaved();
  }

  return (
    <div style={{
      position: 'fixed', inset: 0,
      background: 'rgba(28,23,18,.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12, padding: 22,
        width: 420, maxWidth: '92vw', maxHeight: '92vh', overflowY: 'auto',
        border: '0.5px solid var(--border)',
      }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: 17, marginBottom: 4 }}>
          {isEdit ? 'Editar consulta' : 'Nova consulta'}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 14 }}>
          {isEdit ? 'Altere os campos abaixo e salve.' : 'Agende com uma paciente — o número é sugerido pelo histórico.'}
          {isEdit && rotuloAgendadaPor(consulta.agendada_por, nomeNutriModal) && (
            <div style={{ marginTop: 3 }}>{rotuloAgendadaPor(consulta.agendada_por, nomeNutriModal)}</div>
          )}
        </div>

        <label className="form-lbl">Paciente</label>
        <SelectPacienteBusca
          pacientes={pacientes}
          value={pacienteId}
          onChange={trocarPaciente}
          disabled={isEdit}
          onCadastrarNova={isEdit ? undefined : onCadastrarNova}
        />

        <label className="form-lbl">Tipo</label>
        {/* Só as seis do pacote e os tipos fora dele. O tipo com que a
            consulta ABRIU, se ficou de fora (consulta_7 antiga), entra como
            "(atual)" e não some ao trocar. */}
        <select value={tipo} onChange={e => setTipo(e.target.value)}>
          {opcoesTipoConsulta(TIPOS, initial.tipo).filter(t => {
            // Essentia: vaga do pacote já REALIZADA não é oferecida (não se
            // agenda de novo o que já aconteceu). Ao editar, o tipo da própria
            // consulta continua na lista.
            // Renovação 1…6 só para quem já renovou (ou para a própria consulta).
            if (ehTipoRenovacao(t.value) && t.value !== initial.tipo
                && !(ehEssentia && [...vagasDoTipo.keys()].some(ehTipoRenovacao))) return false;
            if (!ehEssentia) return true;
            const o = vagasDoTipo.get(t.value);
            return !(o && o.status === 'realizada');
          }).map(t => {
            // Estado da vaga ao lado do nome (só para as do pacote): realizada /
            // agendada com a data, ou "livre". "Livre" e "sugerida" só para quem
            // é Essentia — no plano Avulsa não há pacote para completar.
            const ocupada = vagasDoTipo.get(t.value);
            const ehVagaDoPacote = t.value === 'primeira' || /^consulta_\d+$/.test(t.value);
            let extra = '';
            if (ocupada) extra = ` · ${ocupada.status === 'realizada' ? 'realizada' : 'agendada'} ${dataCurtaDe(ocupada.data_hora)}`;
            else if (ehVagaDoPacote && ehEssentia) extra = t.value === sugeridoEssentia ? ' · livre (sugerida)' : ' · livre';
            return <option key={t.value} value={t.value}>{t.label}{extra}</option>;
          })}
        </select>
        {/* Por que o campo veio assim, e aviso se a vaga escolhida já está usada. */}
        {pacienteId && (
          <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
            {ehEssentia
              ? `Essentia: ${usadasPacote} de 6 consultas do pacote lançadas. ${sugeridoEssentia === 'avulsa' ? 'Pacote completo: as próximas são avulsas.' : `Sugerida: ${tipoLabel(sugeridoEssentia)}.`}`
              : 'Plano Avulsa: sem pacote.'}
          </div>
        )}
        {vagaRepetida && (
          <div style={{
            background: 'var(--orange-bg)', color: 'var(--orange)',
            padding: '6px 10px', borderRadius: 6, fontSize: 12, marginTop: 6,
          }}>
            Essa paciente já tem {tipoLabel(tipo)} em {dataCurtaDe(vagaRepetida.data_hora)} ({vagaRepetida.status === 'realizada' ? 'realizada' : 'agendada'}).
          </div>
        )}

        {remarcando && (
          <div style={{
            background: 'var(--orange-bg)', color: 'var(--orange)',
            padding: '8px 10px', borderRadius: 6, fontSize: 12,
            marginTop: 14, lineHeight: 1.5,
          }}>
            <i className="ti ti-calendar-event" aria-hidden="true"></i>{' '}
            <strong>Escolha a nova data e o horário abaixo, depois clique em “Salvar remarcação”.</strong>
            {' '}A confirmação de presença será zerada e um novo lembrete será enviado.
            {consulta?.data_hora && <> A data de antes ({dataConsultaBR(consulta.data_hora)}) fica registrada.</>}
          </div>
        )}

        <label className="form-lbl">Data</label>
        <DateInput ref={campoDataRef} value={data} onChange={e => trocarData(e.target.value)}
          style={remarcando ? destaqueRemarcacao : undefined} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <label className="form-lbl" style={{ marginTop: 10 }}>Horário</label>
            {/* Só horários livres (opcoesHorario). Sem opções, o select fica
                desabilitado com o motivo no lugar do horário. */}
            <select value={horaEfetiva ?? ''}
              onChange={e => setHora(e.target.value)}
              disabled={selectHorario.desabilitado}
              style={remarcando ? destaqueRemarcacao : undefined}>
              {selectHorario.desabilitado
                ? <option value="">{selectHorario.placeholder}</option>
                : <>
                    {selectHorario.precisaEscolher && <option value="" disabled>{selectHorario.placeholder}</option>}
                    {selectHorario.opcoes.map(o => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
                  </>}
            </select>
            {horaEfetiva && foraDaRegra.includes(horaEfetiva) && (
              <div style={{ fontSize: 11, color: 'var(--gold-deep, #a08456)', marginTop: 4 }}>
                Fora do horário do local ({localDaRegra?.primeiro_horario_tarde ? `a tarde começa às ${localDaRegra.primeiro_horario_tarde}` : 'regra do local'}). Pode salvar mesmo assim.
              </div>
            )}
          </div>
          <div>
            <label className="form-lbl" style={{ marginTop: 10 }}>Duração</label>
            {/* Duração gravada fora da lista (ex.: 50, das consultas antigas)
                entra como "(atual)": sem ela o select exibia "30 min" com 50
                no estado, e salvava 50 sem a nutri ver. */}
            <select value={String(duracao)} onChange={e => setDuracao(e.target.value)}>
              <option value="30">30 min</option>
              <option value="45">45 min</option>
              <option value="60">60 min</option>
              <option value="90">90 min</option>
              {!['30', '45', '60', '90'].includes(String(initial.duracao)) && (
                <option value={String(initial.duracao)}>{initial.duracao} min (atual)</option>
              )}
            </select>
          </div>
        </div>

        <label className="form-lbl">Modalidade</label>
        <div style={{ display: 'flex', gap: 8 }}>
          {MODALIDADES_CONSULTA.map(m => {
            const ativa = modalidade === m.value;
            return (
              <button key={m.value} type="button" onClick={() => trocarModalidade(m.value)}
                aria-pressed={ativa}
                style={{
                  flex: 1, minHeight: 38, borderRadius: 8, cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', fontSize: 13,
                  fontWeight: ativa ? 600 : 400,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  background: ativa ? 'var(--green)' : 'var(--white)',
                  color:      ativa ? 'var(--white)' : 'var(--text2)',
                  border: `1px solid ${ativa ? 'var(--green)' : 'var(--border)'}`,
                }}>
                <i className={`ti ${m.icone}`} aria-hidden="true" /> {m.label}
              </button>
            );
          })}
        </div>

        {modalidade === 'presencial' && (
          <>
            <label className="form-lbl">Local</label>
            {locaisDisponiveis.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                Nenhum local cadastrado ainda.
              </div>
            ) : (
              <>
                <select value={localId}
                  onChange={e => { setLocalId(e.target.value); setLocalEditado(true); }}>
                  <option value="">Selecione…</option>
                  {locaisDisponiveis.map(l => (
                    <option key={l.id} value={l.id}>{l.ativo ? l.nome : `${l.nome} (inativo)`}</option>
                  ))}
                </select>
                {localEscolhido && (
                  <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
                    {localEscolhido.endereco}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {isEdit && (
          <>
            <label className="form-lbl">Status</label>
            <select value={status} onChange={e => setStatus(e.target.value)}>
              {STATUS_OPCOES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </>
        )}

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13, cursor: 'pointer' }}>
          <input type="checkbox" checked={lembreteAtivo}
            onChange={e => setLembreteAtivo(e.target.checked)} />
          Enviar lembrete 24h antes (via WhatsApp)
        </label>

        {/* Confirmação: grava na hora, por UPDATE próprio — NÃO entra no payload
            do salvar(), que sobrescreveria a coluna com um state velho. */}
        {isEdit && podeConfirmar({ ...consulta, status }) && (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={confirmada}
                onChange={e => {
                  setConfirmada(e.target.checked);
                  onToggleConfirmada?.(consulta.id, e.target.checked);
                }} />
              Presença confirmada pela paciente
            </label>
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, lineHeight: 1.5 }}>
              Salva na hora, sem precisar clicar em salvar. Remarcar limpa a confirmação.
            </div>
          </>
        )}

        <label className="form-lbl">Observação (opcional)</label>
        <textarea rows="2" value={obs} onChange={e => setObs(e.target.value)}
          placeholder="Ex: revisão de bioimpedância..." style={{ resize: 'none' }} />

        {erro && (
          <div style={{
            background: 'var(--red-bg)', color: 'var(--red)',
            padding: '6px 10px', borderRadius: 6, fontSize: 13, marginTop: 10,
          }}>{erro}</div>
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          {/* "Fechar", e não "Cancelar": logo abaixo existe um botão vermelho
              que cancela a consulta com a paciente — dois "Cancelar" a poucos
              pixels um do outro, com sentidos opostos. */}
          <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
            <i className="ti ti-x" aria-hidden="true"></i> Fechar
          </button>
          <button className="btn" style={{ flex: 1, justifyContent: 'center' }}
            onClick={salvar} disabled={busy || salvarBloqueado}>
            <i className="ti ti-check" aria-hidden="true"></i> {busy ? '...' : (remarcando ? 'Salvar remarcação' : (isEdit ? 'Salvar alterações' : 'Agendar'))}
          </button>
        </div>

        {/* Sem nova data ainda: a consulta sai do calendário e vai para "A
            definir", com a data de antes registrada. */}
        {remarcando && isEdit && consulta.data_hora && consulta.status === 'agendada' && typeof onADefinir === 'function' && (
          <button type="button" className="btn-outline" disabled={busy}
            style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
            onClick={() => onADefinir(consulta)}>
            <i className="ti ti-calendar-question" aria-hidden="true"></i> Ainda sem nova data — deixar em “A definir”
          </button>
        )}

        {/* Navegação, não ação — cor neutra pra não competir com os botões
            semânticos abaixo. Lê de consulta.paciente.id, e não do select:
            se a nutri trocou a paciente sem salvar, o perfil certo ainda é
            o da paciente gravada na consulta. */}
        {isEdit && consulta.paciente?.id && (
          <button
            type="button"
            onClick={() => { onClose(); navigate(`/nutri/pacientes/${consulta.paciente.id}`, { state: { from: '/nutri/agenda', label: 'Agenda' } }); }}
            style={{
              marginTop: 14, width: '100%', padding: '10px 14px',
              background: 'transparent', color: 'var(--text2)',
              border: '0.5px solid var(--border)', borderRadius: 6,
              fontSize: 13, cursor: 'pointer',
              fontFamily: 'var(--font-sans)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}>
            <i className="ti ti-user" aria-hidden="true"></i> Ver perfil da paciente
          </button>
        )}

        {/* Remarcar já era possível — bastava trocar data/horário e salvar.
            O botão só torna isso visível e nomeado. */}
        {isEdit && consulta.status === 'agendada' && (
          <button
            type="button"
            onClick={iniciarRemarcacao}
            style={{
              marginTop: 14, width: '100%', padding: '10px 14px',
              background: 'transparent', color: 'var(--orange)',
              border: '0.5px solid var(--orange)', borderRadius: 6,
              fontSize: 13, cursor: 'pointer',
              fontFamily: 'var(--font-sans)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}>
            <i className="ti ti-calendar-event" aria-hidden="true"></i> Remarcar consulta
          </button>
        )}

        {isEdit && consulta.status === 'agendada' && (
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button
              onClick={finalizarConsulta}
              disabled={busy}
              style={{
                flex: 1, padding: '10px 14px',
                background: 'transparent', color: 'var(--green)',
                border: '0.5px solid var(--green)', borderRadius: 6,
                fontSize: 13, cursor: 'pointer',
                fontFamily: 'var(--font-sans)',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              }}>
              <i className="ti ti-check" aria-hidden="true"></i> Finalizar consulta
            </button>
            <button
              onClick={cancelarConsulta}
              disabled={busy}
              style={{
                flex: 1, padding: '10px 14px',
                background: 'transparent', color: 'var(--red)',
                border: '0.5px solid var(--red)', borderRadius: 6,
                fontSize: 13, cursor: 'pointer',
                fontFamily: 'var(--font-sans)',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              }}>
              <i className="ti ti-x" aria-hidden="true"></i> Cancelar
            </button>
          </div>
        )}
        {isEdit && consulta.status === 'realizada' && (
          <button
            onClick={cancelarConsulta}
            disabled={busy}
            style={{
              marginTop: 14, width: '100%', padding: '10px 14px',
              background: 'transparent', color: 'var(--red)',
              border: '0.5px solid var(--red)', borderRadius: 6,
              fontSize: 13, cursor: 'pointer',
              fontFamily: 'var(--font-sans)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}>
            <i className="ti ti-x" aria-hidden="true"></i> Cancelar esta consulta
          </button>
        )}
      </div>
    </div>
  );
}
