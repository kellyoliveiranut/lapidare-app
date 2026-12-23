import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import DateInput from './DateInput.jsx';
import ModalShell from './ModalShell.jsx';
import {
  brl, valorBR, dataBR, dataLocalISO, isoLocalDeData,
  gerarParcelas, distribuirTaxa, taxaSugerida, maxParcelas, clampParcelas,
  MAX_PARCELAS_ESSENTIA, FORMAS_PGTO_LIST, FORMAS_COM_TAXA, STATUS_PARCELA_INFO,
} from '../lib/utils.js';
import { criarVendaComParcelas } from '../lib/vendas.js';
import { gerarParcelasComEntrada, validarEntrada, restanteACombinar, dividirEmParcelas, taxasPorLinha } from '../lib/parcelasEntrada.js';
import { gravar } from '../lib/gravar.js';
import { useSession } from '../lib/session.jsx';
import { extrairPromessa, aplicarPromessaNaObs, textoLembretePromessa } from '../lib/promessaPagamento.js';

import { confirmar as confirmarJanela } from '../lib/dialogos.js';
/* ============================================================
   NOVA VENDA — modal

   `pacienteFixo` ({ id, nome, tipo_plano }) é para quando o modal abre de
   dentro do perfil de uma paciente: o seletor vira texto estático e a venda já
   nasce atribuída a ela. Sem a prop, mantém o seletor completo do Financeiro.

   O tipo_plano entra pelas duas portas — no pacienteFixo, ou em cada item de
   `pacientes` — porque o teto de parcelas no cartão depende dele.
   ============================================================ */
