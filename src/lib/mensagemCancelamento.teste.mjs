import { mensagemCancelamento as m } from './mensagemCancelamento.js';
let ok = 0, bad = 0;
const t = (n, a, b) => { const x = a === b; x ? ok++ : bad++; console.log((x ? '  PASS  ' : '  FALHA  ') + n + (x ? '' : `  (esperado ${b}, obteve ${a})`)); };
t('completa', m({ nome: 'Cleide', quando: 'amanhã, 25/11', hora: '14:00' }),
  'Olá, Cleide! Aqui é da equipe da Dra. Kelly Oliveira. Sua consulta de amanhã, 25/11 às 14:00 foi cancelada. Se quiser marcar um novo horário, é só responder esta mensagem. Obrigada!');
t('sem nome', m({ quando: 'hoje', hora: '10:00' }).startsWith('Olá! Aqui é da equipe'), true);
t('sem data e hora', m({ nome: 'Ana' }).includes('Sua consulta foi cancelada.'), true);
t('não cita motivo', /motivo|doente|viagem|imprevisto/i.test(m({ nome: 'Ana', quando: 'hoje', hora: '9:00' })), false);
console.log(`${ok} passaram, ${bad} falharam, ${ok + bad} no total`);
process.exit(bad ? 1 : 0);
