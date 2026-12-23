import { useState } from 'react';
import { avisar as avisarJanela } from '../../lib/dialogos.js';
import { montarPrescricaoManual, nomeCompleto, limparTextoPdf } from '../../lib/prescricaoManual.js';

/* ============================================================
   PRESCRIÇÃO MANUAL
   A Kelly escreve os itens (nome, posologia, horário, observação) e o PDF sai
   com o nome COMPLETO da paciente e o carimbo e a assinatura dela, no mesmo
   gerador das outras prescrições (gerarPDFPrescricao). Usado:
   - na ficha da paciente (Suplementação): `pacienteNome` vem do cadastro;
   - na tela Prescrição Glowshot / Shots: sem `pacienteNome`, ela digita o nome
     completo e o telefone (a paciente não precisa estar cadastrada).
   Nada é salvo: é um documento avulso. O texto é todo dela — o app não sugere
   dose nem completa nada.
   ============================================================ */

const ITEM_VAZIO = () => ({ nome: '', dose: '', horario: '', obs: '' });

export default function PrescricaoManual({ pacienteNome = null, contato = null, gerarPDF, onGerado }) {
  const fixa = pacienteNome != null;
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [titulo, setTitulo] = useState('');
  const [itens, setItens] = useState([ITEM_VAZIO()]);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState(null);

  const nomePaciente = limparTextoPdf(fixa ? pacienteNome : nome);
  const atualizar = (i, campo, v) => setItens(prev => prev.map((it, k) => (k === i ? { ...it, [campo]: v } : it)));

  async function gerar() {
    setErro(null);
    if (!nomeCompleto(nomePaciente)) {
      setErro('Informe o nome completo da paciente (nome e sobrenome).');
      return;
    }
    const r = montarPrescricaoManual({ titulo, itens });
    if (r.erro) { setErro(r.erro); return; }
    setGerando(true);
    try {
      const tel = fixa ? contato : (telefone.trim() ? { telefone: telefone.trim() } : null);
      await gerarPDF({ pacienteNome: nomePaciente, contato: tel, suplementosAtivos: r.itens, modo: r.modo });
      onGerado?.();
    } catch (e) {
      avisarJanela('Erro ao gerar o PDF: ' + (e?.message ?? 'tente novamente'));
    } finally {
      setGerando(false);
    }
  }

  return (
    <div>
      {fixa ? (
        <div style={{ marginBottom: 12 }}>
          <label className="field-label">Paciente</label>
          <div style={{ fontSize: 14, fontWeight: 500 }}>{nomePaciente || '—'}</div>
          {!nomeCompleto(nomePaciente) && (
            <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 4 }}>
              O cadastro tem só um nome. Complete o nome da paciente no perfil antes de gerar.
            </div>
          )}
        </div>
      ) : (
        <>
          <label className="field-label">Nome completo da paciente</label>
          <input value={nome} onChange={e => setNome(e.target.value)} placeholder="Nome e sobrenome"
            style={{ width: '100%', marginBottom: 12 }} />
          <label className="field-label">Telefone da paciente (opcional)</label>
          <input inputMode="tel" value={telefone} onChange={e => setTelefone(e.target.value)}
            placeholder="(91) 99999-9999" style={{ width: '100%', marginBottom: 12 }} />
        </>
      )}

      <label className="field-label">Título do documento (opcional)</label>
      <input value={titulo} onChange={e => setTitulo(e.target.value)} placeholder="Prescrição" maxLength={60}
        style={{ width: '100%', marginBottom: 14 }} />

      <label className="field-label">Itens da prescrição</label>
      {itens.map((it, i) => (
        <div key={i} style={{
          border: '0.5px solid var(--border)', borderRadius: 10, padding: 12, marginBottom: 10, background: 'var(--bg2)',
        }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <input value={it.nome} onChange={e => atualizar(i, 'nome', e.target.value)}
              placeholder="Nome (ex.: produto, fórmula, orientação)" style={{ flex: 1, minWidth: 0 }} aria-label={`Item ${i + 1}: nome`} />
            {itens.length > 1 && (
              <button type="button" className="btn-outline" aria-label={`Remover item ${i + 1}`}
                onClick={() => setItens(prev => prev.filter((_, k) => k !== i))}>
                <i className="ti ti-trash" aria-hidden="true" />
              </button>
            )}
          </div>
          <textarea rows={2} value={it.dose} onChange={e => atualizar(i, 'dose', e.target.value)}
            placeholder="Posologia / modo de uso" style={{ width: '100%', marginBottom: 8 }} aria-label={`Item ${i + 1}: posologia`} />
          <input value={it.horario} onChange={e => atualizar(i, 'horario', e.target.value)}
            placeholder="Horário (opcional)" style={{ width: '100%', marginBottom: 8 }} aria-label={`Item ${i + 1}: horário`} />
          <textarea rows={2} value={it.obs} onChange={e => atualizar(i, 'obs', e.target.value)}
            placeholder="Observação (opcional)" style={{ width: '100%' }} aria-label={`Item ${i + 1}: observação`} />
        </div>
      ))}
      <button type="button" className="btn-outline" style={{ marginBottom: 14 }}
        onClick={() => setItens(prev => [...prev, ITEM_VAZIO()])}>
        <i className="ti ti-plus" aria-hidden="true" /> Adicionar item
      </button>

      <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>
        O PDF sai com o nome completo da paciente e com o carimbo e a assinatura da Kelly. Nada é salvo nem enviado.
      </div>
      {erro && <div role="alert" style={{ fontSize: 13, color: 'var(--red)', marginBottom: 10 }}>{erro}</div>}
      <button className="btn" onClick={gerar} disabled={gerando}>
        <i className="ti ti-file-text" aria-hidden="true" /> {gerando ? 'Gerando…' : 'Gerar PDF'}
      </button>
    </div>
  );
}