export function NovaVendaModal({ pacientes = [], servicos, nutriId, pacienteFixo, valorInicial = null, servicoInicial = '', onClose, onSaved }) {
  const hoje = dataLocalISO();
  const [pacienteId, setPacienteId] = useState(pacienteFixo?.id ?? '');
  const [servicoId, setServicoId] = useState('');  // '' = manual/custom
  const [servico, setServico] = useState(servicoInicial ?? '');
  // `valorInicial` (ex.: valor do contrato) pré-preenche, mas segue editável.
  const [valor, setValor] = useState(valorInicial > 0 ? String(valorInicial).replace('.', ',') : '');
  const [data, setData] = useState(hoje);
  const [forma, setForma] = useState('pix');
  const [nParcelas, setNParcelas] = useState(3);
  // Entrada + restante (só Pix/dinheiro): a entrada entra paga na data da venda
  // e o restante vira N parcelas mensais, ou fica a combinar (0).
  const [comEntrada, setComEntrada] = useState(false);
  const [entrada, setEntrada] = useState('');
  const [nRestante, setNRestante] = useState(0);
  // Como a entrada foi paga quando o restante vai no cartão (no Pix/dinheiro é a própria forma).
  const [formaEntrada, setFormaEntrada] = useState('dinheiro');
  const [obs, setObs] = useState('');
  // Lembrete de emitir a nota fiscal desta venda (aparece no aviso da Agenda).
  const [nfLembrar, setNfLembrar] = useState(true);
  const [taxa, setTaxa] = useState('');
  // false = o campo segue a sugestao dos percentuais; true = a nutri
  // digitou, e o que ela digitou manda.
  const [taxaEditada, setTaxaEditada] = useState(false);
  // null = segue o perfil (nutris.maquininha_antecipa); true/false = a nutri
  // discordou nesta venda. Estado de três valores, e não um boolean com
  // useEffect, porque `profile` chega assíncrono: um boolean inicializado no
  // primeiro render nasceria com o default e nunca veria o valor real.
  const [antecipadoManual, setAntecipadoManual] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);

  // Ao escolher um serviço do catálogo, popula nome e valor automaticamente
  function escolherServico(id) {
    setServicoId(id);
    if (!id) {
      // modo "outro" — limpa para a nutri preencher manualmente
      setServico('');
      setValor('');
      return;
    }
    const s = servicos.find(x => x.id === id);
    if (s) {
      setServico(s.nome);
      setValor(String(s.ticket).replace('.', ','));
    }
  }

  const valorNum = valorBR(valor);
  const comTaxa = FORMAS_COM_TAXA.includes(forma);

  // Um valor só para o plano, venha o modal do perfil (pacienteFixo) ou do
  // Financeiro (seletor). Sem paciente — venda avulsa — fica undefined, e o
  // teto cai no padrão de 12.
  const planoPaciente = pacienteFixo
    ? pacienteFixo.tipo_plano
    : pacientes.find(p => p.id === pacienteId)?.tipo_plano;
  const maxN = maxParcelas(forma, planoPaciente);

  // Número de parcelas EFETIVO, extraído porque agora dois cálculos dependem
  // dele: gerarParcelas e a sugestão de taxa. Antes vivia embutido no memo,
  // e duplicá-lo faria a taxa sugerida ser de um parcelamento e as parcelas
  // de outro.
  const nEfetivo = ['pix', 'dinheiro', 'parcelado'].includes(forma) ? nParcelas : 1;

  // Com entrada, só o RESTANTE passa pela maquininha: a taxa (sugerida e digitada)
  // vale para ele, e sem restante no cartão (a combinar) não há taxa nenhuma.
  const entradaNum = valorBR(entrada);
  const entradaAtiva = comEntrada;
  const restanteCartao = entradaAtiva ? Math.max(valorNum - entradaNum, 0) : valorNum;
  const comTaxaEfetiva = comTaxa && !(entradaAtiva && nRestante === 0);
  const nTaxa = entradaAtiva ? Math.max(nRestante, 1) : nEfetivo;

  // A taxa vem SUGERIDA dos percentuais que a nutri configurou no Financeiro,
  // e vira manual assim que ela digita. Enquanto for automática, acompanha
  // valor, forma e número de parcelas; depois de editada, para de se mexer —
  // senão trocar de 3x para 6x apagaria o número copiado do extrato.
  const { profile } = useSession();
  const sugestao = useMemo(
    () => taxaSugerida(profile, forma, restanteCartao, nTaxa),
    [profile, forma, restanteCartao, nTaxa],
  );
  const taxaMostrada = taxaEditada
    ? taxa
    : (sugestao.valor ? String(sugestao.valor).replace('.', ',') : '');
  const taxaNum = taxaEditada
    ? valorBR(taxa)
    : sugestao.valor;

  // O `?? true` cobre os dois buracos de uma vez: o perfil ainda não chegou,
  // ou a coluna ainda não foi criada no banco. Nos dois casos cai no mesmo
  // valor do default da migration, então a janela entre migration e deploy
  // não muda comportamento.
  const antecipadoPerfil = profile?.maquininha_antecipa ?? true;
  // `comTaxa` no E porque só cartão passa por maquininha: em pix/dinheiro o
  // conceito não existe e a flag não pode vazar para o que é gravado.
  const antecipado = comTaxaEfetiva && (antecipadoManual ?? antecipadoPerfil);

  // Trocar de paciente pode trocar o teto: sair de uma Avulsa em 12x para uma
  // Essentia tem que puxar o número de parcelas de volta para 10.
  function escolherPaciente(id) {
    setPacienteId(id);
    const plano = pacientes.find(p => p.id === id)?.tipo_plano;
    setNParcelas(n => clampParcelas(n, forma, plano));
  }

  function escolherForma(f) {
    setForma(f);
    setNRestante(0);
    if (f === 'pix' || f === 'dinheiro') setNParcelas(1);
    // clampParcelas cuida do piso (2) e do teto: 12x escolhido no Pix não pode
    // sobreviver à troca para Parcelado numa Essentia, onde o select só vai a 10.
    else if (f === 'parcelado') setNParcelas(n => clampParcelas(n, f, planoPaciente));
    // Sem isto, uma taxa digitada para cartão sobreviveria à troca para Pix e
    // seria gravada numa venda que não tem taxa nenhuma.
    if (!FORMAS_COM_TAXA.includes(f)) setTaxa('');
    // Trocar de forma devolve o campo ao automático: a taxa de um crédito à
    // vista não tem por que sobreviver a uma venda que virou parcelada.
    setTaxaEditada(false);
    // Idem para o antecipado: desmarcar no crédito à vista não pode continuar
    // valendo depois de a venda virar parcelada — volta a seguir o perfil.
    setAntecipadoManual(null);
  }

  const erroEntrada = entradaAtiva ? validarEntrada({ valorTotal: valorNum, entrada: entradaNum, nRestante, forma }) : null;
  const parcelasPreview = useMemo(() => {
    if (!valorNum || !data) return [];
    if (entradaAtiva) {
      return gerarParcelasComEntrada({ valorTotal: valorNum, entrada: entradaNum, dataVenda: data, nRestante, forma, formaEntrada, antecipado });
    }
    return gerarParcelas({
      forma_pgto: forma,
      valor_total: valorNum,
      data_venda: data,
      n_parcelas: nEfetivo,
      antecipado,
    });
  }, [forma, valorNum, data, nEfetivo, antecipado, entradaAtiva, entradaNum, nRestante, formaEntrada]);

  // Mesma função que criarVendaComParcelas usa para gravar. O que a nutri
  // confere aqui é, centavo a centavo, o que vai para o banco.
  const taxaPreviewNum = comTaxaEfetiva ? taxaNum : 0;
  const taxasPreview = useMemo(
    () => (entradaAtiva ? taxasPorLinha(taxaPreviewNum, parcelasPreview) : distribuirTaxa(taxaPreviewNum, parcelasPreview)),
    [taxaPreviewNum, parcelasPreview, entradaAtiva],
  );

  async function salvar() {
    setErro(null);
    if (!servico.trim()) return setErro('Informe o serviço.');
    if (!valorNum) return setErro('Informe um valor válido.');
    if (!data) return setErro('Informe a data da venda.');
    if (erroEntrada) return setErro(erroEntrada);
    // O banco recusa taxa > valor da parcela (parcelas_taxa_menor_que_valor).
    // Barrar aqui dá uma frase em português em vez de erro de constraint.
    if (comTaxaEfetiva && taxaNum >= restanteCartao) {
      return setErro('A taxa não pode ser maior ou igual ao valor passado no cartão.');
    }

    setBusy(true);
    const { error } = await criarVendaComParcelas(supabase, {
      nutriId,
      pacienteId,
      servicoId,
      servico,
      valorTotal: valorNum,
      forma,
      dataVenda: data,
      nParcelas,
      obs,
      taxaTotal: comTaxaEfetiva ? taxaNum : 0,
      antecipado,
      nfLembrar,
      entrada: entradaAtiva ? { valor: entradaNum, nRestante, formaEntrada } : null,
    });
    setBusy(false);
    if (error) return setErro(error);
    onSaved();
  }

  return (
    <ModalShell title="Nova venda" subtitle="Registre a venda e o parcelamento" onClose={onClose}>
      <label className="form-lbl">Paciente</label>
      {pacienteFixo ? (
        <div style={{
          background: 'var(--bg2)', borderRadius: 7, padding: '9px 12px',
          fontSize: 14, color: 'var(--text2)', marginBottom: 10,
          display: 'flex', alignItems: 'center', gap: 7,
        }}>
          <i className="ti ti-user" style={{ fontSize: 15, color: 'var(--text3)' }} aria-hidden="true"></i>
          {pacienteFixo.nome}
        </div>
      ) : (
        <select value={pacienteId} onChange={e => escolherPaciente(e.target.value)}>
          <option value="">— Avulso / não atribuir —</option>
          {pacientes.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
      )}

      <label className="form-lbl">Serviço</label>
      {servicos.length > 0 ? (
        <select value={servicoId} onChange={e => escolherServico(e.target.value)}>
          <option value="">— Outro (digitar manualmente) —</option>
          {servicos.map(s => (
            <option key={s.id} value={s.id}>{s.nome} · {brl(s.ticket)}</option>
          ))}
        </select>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 6 }}>
          Cadastre serviços em <strong>Meus serviços</strong> para selecionar com 1 clique.
        </div>
      )}
      {(!servicoId || servicos.length === 0) && (
        <input value={servico} onChange={e => setServico(e.target.value)}
          placeholder="Ex: Acompanhamento trimestral"
          style={{ marginTop: 6 }} />
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label className="form-lbl">Valor total (R$)</label>
          <input inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)}
            placeholder="0,00" />
          {servicoId && (
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
              Pode ajustar se houve desconto ou upgrade
            </div>
          )}
        </div>
        <div>
          <label className="form-lbl">Data da venda</label>
          <DateInput value={data} onChange={e => setData(e.target.value)} />
        </div>
      </div>

      <label className="form-lbl">Forma de pagamento</label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 8 }}>
        {FORMAS_PGTO_LIST.map(f => {
          const ativo = forma === f.id;
          return (
            <button key={f.id} type="button"
              onClick={() => escolherForma(f.id)}
              style={{
                border: ativo ? 'none' : '0.5px solid var(--border)',
                background: ativo ? 'var(--dark)' : 'var(--white)',
                color: ativo ? 'var(--white)' : 'var(--text2)',
                borderRadius: 7, padding: '9px 12px',
                fontSize: 13, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 7,
                fontFamily: 'var(--font-sans)',
              }}>
              <i className={`ti ti-${f.icon}`} style={{ fontSize: 16 }} aria-hidden="true"></i>
              {f.label}
            </button>
          );
        })}
      </div>

      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: 13, color: 'var(--text2)', margin: '4px 0 10px' }}>
        <input type="checkbox" checked={comEntrada} onChange={e => setComEntrada(e.target.checked)} style={{ marginTop: 2 }} />
        <span>
          Com entrada
          <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text3)' }}>
            Entrada paga agora + o restante {comTaxa ? 'no cartão' : 'em parcelas'} ou a combinar
          </span>
        </span>
      </label>

      {entradaAtiva && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div>
              <label className="form-lbl">Entrada (R$)</label>
              <input inputMode="decimal" value={entrada} onChange={e => setEntrada(e.target.value)} placeholder="0,00" />
            </div>
            <div>
              <label className="form-lbl">Restante</label>
              <select value={nRestante} onChange={e => setNRestante(Number(e.target.value))}>
                <option value={0}>A combinar com a paciente</option>
                {forma === 'credito1x' && <option value={1}>1x no crédito</option>}
                {forma === 'parcelado' && Array.from({ length: maxN - 1 }, (_, i) => i + 2).map(n => (
                  <option key={n} value={n}>{n}x no cartão</option>
                ))}
                {(forma === 'pix' || forma === 'dinheiro') && Array.from({ length: 12 }, (_, i) => i + 1).map(n => (
                  <option key={n} value={n}>{n}x (venc. mensais)</option>
                ))}
              </select>
            </div>
          </div>
          {comTaxa && (
            <div style={{ marginTop: 8 }}>
              <label className="form-lbl">Entrada paga em</label>
              <select value={formaEntrada} onChange={e => setFormaEntrada(e.target.value)}>
                <option value="dinheiro">Dinheiro</option>
                <option value="pix">Pix</option>
              </select>
            </div>
          )}
        </>
      )}

      {erroEntrada && entradaNum > 0 && (
        <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 4 }}>{erroEntrada}</div>
      )}

      {!entradaAtiva && ['pix', 'dinheiro', 'parcelado'].includes(forma) && (
        <>
          <label className="form-lbl">Número de parcelas</label>
          <select value={nParcelas} onChange={e => setNParcelas(Number(e.target.value))}>
            {(forma === 'pix' || forma === 'dinheiro') && (
              <option value={1}>1x — à vista (entra como recebido)</option>
            )}
            {Array.from({ length: maxN - 1 }, (_, i) => i + 2).map(n => (
              <option key={n} value={n}>{n}x (venc. mensais)</option>
            ))}
          </select>
          {maxN === MAX_PARCELAS_ESSENTIA && (
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
              Essentia: o contrato prevê até {MAX_PARCELAS_ESSENTIA}x no cartão
            </div>
          )}
        </>
      )}

      {comTaxa && (
        <>
          <label className="form-lbl">Taxa da maquininha (R$, total da venda)</label>
          <input inputMode="decimal" value={taxaMostrada}
            onChange={e => { setTaxa(e.target.value); setTaxaEditada(true); }}
            placeholder="Ex: 500,00 — o que a maquininha desconta no total" />
          {sugestao.valor > 0 && (
            <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: -4, marginBottom: 8 }}>
              sugerido: {brl(sugestao.valor)} ({sugestao.pct.toFixed(2).replace('.', ',')}%)
              {taxaEditada && (
                <button type="button" onClick={() => { setTaxaEditada(false); setTaxa(''); }}
                  style={{ marginLeft: 8, background: 'none', border: 'none', padding: 0,
                           color: 'var(--gold-deep, #a08456)', fontSize: 12, cursor: 'pointer',
                           textDecoration: 'underline', fontFamily: 'var(--font-sans)' }}>
                  recalcular
                </button>
              )}
            </div>
          )}

          {/* O padrão vem do perfil (Financeiro › Taxas da maquininha) e a
              venda pode discordar — uma máquina emprestada, um cartão que a
              paciente passou em outro lugar. */}
          <label style={{
            display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer',
            fontSize: 13, color: 'var(--text2)', marginTop: 4, marginBottom: 8,
          }}>
            <input type="checkbox" checked={antecipado}
              onChange={e => setAntecipadoManual(e.target.checked)}
              style={{ marginTop: 2 }} />
            <span>
              Recebimento antecipado pela maquininha
              <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text3)' }}>
                A maquininha deposita o total agora, mesmo parcelado para a paciente
              </span>
            </span>
          </label>
        </>
      )}

      {parcelasPreview.length > 0 && (
        <div style={{
          background: 'var(--bg2)', borderRadius: 6, padding: '8px 10px',
          marginTop: 10, fontSize: 13, color: 'var(--text2)',
        }}>
          <div style={{ fontWeight: 500, marginBottom: 4 }}>Preview:</div>
          {entradaAtiva ? (
            <>
              <div>Entrada de {brl(parcelasPreview[0].valor)} — paga {data === hoje ? 'hoje' : `em ${dataBR(data)}`}</div>
              {parcelasPreview.length > 1 ? (
                <div>
                  {parcelasPreview.length - 1}x de {brl(parcelasPreview[1].valor)}
                  {parcelasPreview[1].valor !== parcelasPreview[parcelasPreview.length - 1].valor ? ` (última ${brl(parcelasPreview[parcelasPreview.length - 1].valor)})` : ''}
                  {' '}— primeira {dataBR(parcelasPreview[1].vencimento)} / última {dataBR(parcelasPreview[parcelasPreview.length - 1].vencimento)}
                </div>
              ) : (
                <div>Restante a combinar: {brl(valorNum - entradaNum)} (sem parcelas por enquanto)</div>
              )}
            </>
          ) : parcelasPreview.length === 1
            ? `1 parcela única de ${brl(parcelasPreview[0].valor)} no dia ${dataBR(parcelasPreview[0].vencimento)}`
            : `${parcelasPreview.length}x de ${brl(parcelasPreview[0].valor)}${parcelasPreview[0].valor !== parcelasPreview[parcelasPreview.length-1].valor ? ` (última ${brl(parcelasPreview[parcelasPreview.length-1].valor)})` : ''} — primeira ${dataBR(parcelasPreview[0].vencimento)} / última ${dataBR(parcelasPreview[parcelasPreview.length-1].vencimento)}`
          }

          {/* A consequência do checkbox, dita antes de salvar: as datas acima
              seguem sendo o que a paciente paga ao cartão, mas o dinheiro
              entra de uma vez. Sem esta linha, o preview mostraria vencimentos
              escalonados e nada denunciaria que tudo já nasce recebido. */}
          {antecipado && (
            <div style={{ marginTop: 5, color: 'var(--green)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 5 }}>
              <i className="ti ti-check" style={{ fontSize: 14 }} aria-hidden="true"></i>
              {parcelasPreview.length === 1
                ? `A parcela já entra como recebida ${data === hoje ? 'hoje' : `em ${dataBR(data)}`}`
                : `As ${parcelasPreview.length} já entram como recebidas ${data === hoje ? 'hoje' : `em ${dataBR(data)}`}`}
            </div>
          )}

          {/* Três colunas só quando há taxa. Sem taxa, o resumo de uma linha
              acima já diz tudo e a tabela seria ruído. */}
          {taxaNum > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8, fontSize: 12.5 }}>
              <thead>
                <tr style={{ color: 'var(--text3)', textAlign: 'right' }}>
                  <th style={{ textAlign: 'left', fontWeight: 500, padding: '3px 0' }}>#</th>
                  <th style={{ fontWeight: 500, padding: '3px 0' }}>Bruto</th>
                  <th style={{ fontWeight: 500, padding: '3px 0' }}>Taxa</th>
                  <th style={{ fontWeight: 500, padding: '3px 0' }}>Líquido</th>
                </tr>
              </thead>
              <tbody>
                {parcelasPreview.map((p, i) => (
                  <tr key={p.numero} style={{ textAlign: 'right' }}>
                    <td style={{ textAlign: 'left', padding: '2px 0' }}>{p.numero}</td>
                    <td style={{ padding: '2px 0' }}>{brl(p.valor)}</td>
                    <td style={{ padding: '2px 0', color: 'var(--red)' }}>−{brl(taxasPreview[i] ?? 0)}</td>
                    <td style={{ padding: '2px 0', fontWeight: 600 }}>{brl(p.valor - (taxasPreview[i] ?? 0))}</td>
                  </tr>
                ))}
                <tr style={{ textAlign: 'right', borderTop: '0.5px solid var(--border)' }}>
                  <td style={{ textAlign: 'left', padding: '4px 0', fontWeight: 600 }}>Total</td>
                  <td style={{ padding: '4px 0' }}>{brl(valorNum)}</td>
                  <td style={{ padding: '4px 0', color: 'var(--red)' }}>−{brl(taxaNum)}</td>
                  <td style={{ padding: '4px 0', fontWeight: 700 }}>{brl(valorNum - taxaNum)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

      <label className="form-lbl">Observação (opcional)</label>
      <textarea rows="2" value={obs} onChange={e => setObs(e.target.value)}
        placeholder="Ex: paciente adiantou 1 mês, desconto dado..." style={{ resize: 'none' }} />

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 10, fontSize: 13 }}>
        <input type="checkbox" checked={nfLembrar} onChange={e => setNfLembrar(e.target.checked)} />
        Lembrar de emitir a nota fiscal desta venda
      </label>

      {erro && (
        <div style={{
          background: 'var(--red-bg)', color: 'var(--red)',
          padding: '6px 10px', borderRadius: 6, fontSize: 13, marginTop: 10,
        }}>{erro}</div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
          Cancelar
        </button>
        <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={salvar} disabled={busy}>
          <i className="ti ti-check" aria-hidden="true"></i> {busy ? '...' : 'Registrar venda'}
        </button>
      </div>
    </ModalShell>
  );
}

/* ============================================================
   EDITAR PARCELA — modal

   `pacienteNome` é fallback para quando a venda vem sem o join de paciente
   (caso da aba do perfil, onde a paciente é conhecida pelo contexto).
   ============================================================ */
export function EditarParcelaModal({ parcela, venda, pacienteNome, onClose, onSaved }) {
  const { secretaria, user } = useSession();
  const [status, setStatus] = useState(parcela.status);
  const [dataPgto, setDataPgto] = useState(parcela.data_pgto ?? dataLocalISO());
  const [valor, setValor] = useState(String(parcela.valor));
  const [taxaCartao, setTaxaCartao] = useState(String(parcela.taxa_cartao ?? 0));
  const promessaInicial = extrairPromessa(parcela.obs) ?? '';
  const [promessa, setPromessa] = useState(promessaInicial);
  // A observação mostrada no campo não repete a promessa: ela tem campo próprio
  // e é recolocada no texto ao salvar.
  const [obs, setObs] = useState(aplicarPromessaNaObs(parcela.obs ?? '', ''));
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);

  const valorEditNum = valorBR(valor) || Number(parcela.valor);
  const taxaNum = valorBR(taxaCartao);

  async function salvar() {
    setErro(null);
    // Mesmo check do banco, em português. Sem ele o erro chega como violação
    // de constraint, que não diz nada para quem está digitando.
    if (taxaNum > valorEditNum) {
      return setErro('A taxa não pode ser maior que o valor da parcela.');
    }
    setBusy(true);
    const r = await gravar(supabase
      .from('parcelas')
      .update({
        status,
        data_pgto: status === 'pago' ? dataPgto : null,
        valor: valorBR(valor) || parcela.valor,
        taxa_cartao: taxaNum,
        obs: aplicarPromessaNaObs(obs.trim(), status === 'pago' ? '' : promessa) || null,
      })
      .eq('id', parcela.id), { rotulo: 'salvar a parcela' });
    if (!r.ok) { setBusy(false); return setErro(r.msg); }
    // Promessa nova ou com data trocada: cria a tarefa do dia, que aparece na
    // Visão geral. Se a tarefa falhar, a parcela já está salva e o aviso diz isso.
    if (status !== 'pago' && promessa && promessa !== promessaInicial && user?.id) {
      const { error } = await supabase.from('lembretes_nutri').insert({
        nutri_id: user.id, data: promessa,
        texto: textoLembretePromessa({
          pacienteNome: venda.paciente?.nome ?? pacienteNome,
          valor: brl(valorEditNum), numero: parcela.numero, servico: venda.servico,
        }),
      });
      if (error) {
        setBusy(false);
        return setErro('A parcela foi salva, mas não consegui criar o lembrete do dia da promessa: ' + error.message);
      }
    }
    setBusy(false);
    onSaved();
  }

  async function excluirParcela() {
    if (!(await confirmarJanela('Excluir esta parcela?'))) return;
    setBusy(true);
    const r = await gravar(supabase.from('parcelas').delete().eq('id', parcela.id),
      { rotulo: 'excluir a parcela' });
    setBusy(false);
    if (!r.ok) return setErro(r.msg);
    onSaved();
  }

  return (
    <ModalShell
      title="Editar parcela"
      subtitle={`Parcela ${parcela.numero} · ${venda.paciente?.nome ?? pacienteNome ?? 'Avulso'} · ${venda.servico}`}
      onClose={onClose}>
      <label className="form-lbl">Status</label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginBottom: 10 }}>
        {['pago', 'pendente', 'atrasado'].map(s => {
          const info = STATUS_PARCELA_INFO[s];
          const ativo = status === s;
          return (
            <button key={s} type="button" onClick={() => setStatus(s)}
              style={{
                border: ativo ? 'none' : '0.5px solid var(--border)',
                background: ativo ? 'var(--dark)' : 'var(--white)',
                color: ativo ? 'var(--white)' : 'var(--text2)',
                borderRadius: 7, padding: '8px 10px', fontSize: 13, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
                fontFamily: 'var(--font-sans)',
              }}>
              <i className={`ti ti-${info.icon}`} style={{ fontSize: 15 }} aria-hidden="true"></i>
              {info.label}
            </button>
          );
        })}
      </div>

      {status === 'pago' && (
        <>
          <label className="form-lbl">Data de pagamento</label>
          <DateInput value={dataPgto} onChange={e => setDataPgto(e.target.value)} />
        </>
      )}

      <label className="form-lbl">Valor recebido (R$)</label>
      <input inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)}
        placeholder="Pode diferir se adiantou ou pagou parcial" />

      {/* Editável parcela a parcela porque a maquininha desconta valores
          ligeiramente diferentes em cada repasse, e é assim que chega no
          extrato. A distribuição feita na criação é só o ponto de partida. */}
      <label className="form-lbl">Taxa da maquininha (R$)</label>
      <input inputMode="decimal" value={taxaCartao} onChange={e => setTaxaCartao(e.target.value)}
        placeholder="Quanto a maquininha ficou neste repasse" />
      <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: -4, marginBottom: 8 }}>
        Líquido desta parcela: <strong>{brl(valorEditNum - taxaNum)}</strong>
      </div>

      {status !== 'pago' && (
        <>
          <label className="form-lbl">Prometeu pagar em (opcional)</label>
          <DateInput value={promessa} onChange={e => setPromessa(e.target.value)} />
          <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 4, marginBottom: 8 }}>
            {promessa
              ? 'Ao salvar, cria uma tarefa para esse dia na Visão geral: "Cobrar ... prometeu pagar hoje".'
              : 'Se a paciente combinou uma data, informe aqui: o Essentia avisa no dia.'}
            {promessa && (
              <button type="button" onClick={() => setPromessa('')}
                style={{ marginLeft: 8, background: 'none', border: 'none', color: 'var(--red)', cursor: 'pointer', fontSize: 12, padding: 0 }}>
                Tirar promessa
              </button>
            )}
          </div>
        </>
      )}

      <label className="form-lbl">Observação</label>
      <input value={obs} onChange={e => setObs(e.target.value)}
        placeholder="Ex: adiantou 1 mês, pagou parcial..." />

      {erro && (
        <div style={{
          background: 'var(--red-bg)', color: 'var(--red)',
          padding: '6px 10px', borderRadius: 6, fontSize: 13, marginTop: 10,
        }}>{erro}</div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
          Cancelar
        </button>
        <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={salvar} disabled={busy}>
          <i className="ti ti-check" aria-hidden="true"></i> {busy ? '...' : 'Salvar'}
        </button>
      </div>

      {!secretaria && <button onClick={excluirParcela} disabled={busy}
        style={{
          marginTop: 12, width: '100%', padding: '8px 14px',
          background: 'transparent', color: 'var(--red)',
          border: '0.5px solid var(--red)', borderRadius: 6,
          fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-sans)',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
        }}>
        <i className="ti ti-trash" aria-hidden="true"></i> Excluir esta parcela
      </button>}
    </ModalShell>
  );
}

