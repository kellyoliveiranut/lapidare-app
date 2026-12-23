import { templateLembrete as novo } from './mensagemConfirmacao.js';
import { MODELOS_PADRAO as P, preencherModelo } from './modelosMensagem.js';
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
function templateLembreteAntigo({ modalidade, endereco, aviso, ...resto }) {
  return modalidade === 'presencial'
    ? templateLembretePresencial({ ...resto, endereco, aviso })
    : templateLembreteOnline(resto);
}

let ok = 0, bad = 0;
const t = (n, a, b) => { const x = a === b; x ? ok++ : bad++; console.log((x ? '  PASS  ' : '  FALHA  ') + n + (x ? '' : `\n--- esperado\n${b}\n--- obteve\n${a}`)); };
const base = { nome: 'Cleide', diaSemana: 'quinta-feira', data: '26/11', hoje: false, hora: '14:00', endereco: 'CTO — Rua A, 10', aviso: 'Traga o exame.', confirmada: false };
for (const modalidade of ['presencial', 'online']) {
  for (const confirmada of [false, true]) {
    for (const hoje of [false, true]) {
      const d = { ...base, modalidade, confirmada, hoje };
      const padrao = novo({ ...d, abertura: preencherModelo(P.confirmacao_abertura, { nome: d.nome }), fecho: P.confirmacao_fecho });
      t(`padrão = texto antigo (${modalidade}, confirmada=${confirmada}, hoje=${hoje})`, padrao, templateLembreteAntigo(d));
      t(`sem abertura/fecho informados = texto antigo (${modalidade})`, novo(d), templateLembreteAntigo(d));
    }
  }
}
const custom = novo({ ...base, modalidade: 'online', abertura: 'Olá, Cleide!', fecho: 'Um abraço!' });
t('abertura e fecho próprios', custom.startsWith('Olá, Cleide! Você tem consulta marcada para quinta-feira, 26/11, às 14:00.') && custom.endsWith('Um abraço!'), true);
t('meio automático preservado', custom.includes('A consulta será ONLINE'), true);
console.log(`${ok} passaram, ${bad} falharam, ${ok + bad} no total`);
process.exit(bad ? 1 : 0);
