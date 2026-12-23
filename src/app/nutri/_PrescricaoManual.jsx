import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { useSession } from '../../lib/session.jsx';
import { dataBR } from '../../lib/utils.js';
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
   Cada PDF gerado fica registrado em prescricoes_manuais (histórico e "Usar de novo"). O texto é todo dela — o app não sugere
   dose nem completa nada.
   ============================================================ */

const ITEM_VAZIO = () => ({ nome: '', dose: '', horario: '', obs: '' });

export default function PrescricaoManual({ pacienteId = null, pacienteNome = null, contato = null, gerarPDF, onGerado }) {
  const { user } = useSession();
  const fixa = pacienteNome != null;
  const [historico, setHistorico] = useState([]);
  const [avisoRegistro, setAvisoRegistro] = useState(null);
  const [versao, setVersao] = useState(0);   // sobe depois de registrar, para recarregar o histórico
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [titulo, setTitulo] = useState('');
  const [itens, setItens] = useState([ITEM_VAZIO()]);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState(null);

  // Últimas prescrições manuais: da paciente (ficha) ou as 8 mais recentes (tela Shots).
  useEffect(() => {
    if (!user?.id) return undefined;
    let ativo = true;
    let q = supabase.from('prescricoes_manuais')
      .select('id, paciente_nome, titulo, itens, created_at').eq('nutri_id', user.id)
      .order('created_at', { ascending: false }).limit(fixa ? 5 : 8);
    if (fixa && pacienteId) q = q.eq('paciente_id', pacienteId);
    q.then(({ data, error }) => { if (ativo) setHistorico(error ? [] : (data ?? [])); });
    return () => { ativo = false; };
  }, [user?.id, pacienteId, fixa, versao]);

  const nomePaciente = limparTextoPdf(fixa ? pacienteNome : nome);

  function usarDeNovo(h) {
    setTitulo(h.titulo === 'Prescrição' ? '' : h.titulo);
    setItens((h.itens ?? []).map(i => ({ nome: i.nome ?? '', dose: i.dose ?? '', horario: i.horario ?? '', obs: i.obs ?? '' })));
    if (!fixa) setNome(h.paciente_nome ?? '');
    setErro(null);
  }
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
      // Registro do que foi emitido (melhor esforço: o PDF já saiu).
      const { error: eReg } = await supabase.from('prescricoes_manuais').insert({
        nutri_id: user.id, paciente_id: pacienteId, paciente_nome: nomePaciente,
        telefone: tel?.telefone ?? null, titulo: r.modo.titulo, itens: r.itens,
      });
      if (eReg) setAvisoRegistro('O PDF foi gerado, mas o registro no histórico não foi salvo.');
      else { setAvisoRegistro(null); setVersao(v => v + 1); }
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
        O PDF sai com o nome completo da paciente e com o carimbo e a assinatura da Kelly. Fica registrado no histórico; nada é enviado.
      </div>
      {avisoRegistro && <div style={{ fontSize: 12, color: 'var(--gold-deep, #8a6d3b)', marginBottom: 10 }}>{avisoRegistro}</div>}
      {erro && <div role="alert" style={{ fontSize: 13, color: 'var(--red)', marginBottom: 10 }}>{erro}</div>}
      <button className="btn" onClick={gerar} disabled={gerando}>
        <i className="ti ti-file-text" aria-hidden="true" /> {gerando ? 'Gerando…' : 'Gerar PDF'}
      </button>

      {historico.length > 0 && (
        <div style={{ marginTop: 18, paddingTop: 12, borderTop: '0.5px solid var(--border)' }}>
          <label className="field-label">{fixa ? 'Prescrições manuais anteriores desta paciente' : 'Últimas prescrições manuais'}</label>
          {historico.map(h => (
            <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{h.titulo}{fixa ? '' : ` · ${h.paciente_nome}`}</div>
                <div style={{ fontSize: 11.5, color: 'var(--text3)' }}>
                  {dataBR(h.created_at)} · {(h.itens ?? []).map(i => i.nome).join(', ')}
                </div>
              </div>
              <button type="button" className="btn-outline" style={{ fontSize: 12 }} onClick={() => usarDeNovo(h)}>
                <i className="ti ti-copy" aria-hidden="true" /> Usar de novo
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