/* ============================================================
   EDITAR VENDA — modal
   Edita só os dados "leves" da venda (paciente, serviço, data, obs).
   Pra mudar valor/forma de pagamento, é mais seguro excluir e recriar
   — assim as parcelas são regeradas corretamente.

   `pacienteFixo` esconde o seletor de paciente (aba do perfil), do mesmo
   jeito que no modal de nova venda.
   ============================================================ */
export function EditarVendaModal({ venda, parcelas = [], pacientes = [], pacienteFixo, onClose, onSaved }) {
  const somaParcelas = parcelas.reduce((a, p) => a + Math.round(Number(p.valor) * 100), 0) / 100;
  const [valorTotal, setValorTotal] = useState(String(venda.valor_total ?? '').replace('.', ','));
  const [pacienteId, setPacienteId] = useState(venda.paciente_id ?? '');
  const [servico, setServico] = useState(venda.servico ?? '');
  const [data, setData] = useState(venda.data_venda ?? '');
  const [obs, setObs] = useState(venda.obs ?? '');
  const [nfEmitida, setNfEmitida] = useState(!!venda.nf_emitida);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);

  async function salvar() {
    setErro(null);
    if (!servico.trim()) return setErro('Informe o serviço.');
    if (!data) return setErro('Informe a data da venda.');
    const novoTotal = valorBR(valorTotal);
    if (!(novoTotal > 0)) return setErro('Informe um valor total válido.');
    if (Math.round(novoTotal * 100) < Math.round(somaParcelas * 100)) {
      return setErro(`As parcelas lançadas somam ${brl(somaParcelas)}, mais que o valor total informado. Ajuste as parcelas primeiro (clique nelas na lista).`);
    }

    setBusy(true);
    const r = await gravar(supabase
      .from('vendas')
      .update({
        valor_total: novoTotal,
        paciente_id: pacienteId || null,
        servico: servico.trim(),
        data_venda: data,
        obs: obs.trim() || null,
        nf_emitida: nfEmitida,
      })
      .eq('id', venda.id), { rotulo: 'salvar a venda' });
    setBusy(false);
    if (!r.ok) return setErro(r.msg);
    onSaved();
  }

  return (
    <ModalShell title="Editar venda" subtitle="Ajuste os dados desta venda" onClose={onClose}>
      {!pacienteFixo && (
        <>
          <label className="form-lbl">Paciente</label>
          <select value={pacienteId} onChange={e => setPacienteId(e.target.value)}>
            <option value="">— Avulso / não atribuir —</option>
            {pacientes.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </>
      )}

      <label className="form-lbl">Serviço</label>
      <input value={servico} onChange={e => setServico(e.target.value)}
        placeholder="Ex: Acompanhamento trimestral" />

      <label className="form-lbl">Valor total (R$)</label>
      <input inputMode="decimal" value={valorTotal} onChange={e => setValorTotal(e.target.value)} />
      {parcelas.length > 0 && (
        <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 3 }}>
          Parcelas lançadas: {brl(somaParcelas)}. O que passar disso fica como "restante a combinar".
        </div>
      )}

      <label className="form-lbl">Data da venda</label>
      <DateInput value={data} onChange={e => setData(e.target.value)} />

      <label className="form-lbl">Observação</label>
      <textarea rows="2" value={obs} onChange={e => setObs(e.target.value)}
        placeholder="Ex: desconto dado, condição especial..."
        style={{ resize: 'none' }} />

      {/* A emissão acontece fora da app — aqui é só o registro de que já saiu.
          Nota é do serviço vendido, não de cada parcela: 6x geram uma nota. */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13, cursor: 'pointer' }}>
        <input type="checkbox" checked={nfEmitida}
          onChange={e => setNfEmitida(e.target.checked)} />
        Nota fiscal emitida
      </label>

      <div style={{
        background: 'var(--bg2)', borderRadius: 7, padding: '10px 12px',
        marginTop: 12, fontSize: 12, color: 'var(--text2)', lineHeight: 1.5,
      }}>
        <strong>O valor total pode ser corrigido aqui</strong>, mas as parcelas
        não mudam: a diferença vira "restante a combinar", e você define as
        parcelas depois. Pra ajustar o valor de uma parcela específica, clique
        nela na lista. Pra mudar a forma de pagamento, é preciso excluir a venda
        e criar outra (só a Dra. consegue excluir).
      </div>

      {erro && (
        <div style={{
          background: 'var(--red-bg)', color: 'var(--red)',
          padding: '6px 10px', borderRadius: 6, fontSize: 13, marginTop: 10,
        }}>{erro}</div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
          Cancelar
        </button>
        <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={salvar} disabled={busy}>
          <i className="ti ti-check" aria-hidden="true"></i> {busy ? '...' : 'Salvar'}
        </button>
      </div>
    </ModalShell>
  );
}


