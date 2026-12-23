import { mensagemCobranca as m } from './mensagemCobranca.js';
let ok = 0, bad = 0;
const t = (n, a, b) => { const x = a === b; x ? ok++ : bad++; console.log((x ? '  PASS  ' : '  FALHA  ') + n + (x ? '' : `  (esperado ${b}, obteve ${a})`)); };
t('completa', m({ nome: 'Cleide', valor: 'R$ 250,00', vencimento: '2026-12-20' }),
  'Olá, Cleide! Aqui é da equipe da Dra. Kelly Oliveira. Passando para lembrar da parcela de R$ 250,00 com vencimento em 20/12. Se já pagou, pode desconsiderar. Qualquer dúvida, é só responder aqui. Obrigada!');
t('com promessa', m({ nome: 'Ana', valor: 'R$ 100,00', vencimento: '2026-12-10', promessa: '2026-12-23' }).includes('Combinamos o pagamento para 23/12.'), true);
t('sem vencimento', m({ nome: 'Ana', valor: 'R$ 100,00' }).includes('parcela de R$ 100,00. Se já pagou'), true);
t('sem nome', m({ valor: 'R$ 1,00' }).startsWith('Olá! Aqui é da equipe'), true);
t('permite dizer que já pagou', /já pagou/.test(m({ nome: 'A', valor: 'R$ 1,00' })), true);
t('não traz Pix nem chave', /pix|chave|conta/i.test(m({ nome: 'A', valor: 'R$ 1,00', vencimento: '2026-12-01' })), false);
console.log(`${ok} passaram, ${bad} falharam, ${ok + bad} no total`);
process.exit(bad ? 1 : 0);
