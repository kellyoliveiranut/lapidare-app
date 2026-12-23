import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase.js';
import { brl, dataLocalISO, normalizarTelefone, telefoneValido } from '../../lib/utils.js';
import { cobrancasDoDia, ROTULO_MOTIVO } from '../../lib/cobrancasDoDia.js';
import { mensagemCobranca } from '../../lib/mensagemCobranca.js';
import { modeloSalvo } from '../../lib/modelosMensagem.js';
import { useSession } from '../../lib/session.jsx';
import { gravar } from '../../lib/gravar.js';
import { aplicarCobradaNaObs, cobradaHoje } from '../../lib/cobrancaFeita.js';

/* ============================================================
   COBRANÇAS DO DIA (cartão na Agenda da secretária)
   Parcelas vencidas, que vencem hoje ou com promessa de pagamento chegando ao
   dia, cada uma com botão "Cobrar" que só ABRE o WhatsApp com a mensagem pronta
   — a secretária confere e envia. Nada é enviado nem marcado automaticamente.
   Parcela com promessa para data futura não aparece (cobrar antes desencontra).
   Se a consulta falhar o cartão simplesmente não aparece.
   ============================================================ */

export default function CobrancasDoDia({ nutriId }) {
  const navigate = useNavigate();
  const { profile } = useSession();
  const [parcelas, setParcelas] = useState([]);
  const [aberto, setAberto] = useState(false);
  const hoje = dataLocalISO(0);

  useEffect(() => {
    if (!nutriId) return undefined;
    let ativo = true;
    supabase.from('parcelas')
      .select('id, numero, valor, vencimento, status, obs, venda:vendas(servico, paciente:pacientes(id, nome, telefone))')
      .eq('nutri_id', nutriId).neq('status', 'pago')
      .or(`vencimento.lte.${hoje},obs.ilike.*Promessa de pagamento*`)
      .order('vencimento', { ascending: true }).limit(200)
      .then(({ data, error }) => { if (ativo) setParcelas(error ? [] : (data ?? [])); });
    return () => { ativo = false; };
  }, [nutriId, hoje]);

  // Quem ainda não foi cobrada hoje vem primeiro; "cobrada hoje" é só uma anotação na parcela.
  const lista = useMemo(() => {
    const l = cobrancasDoDia(parcelas, hoje);
    return [...l.filter(p => !cobradaHoje(p.obs, hoje)), ...l.filter(p => cobradaHoje(p.obs, hoje))];
  }, [parcelas, hoje]);
  const [erro, setErro] = useState(null);
  if (lista.length === 0) return null;
  const feitas = lista.filter(p => cobradaHoje(p.obs, hoje)).length;

  async function marcar(p, feita) {
    setErro(null);
    const obs = aplicarCobradaNaObs(p.obs, feita ? hoje : '') || null;
    const r = await gravar(supabase.from('parcelas').update({ obs }).eq('id', p.id), { rotulo: 'anotar a cobrança' });
    if (!r.ok) { setErro(r.msg); return; }
    setParcelas(prev => prev.map(x => (x.id === p.id ? { ...x, obs } : x)));
  }

  const total = lista.reduce((s, p) => s + Number(p.valor || 0), 0);

  return (
    <div style={{ marginBottom: 16, borderRadius: 12, border: '1px solid var(--gold-deep, #a08456)', background: '#faf5ea', padding: '10px 14px' }}>
      <button type="button" onClick={() => setAberto(v => !v)} aria-expanded={aberto} style={{
        display: 'flex', width: '100%', alignItems: 'center', gap: 8, background: 'none',
        border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left',
      }}>
        <i className="ti ti-cash" style={{ fontSize: 16, color: 'var(--gold-deep, #a08456)' }} aria-hidden="true" />
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--gold-deep, #8a6d3b)' }}>
          {lista.length} cobrança{lista.length === 1 ? '' : 's'} para hoje
        </span>
        <span style={{ fontSize: 11, color: 'var(--text3)' }}>
          {brl(total)} em aberto{feitas > 0 ? ` · ${feitas} já cobrada${feitas === 1 ? '' : 's'} hoje` : ''}
        </span>
        <i className={`ti ti-chevron-${aberto ? 'up' : 'down'}`} style={{ marginLeft: 'auto' }} aria-hidden="true" />
      </button>
      {aberto && (
        <div style={{ marginTop: 8 }}>
          {erro && <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 6 }}>{erro}</div>}
          {lista.map(p => {
            const feita = cobradaHoje(p.obs, hoje);
            const pac = p.venda?.paciente;
            const nome = pac?.nome ?? 'Paciente';
            const texto = encodeURIComponent(mensagemCobranca({
              nome: nome.split(' ')[0], valor: brl(p.valor), vencimento: p.vencimento, promessa: p.promessa,
              modelo: modeloSalvo(profile?.mensagens_modelos, 'cobranca'),
            }));
            const tem = telefoneValido(pac?.telefone);
            const href = tem ? `https://wa.me/${normalizarTelefone(pac.telefone)}?text=${texto}` : null;
            return (
              <div key={p.id} style={{
                display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                padding: '8px 0', borderTop: '0.5px solid var(--border)', opacity: feita ? 0.6 : 1,
              }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{nome}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text3)' }}>
                    {ROTULO_MOTIVO[p.motivo]} · {brl(p.valor)} · parcela {p.numero}
                    {p.venda?.servico ? ` · ${p.venda.servico}` : ''}
                    {p.vencimento ? ` · venc. ${p.vencimento.split('-').reverse().slice(0, 2).join('/')}` : ''}
                  </div>
                </div>
                {href ? (
                  <a className="btn-outline" style={{ fontSize: 12, color: '#25D366', textDecoration: 'none' }}
                    href={href} target="_blank" rel="noreferrer"
                    title="Abre o WhatsApp com a mensagem de cobrança pronta (você confere e envia)">
                    <i className="ti ti-brand-whatsapp" aria-hidden="true" /> Cobrar
                  </a>
                ) : (
                  <span style={{ fontSize: 11.5, color: 'var(--red)' }}>Sem telefone válido</span>
                )}
                {feita ? (
                  <button className="btn-outline" style={{ fontSize: 12 }} title="Tirar a anotação de cobrada hoje"
                    onClick={() => marcar(p, false)}>
                    <i className="ti ti-check" aria-hidden="true" /> Cobrada hoje · desfazer
                  </button>
                ) : (
                  <button className="btn-outline" style={{ fontSize: 12 }} title="Anota na parcela que ela já foi cobrada hoje (não envia nada)"
                    onClick={() => marcar(p, true)}>
                    <i className="ti ti-check" aria-hidden="true" /> Já cobrei
                  </button>
                )}
                <button className="btn-outline" style={{ fontSize: 12 }} title="Abrir a venda no Financeiro (marcar pago ou combinar nova data)"
                  onClick={() => navigate('/nutri/financeiro')}>
                  <i className="ti ti-receipt" aria-hidden="true" /> Financeiro
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
