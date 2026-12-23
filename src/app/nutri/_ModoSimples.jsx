import { useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { gravar } from '../../lib/gravar.js';
import { confirmar, avisar } from '../../lib/dialogos.js';
import { modoSimplesAtivo, origemModoSimples, idadeEmAnos } from '../../lib/modoSimplesAuto.js';

/**
 * Interruptor do Modo simples: menu enxuto, letra maior e 4 botões grandes no
 * app da paciente. Liga sozinho para quem tem mais de 50 anos (lib/modoSimplesAuto.js);
 * a nutri/secretária pode ligar ou desligar, e essa escolha (modo_simples_manual)
 * passa a valer sobre a idade.
 */
export default function ModoSimples({ paciente, estilo, aoMudar }) {
  const [busy, setBusy] = useState(false);
  const ligado = modoSimplesAtivo(paciente);
  const origem = origemModoSimples(paciente);
  const idade = idadeEmAnos(paciente.nascimento);
  const primeiro = (paciente.nome || '').split(' ')[0];

  async function alternar() {
    const ligar = !ligado;
    const ok = await confirmar(ligar
      ? `Ligar o Modo simples para ${primeiro}?\n\nO app dela fica com letra maior e só 4 botões na tela inicial (plano, compras, suplementos e falar com você). O resto fica em "Mais opções".`
      : `Voltar ${primeiro} para o app completo?${origem === 'idade' ? '\n\nEla tem mais de 50 anos e o Modo simples estava ligado automaticamente. Ao desligar, o app respeita a sua escolha.' : ''}`,
      { confirmarRotulo: ligar ? 'Ligar' : 'Desligar' });
    if (!ok) return;
    setBusy(true);
    const r = await gravar(
      supabase.from('pacientes').update({ modo_simples: ligar, modo_simples_manual: ligar }).eq('id', paciente.id),
      { rotulo: 'mudar o Modo simples' });
    setBusy(false);
    if (!r.ok) {
      const faltaColuna = /modo_simples/.test(r.msg);
      avisar(faltaColuna ? 'O Modo simples ainda não foi ativado no banco (falta rodar o SQL).' : r.msg);
      return;
    }
    aoMudar?.();
  }

  return (
    <button type="button" disabled={busy} onClick={alternar}
      title={origem === 'idade' && idade != null
        ? `Ligado automaticamente: ${idade} anos. Letra maior e menu com 4 botões no app da paciente`
        : 'Letra maior e menu com 4 botões no app da paciente'}
      style={{ ...estilo, ...(ligado ? { background: 'var(--ink, #3a2a1a)', color: '#fff' } : {}) }}>
      {busy ? 'Salvando…' : `Modo simples: ${ligado ? (origem === 'idade' ? 'ligado (automático)' : 'ligado') : 'desligado'}`}
    </button>
  );
}