/* ============================================================
   DEFINIR O RESTANTE — modal

   Venda com "restante a combinar" (o valor total é maior que a soma das
   parcelas): quando a Kelly combina com a paciente, as parcelas do restante
   entram aqui. O valor a dividir é sempre a diferença que falta; a conta fecha
   sozinha e o "a combinar" some da venda.
   ============================================================ */
export function DefinirRestanteModal({ venda, parcelas = [], nutriId, onClose, onSaved }) {
  const restante = restanteACombinar(venda.valor_total, parcelas);
  const [n, setN] = useState(1);
  const proximoMes = (() => { const d = new Date(); d.setMonth(d.getMonth() + 1); return isoLocalDeData(d); })();
  const [primeiro, setPrimeiro] = useState(proximoMes);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);

  const numeroInicial = (parcelas.reduce((m, p) => Math.max(m, Number(p.numero) || 0), 0)) + 1;
  const preview = useMemo(
    () => (restante > 0 && primeiro
      ? dividirEmParcelas({ valor: restante, n, primeiroVencimento: primeiro, numeroInicial })
      : []),
    [restante, n, primeiro, numeroInicial],
  );

  async function salvar() {
    setErro(null);
    if (!primeiro) return setErro('Informe o vencimento da primeira parcela.');
    if (preview.length === 0) return setErro('Não há restante a definir nesta venda.');
    setBusy(true);
    const { error } = await supabase.from('parcelas').insert(preview.map(p => ({
      venda_id: venda.id, nutri_id: nutriId, numero: p.numero, valor: p.valor,
      vencimento: p.vencimento, status: 'pendente', data_pgto: null, taxa_cartao: 0,
    })));
    setBusy(false);
    if (error) return setErro('Erro ao salvar as parcelas: ' + error.message);
    onSaved();
  }

  return (
    <ModalShell title="Definir o restante" subtitle={`${venda.servico} · falta definir ${brl(restante)}`} onClose={onClose}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label className="form-lbl">Número de parcelas</label>
          <select value={n} onChange={e => setN(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map(k => (
              <option key={k} value={k}>{k}x{k === 1 ? ' (uma parcela)' : ' (venc. mensais)'}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="form-lbl">1º vencimento</label>
          <DateInput value={primeiro} onChange={e => setPrimeiro(e.target.value)} />
        </div>
      </div>

      {preview.length > 0 && (
        <div style={{ background: 'var(--bg2)', borderRadius: 6, padding: '8px 10px', marginTop: 10, fontSize: 13, color: 'var(--text2)' }}>
          <div style={{ fontWeight: 500, marginBottom: 4 }}>Preview:</div>
          {preview.length === 1
            ? `1 parcela de ${brl(preview[0].valor)} em ${dataBR(preview[0].vencimento)}`
            : `${preview.length}x de ${brl(preview[0].valor)}${preview[0].valor !== preview[preview.length - 1].valor ? ` (última ${brl(preview[preview.length - 1].valor)})` : ''} — primeira ${dataBR(preview[0].vencimento)} / última ${dataBR(preview[preview.length - 1].vencimento)}`}
        </div>
      )}

      {erro && (
        <div style={{ background: 'var(--red-bg)', color: 'var(--red)', padding: '6px 10px', borderRadius: 6, fontSize: 13, marginTop: 10 }}>{erro}</div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>Cancelar</button>
        <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={salvar} disabled={busy || preview.length === 0}>
          <i className="ti ti-check" aria-hidden="true"></i> {busy ? '...' : 'Salvar parcelas'}
        </button>
      </div>
    </ModalShell>
  );
}


/* ============================================================
   LEMBRAR DE COBRAR — modal

   Cria uma tarefa em `lembretes_nutri` (a mesma da Visão "Hoje"): aparece no
   dia escolhido, com o nome e o valor que falta definir. Não mexe na venda.
   ============================================================ */
export function LembrarCobrancaModal({ venda, valor, pacienteNome, nutriId, onClose, onSaved }) {
  const [dia, setDia] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 7); return isoLocalDeData(d); });
  const [texto, setTexto] = useState(`Combinar o restante com ${pacienteNome || 'a paciente'}: ${brl(valor)} (${venda.servico})`);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);

  async function salvar() {
    setErro(null);
    if (!dia) return setErro('Escolha o dia do lembrete.');
    if (!texto.trim()) return setErro('Escreva o lembrete.');
    setBusy(true);
    const { error } = await supabase.from('lembretes_nutri').insert({ nutri_id: nutriId, texto: texto.trim(), data: dia });
    setBusy(false);
    if (error) return setErro('Erro ao salvar o lembrete: ' + error.message);
    onSaved(dia);
  }

  return (
    <ModalShell title="Lembrar de cobrar" subtitle="Aparece na Visão geral, no dia escolhido" onClose={onClose}>
      <label className="form-lbl">Dia</label>
      <DateInput value={dia} onChange={e => setDia(e.target.value)} />
      <label className="form-lbl">Lembrete</label>
      <textarea rows="2" value={texto} onChange={e => setTexto(e.target.value)} style={{ resize: 'none' }} />
      {erro && (
        <div style={{ background: 'var(--red-bg)', color: 'var(--red)', padding: '6px 10px', borderRadius: 6, fontSize: 13, marginTop: 10 }}>{erro}</div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>Cancelar</button>
        <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={salvar} disabled={busy}>
          <i className="ti ti-bell" aria-hidden="true"></i> {busy ? '...' : 'Criar lembrete'}
        </button>
      </div>
    </ModalShell>
  );
}
