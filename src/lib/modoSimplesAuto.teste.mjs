import assert from 'node:assert/strict';
import { idadeEmAnos, modoSimplesAtivo, origemModoSimples } from './modoSimplesAuto.js';
const hoje = new Date(2026, 11, 23); // 23/12/2026
assert.equal(idadeEmAnos('1975-12-23', hoje), 51);
assert.equal(idadeEmAnos('1975-12-24', hoje), 50);
assert.equal(idadeEmAnos('1976-12-23', hoje), 50);
assert.equal(idadeEmAnos('1990-01-01', hoje), 36);
assert.equal(idadeEmAnos('', hoje), null);
assert.equal(idadeEmAnos(null, hoje), null);
assert.equal(idadeEmAnos('2030-01-01', hoje), null);
assert.equal(idadeEmAnos('1990-13-40', hoje), null);
// regra da idade: só acima de 50
assert.equal(modoSimplesAtivo({ nascimento: '1976-12-23' }, hoje), false); // 50 exatos
assert.equal(modoSimplesAtivo({ nascimento: '1975-12-23' }, hoje), true);  // 51
assert.equal(modoSimplesAtivo({ nascimento: '1950-05-05' }, hoje), true);
assert.equal(modoSimplesAtivo({ nascimento: '1990-05-05' }, hoje), false);
assert.equal(modoSimplesAtivo({}, hoje), false);                           // sem nascimento
assert.equal(origemModoSimples({ nascimento: '1950-05-05' }, hoje), 'idade');
// escolha manual vale mais que a idade
assert.equal(modoSimplesAtivo({ nascimento: '1950-05-05', modo_simples_manual: false }, hoje), false);
assert.equal(modoSimplesAtivo({ nascimento: '1990-05-05', modo_simples_manual: true }, hoje), true);
assert.equal(origemModoSimples({ modo_simples_manual: false, nascimento: '1950-05-05' }, hoje), 'manual');
// compatibilidade: coluna nova ainda não existe, modo_simples antigo continua valendo
assert.equal(modoSimplesAtivo({ modo_simples: true, nascimento: '1990-05-05' }, hoje), true);
assert.equal(modoSimplesAtivo({ modo_simples: false, nascimento: '1990-05-05' }, hoje), false);
console.log('ok modoSimplesAuto');
