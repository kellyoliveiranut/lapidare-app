import { motivoCobranca as mo, cobrancasDoDia as cd } from './cobrancasDoDia.js';
let ok = 0, bad = 0;
const t = (n, a, b) => { const x = JSON.stringify(a) === JSON.stringify(b); x ? ok++ : bad++; console.log((x ? '  PASS  ' : '  FALHA  ') + n + (x ? '' : `  (esperado ${JSON.stringify(b)}, obteve ${JSON.stringify(a)})`)); };
const H = '2026-12-23';
t('paga nunca cobra', mo({ status: 'pago', vencimento: '2026-12-01' }, H), null);
t('vencida', mo({ status: 'pendente', vencimento: '2026-12-22' }, H), 'vencida');
t('status atrasado com data vencida', mo({ status: 'atrasado', vencimento: '2026-11-01' }, H), 'vencida');
t('vence hoje', mo({ status: 'pendente', vencimento: H }, H), 'vence_hoje');
t('vence amanhã não entra', mo({ status: 'pendente', vencimento: '2026-12-24' }, H), null);
t('promessa hoje', mo({ status: 'pendente', vencimento: '2026-12-01', obs: 'Promessa de pagamento em 23/12/2026' }, H), 'promessa_hoje');
t('promessa futura tira da fila mesmo vencida', mo({ status: 'pendente', vencimento: '2026-12-01', obs: 'Promessa de pagamento em 28/12/2026' }, H), null);
t('promessa vencida', mo({ status: 'pendente', vencimento: '2026-12-01', obs: 'Promessa de pagamento em 20/12/2026' }, H), 'promessa_vencida');
t('sem vencimento', mo({ status: 'pendente' }, H), null);
const lista = cd([
  { id: 1, status: 'pendente', vencimento: H },
  { id: 2, status: 'pendente', vencimento: '2026-12-10' },
  { id: 3, status: 'pendente', vencimento: '2026-12-01', obs: 'Promessa de pagamento em 20/12/2026' },
  { id: 4, status: 'pendente', vencimento: '2026-12-30' },
  { id: 5, status: 'pendente', vencimento: '2026-12-01', obs: 'Promessa de pagamento em 23/12/2026' },
], H);
t('ordem de prioridade', lista.map(x => x.id), [3, 5, 2, 1]);
t('lista vazia', cd(null, H), []);
console.log(`${ok} passaram, ${bad} falharam, ${ok + bad} no total`);
process.exit(bad ? 1 : 0);
