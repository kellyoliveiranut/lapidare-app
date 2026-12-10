/**
 * Teste standalone de achaDuplicada / mensagemDuplicada (pacienteDuplicada.js).
 * Roda com `node src/lib/pacienteDuplicada.teste.mjs`.
 */
const { achaDuplicada, mensagemDuplicada, buscarDuplicada } = await import('./pacienteDuplicada.js');

let ok = 0, falhou = 0;
const casos = [];
function t(nome, obtido, esperado) {
  const passou = JSON.stringify(obtido) === JSON.stringify(esperado);
  passou ? ok++ : falhou++;
  casos.push({ nome, esperado, obtido, passou });
}

const fichas = [
  { id: '1', nome: 'Luciana Martins Chaves Moreira', cpf: '123.456.789-09', email: 'Luciana@Email.com', status_paciente: 'ativo' },
  { id: '2', nome: 'Ana Lima', cpf: null, email: null, status_paciente: 'finalizado' },
  { id: '3', nome: 'José  da Conceição', cpf: '', email: '', status_paciente: 'ativo' },
];
const motivo = (novo) => achaDuplicada(fichas, novo)?.motivo ?? null;
const id = (novo) => achaDuplicada(fichas, novo)?.ficha.id ?? null;

// nome
t('nome idêntico',                      motivo({ nome: 'Luciana Martins Chaves Moreira' }), 'nome');
t('nome com caixa e espaços diferentes', motivo({ nome: '  luciana  MARTINS chaves moreira ' }), 'nome');
t('nome sem acento ↔ com acento',        id({ nome: 'Jose da Conceicao' }), '3');
t('nome com acento ↔ sem acento (ficha)', id({ nome: 'Jóse da Conceição' }), '3');
t('nome só parte (prefixo) NÃO barra',   motivo({ nome: 'Ana' }), null);
t('nome mais longo NÃO barra',           motivo({ nome: 'Ana Lima Souza' }), null);
t('nome diferenciado (homônima) passa',  motivo({ nome: 'Ana Lima (2)' }), null);
t('ficha finalizada também barra',       id({ nome: 'ana lima' }), '2');
t('nome vazio não barra',                motivo({ nome: '   ' }), null);
t('nome só pontuação não barra',         motivo({ nome: '.-' }), null);

// cpf
t('cpf igual, formatado diferente',      motivo({ nome: 'Outra Pessoa', cpf: '12345678909' }), 'cpf');
t('cpf curto não barra',                 motivo({ nome: 'Outra Pessoa', cpf: '123456789' }), null);
t('cpf vazio não casa com ficha sem cpf', motivo({ nome: 'Outra Pessoa', cpf: '' }), null);
t('cpf tem precedência sobre nome',      motivo({ nome: 'Ana Lima', cpf: '123.456.789-09' }), 'cpf');

// e-mail
t('email igual, caixa diferente',        motivo({ nome: 'Outra Pessoa', email: 'luciana@email.COM ' }), 'email');
t('email vazio não casa com ficha sem email', motivo({ nome: 'Outra Pessoa', email: '' }), null);
t('email null não casa',                 motivo({ nome: 'Outra Pessoa', email: null }), null);

// telefone não entra
t('telefone repetido não barra',         motivo({ nome: 'Outra Pessoa', telefone: '91999999999' }), null);

// entradas ruins
t('lista vazia',                         achaDuplicada([], { nome: 'Ana Lima' }), null);
t('lista null',                          achaDuplicada(null, { nome: 'Ana Lima' }), null);
t('novo undefined',                      achaDuplicada(fichas, undefined), null);

// mensagem
const m1 = mensagemDuplicada(achaDuplicada(fichas, { nome: 'ana lima' }));
t('mensagem: cita o nome da ficha',      m1.includes('Ana Lima'), true);
t('mensagem: ficha não ativa orienta reabrir', m1.includes('reabra'), true);
t('mensagem: nome sugere diferenciar',   m1.includes('diferencie'), true);
const m2 = mensagemDuplicada(achaDuplicada(fichas, { nome: 'Outra', cpf: '12345678909' }));
t('mensagem: cpf não sugere diferenciar nome', m2.includes('diferencie'), false);
t('mensagem: ficha ativa não manda reabrir', m2.includes('reabra'), false);

// buscarDuplicada: erro de rede NÃO libera o cadastro
const falso = (retorno) => ({ from: () => ({ select: () => ({ eq: async () => retorno }) }) });
const r1 = await buscarDuplicada(falso({ data: null, error: { message: 'timeout' } }), 'n1', { nome: 'x' });
t('busca com erro devolve erro (não libera)', typeof r1.erro === 'string' && r1.duplicada === undefined, true);
const r2 = await buscarDuplicada(falso({ data: fichas, error: null }), 'n1', { nome: 'Ana Lima' });
t('busca acha duplicada',                r2.duplicada?.ficha.id, '2');
const r3 = await buscarDuplicada(falso({ data: fichas, error: null }), 'n1', { nome: 'Maria Nova' });
t('busca sem duplicada',                 r3.duplicada, null);

for (const c of casos.filter(c => !c.passou)) {
  console.log(`✗ ${c.nome}\n   esperado: ${JSON.stringify(c.esperado)}\n   obtido:   ${JSON.stringify(c.obtido)}`);
}
console.log(`${ok} ok, ${falhou} falhou`);
process.exit(falhou ? 1 : 0);
