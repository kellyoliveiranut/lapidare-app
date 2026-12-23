import { useState } from 'react';
import {
  brl, dataBR, statusParcela,
  labelFormaPgto, iconFormaPgto, STATUS_PARCELA_INFO,
} from '../lib/utils.js';
import { restanteACombinar } from '../lib/parcelasEntrada.js';
import { useSession } from '../lib/session.jsx';
import { situacaoPromessa } from '../lib/promessaPagamento.js';

/**
 * Lista de vendas com as parcelas expansíveis.
 *
 * Extraída do Financeiro.jsx para ser compartilhada com a aba Financeiro do
 * perfil da paciente. Cuida só da renderização e do estado de expandir/colapsar
 * — quem chama é dono dos dados, do filtro, do estado vazio e das ações.
 *
 * @param vendas            já filtradas e ordenadas pelo chamador
 * @param parcelasPorVenda  mapa { [venda.id]: parcelas[] }
 * @param mostrarPaciente   false dentro do perfil, onde o nome é redundante
 */
export default function ListaVendas({
  vendas,
  parcelasPorVenda,
  mostrarPaciente = true,
  onEditarParcela,
  onEditarVenda,
  onExcluirVenda,
  // Opcional: abre a definição das parcelas do restante a combinar.
  onDefinirRestante,
  // Opcional: cria um lembrete de cobrança para o restante a combinar.
  onLembrarCobranca,
}) {
  // A secretária não exclui (trava no banco): o botão nem aparece, em vez de
  // falhar com "nenhuma linha foi alterada".
  const { secretaria } = useSession();
  const hojeISO = new Date().toLocaleDateString('en-CA');
  const [expandidas, setExpandidas] = useState({});
  const toggleExpand = (id) => setExpandidas(s => ({ ...s, [id]: !s[id] }));

  return vendas.map(v => {
    const ps = parcelasPorVenda[v.id] ?? [];
    const aberta = expandidas[v.id];
    const totalPago = ps.filter(p => p.status === 'pago').reduce((a, p) => a + Number(p.valor), 0);
    const pagas = ps.filter(p => p.status === 'pago').length;
    // Valor da venda que ainda não tem parcela (entrada + "restante a combinar").
    const aCombinar = restanteACombinar(v.valor_total, ps);
    return (
      <div key={v.id} className="card" style={{ padding: 0 }}>
        <div
          onClick={() => toggleExpand(v.id)}
          style={{
            padding: '14px 16px',
            display: 'flex', alignItems: 'center', gap: 12,
            cursor: 'pointer',
            borderBottom: aberta ? '0.5px solid #f5f0e8' : 'none',
          }}>
          <div style={{
            width: 36, height: 36, borderRadius: 9,
            background: 'var(--bg2)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            <i className={`ti ti-${iconFormaPgto(v.forma_pgto)}`} style={{ fontSize: 17 }} aria-hidden="true" />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 500 }}>
              {mostrarPaciente ? `${v.paciente?.nome ?? 'Avulso'} · ${v.servico}` : v.servico}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span>
                {dataBR(v.data_venda)} · {labelFormaPgto(v.forma_pgto)} · {ps.length} parcela{ps.length === 1 ? '' : 's'}
              </span>
              {/* Só o selo positivo. A maioria das vendas antigas está sem nota
                  registrada — um aviso em cada linha afogaria a lista. */}
              {aCombinar > 0 && (
                <span style={{
                  fontSize: 11, padding: '1px 7px', borderRadius: 20, fontWeight: 500,
                  background: '#fff8ec', color: '#7a4b00',
                }}>
                  {brl(aCombinar)} a combinar
                </span>
              )}
              {v.nf_emitida && (
                <span style={{
                  fontSize: 11, padding: '1px 7px', borderRadius: 20, fontWeight: 500,
                  background: 'var(--green-bg)', color: 'var(--green)',
                  display: 'inline-flex', alignItems: 'center', gap: 3,
                }}>
                  <i className="ti ti-file-invoice" style={{ fontSize: 12 }} aria-hidden="true" />
                  NF emitida
                </span>
              )}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{brl(v.valor_total)}</div>
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2 }}>
              {pagas}/{ps.length} · {brl(totalPago)}
            </div>
          </div>
          <i className="ti ti-chevron-right" style={{
            fontSize: 16, color: 'var(--text3)',
            transform: aberta ? 'rotate(90deg)' : 'none', transition: 'transform .2s',
          }} aria-hidden="true" />
        </div>

        {aberta && (
          <div style={{ padding: '4px 16px 10px' }}>
            {ps.length > 0 && (
              <div style={{ fontSize: 11, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px', margin: '4px 0 2px' }}>
                Parcelas (clique pra editar)
              </div>
            )}
            {ps.map((p, i) => {
              const info = STATUS_PARCELA_INFO[statusParcela(p)];
              return (
                <div
                  key={p.id}
                  onClick={() => onEditarParcela(p, v)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '9px 0', fontSize: 13,
                    borderBottom: i === ps.length - 1 ? 'none' : '0.5px solid #f5f0e8',
                    cursor: 'pointer',
                  }}>
                  <div style={{
                    width: 24, height: 24, borderRadius: '50%',
                    background: info.bg, color: info.color,
                    fontSize: 12, fontWeight: 600,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    flexShrink: 0,
                  }}>{p.numero}</div>
                  <div style={{ flex: 1 }}>
                    <div>Venc. {dataBR(p.vencimento)}</div>
                    {p.data_pgto && (
                      <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2 }}>
                        pago em {dataBR(p.data_pgto)}
                      </div>
                    )}
                    {p.obs && (
                      <div style={{ fontSize: 11, color: 'var(--text2)', marginTop: 2, fontStyle: 'italic' }}>"{p.obs}"</div>
                    )}
                  </div>
                  {(() => {
                    const sit = situacaoPromessa(p.obs, p.status, hojeISO);
                    if (!sit) return null;
                    const cor = sit === 'vencida' ? 'var(--red)' : sit === 'hoje' ? 'var(--orange)' : 'var(--text3)';
                    return (
                      <span title="Promessa de pagamento registrada na observação" style={{ fontSize: 11, fontWeight: 600, color: cor }}>
                        <i className="ti ti-hand-finger" aria-hidden="true" /> {sit === 'vencida' ? 'Promessa vencida' : sit === 'hoje' ? 'Promete hoje' : 'Promessa'}
                      </span>
                    );
                  })()}
                  <div style={{ fontWeight: 500 }}>{brl(p.valor)}</div>
                  <span style={{
                    fontSize: 11, padding: '2px 8px', borderRadius: 20,
                    fontWeight: 500, background: info.bg, color: info.color,
                  }}>
                    {info.label}
                  </span>
                </div>
              );
            })}

            {aCombinar > 0 && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                margin: '8px 0 2px', padding: '9px 12px', borderRadius: 8,
                background: '#fff8ec', border: '0.5px solid #e0b36a', fontSize: 13, color: '#7a4b00',
              }}>
                <i className="ti ti-hourglass" style={{ fontSize: 16 }} aria-hidden="true" />
                <div style={{ flex: 1, minWidth: 160 }}>
                  <strong>Restante a combinar: {brl(aCombinar)}</strong>
                  <div style={{ fontSize: 11.5 }}>Ainda sem parcelas. Quando combinar com a paciente, defina aqui.</div>
                </div>
                {onDefinirRestante && (
                  <button
                    onClick={(e) => { e.stopPropagation(); onDefinirRestante(v, ps); }}
                    className="btn" style={{ whiteSpace: 'nowrap' }}>
                    Definir parcelas
                  </button>
                )}
                {onLembrarCobranca && (
                  <button
                    onClick={(e) => { e.stopPropagation(); onLembrarCobranca(v, aCombinar); }}
                    className="btn-outline" style={{ whiteSpace: 'nowrap' }}>
                    <i className="ti ti-bell" aria-hidden="true" /> Lembrar de cobrar
                  </button>
                )}
              </div>
            )}

            {/* Ações da venda inteira */}
            <div style={{
              display: 'flex', gap: 8, marginTop: 12,
              paddingTop: 10, borderTop: '0.5px solid #f5f0e8',
            }}>
              <button
                onClick={(e) => { e.stopPropagation(); onEditarVenda(v); }}
                style={{
                  flex: 1, padding: '8px 12px',
                  background: 'transparent', color: 'var(--text2)',
                  border: '0.5px solid var(--border)', borderRadius: 7,
                  fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-sans)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                }}>
                <i className="ti ti-pencil" aria-hidden="true" /> Editar venda
              </button>
              {!secretaria && <button
                onClick={(e) => { e.stopPropagation(); onExcluirVenda(v); }}
                style={{
                  flex: 1, padding: '8px 12px',
                  background: 'transparent', color: 'var(--red)',
                  border: '0.5px solid var(--red)', borderRadius: 7,
                  fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-sans)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                }}>
                <i className="ti ti-trash" aria-hidden="true" /> Excluir venda
              </button>}
            </div>
          </div>
        )}
      </div>
    );
  });
}
