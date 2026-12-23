import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { useSession } from '../../lib/session.jsx';
import { dataBR, normalizarTelefone, normalizarBusca, dataLocalISO } from '../../lib/utils.js';
import { criarDocumento, cabecalho, cardPaciente, rodape, nomeArquivoPdf,
  M, W, TOPO, BRONZE, SEPIA, LINHA, LINHA2 } from '../../lib/pdfBase.js';
import { gravar } from '../../lib/gravar.js';
import PrescricaoManual from './_PrescricaoManual.jsx';

import { confirmar as confirmarJanela, avisar as avisarJanela } from '../../lib/dialogos.js';
const HOJE_ISO = () => dataLocalISO();

/**
 * Os três recortes possíveis do PDF de prescrição, e a ÚNICA definição da
 * regra no arquivo.
 *
 * A fonte de verdade é `suplementos.manipulado` — o booleano que a nutri marca
 * na caixinha "É fórmula manipulada (vai pra farmácia)". Antes disso o PDF
 * decidia por NOME, com uma lista fixa `['lipeshot', 'moroshot']`, enquanto o
 * envio à farmácia já decidia pelo campo. As duas regras só coincidiam porque o
 * backfill de 2026-07-23 marcou true exatamente para aqueles dois nomes: bastou
 * a Kelly cadastrar um Lipeshot novo sem marcar a caixinha para as respostas
 * divergirem (ia pro PDF, não ia pra farmácia). As 2 linhas divergentes foram
 * corrigidas em 2026-09-04_suplementos_manipulado_backfill.sql, medido
 * divergentes_ativos = 0, e a regra por nome morreu junto.
 *
 * A ordem importa: é ela que decide a pré-seleção do modal, que cai no primeiro
 * modo não-vazio. Como só 22 dos 306 ativos são manipulados, a maioria das
 * pacientes abre em 'suplementacao' e a nutri confirma com um clique.
 */
// Glowshot/Moroshot/Lipeshot são fórmulas manipuladas: ao cadastrar um deles a
// caixinha nasce marcada (a nutri ainda pode desmarcar). O filtro dos PDFs e da
// farmácia continua sendo só o campo `manipulado`.
export const nomeEhShot = (nome) => /^\s*(glowshot|moroshot|lipeshot)\b/i.test(String(nome ?? ''));

export const MODOS_PDF = [
  {
    id: 'suplementacao',
    label: 'Suplementação',
    desc: 'Só os que não são fórmula manipulada',
    filtro: s => !s.manipulado,
    titulo: 'Prescrição de Suplementação',
    secao: 'Suplementos prescritos',
    slug: 'prescricao-suplementacao',
  },
  {
    id: 'manipulados',
    label: 'Manipulados',
    desc: 'Só as fórmulas que vão pra farmácia',
    filtro: s => s.manipulado,
    titulo: 'Prescrição de Fórmulas Manipuladas',
    secao: 'Fórmulas manipuladas',
    slug: 'prescricao-manipulados',
  },
  {
    id: 'ambos',
    label: 'Ambos',
    desc: 'A prescrição completa',
    filtro: () => true,
    titulo: 'Prescrição de Suplementação e Manipulados',
    secao: 'Suplementos e fórmulas',
    slug: 'prescricao-completa',
  },
];

/* Prescrição padrão do Glowshot (produto da Dehon para as pacientes do evento
   OncoStart). Hoje sai da página "Prescrição Glowshot" (menu), sem cadastro. O texto é fixo, dado pela Kelly: só o nome da paciente muda.
   Não há composição aqui de propósito: não foi informada, e conteúdo clínico
   não se inventa. */
export const MODO_GLOWSHOT = {
  id: 'glowshot',
  titulo: 'Prescrição Glowshot',
  secao: 'Produto prescrito',
  slug: 'prescricao-glowshot',
};
export const ITEM_GLOWSHOT = { nome: 'Glowshot', dose: '1 flaconete por dia' };

/* Produtos da página "Prescrição Glowshot / Shots" (menu). Posologia dada pela
   Kelly: 1 flaconete por dia nos três shots; Cistub, 200 mg 1 vez ao dia.
   Composição e demais textos não existem aqui de propósito (conteúdo clínico
   não se inventa). */
const modoShot = (nome) => ({
  id: nome.toLowerCase(), titulo: `Prescrição ${nome}`, secao: 'Produto prescrito',
  slug: `prescricao-${nome.toLowerCase()}`,
});
const DOSE_SHOT = '1 flaconete por dia';
export const PRODUTOS_SHOT = [
  ...['Glowshot', 'Moroshot', 'Lipeshot'].map(nome => ({ nome, dose: DOSE_SHOT })),
  { nome: 'Cistub', dose: '200 mg, 1 vez ao dia' },
].map(({ nome, dose }) => ({ nome, dose, modo: modoShot(nome), item: { nome, dose } }));

export default function Suplementacao({ pacienteId, nutriId, pacienteNome }) {
  const { profile } = useSession();
  const [suplementos, setSuplementos] = useState(null);
  const [logs, setLogs] = useState([]);
  const [contato, setContato] = useState(null);          // telefone/email pra prévia
  const [ultimoEnvio, setUltimoEnvio] = useState(null);  // último envio à farmácia
  const [enviarFarmaciaOpen, setEnviarFarmaciaOpen] = useState(false);
  const [enviandoFarmacia, setEnviandoFarmacia] = useState(false);
  const [lojas, setLojas] = useState([]);                // lojas parceiras ativas da nutri
  const [enviarLojaOpen, setEnviarLojaOpen] = useState(false);
  const [favoritos, setFavoritos] = useState([]);
  const [editar, setEditar] = useState(null);
  const [adicionarOpen, setAdicionarOpen] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);   // chunk do jsPDF baixando
  const [modoPdfOpen, setModoPdfOpen] = useState(false); // escolha do recorte do PDF
  const [manualOpen, setManualOpen] = useState(false);   // prescrição manual (itens escritos à mão)
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 3500);
    return () => clearTimeout(t);
  }, [feedback]);

  async function carregar(signal = { cancelled: false }) {
    const [supRes, logRes, envRes, pacRes] = await Promise.all([
      supabase.from('suplementos').select('id, nome, dose, horario, obs, foto_url, ativo, data_inicio, manipulado').eq('paciente_id', pacienteId).order('ordem'),
      supabase.from('suplementos_logs').select('tomado, data, suplemento_id')
        .eq('paciente_id', pacienteId)
        .gte('data', dataLocalISO(-30))
        .order('data', { ascending: false }),
      supabase.from('envios_farmacia').select('enviado_em')
        .eq('paciente_id', pacienteId)
        .order('enviado_em', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('pacientes').select('telefone, email').eq('id', pacienteId).maybeSingle(),
    ]);
    if (signal.cancelled) return;
    setSuplementos(supRes.data ?? []);
    setLogs(logRes.data ?? []);
    setUltimoEnvio(envRes.data ?? null);
    setContato(pacRes.data ?? null);
  }

  async function carregarFavoritos() {
    if (!nutriId) return;
    const { data } = await supabase
      .from('ebooks').select('id, titulo, descricao, storage_path')
      .eq('nutri_id', nutriId)
      .eq('tag', 'manipulados')
      .order('titulo');
    const items = (data ?? []).map(it => ({
      ...it,
      foto_url: /\.(jpg|jpeg|png|webp)$/i.test(it.storage_path ?? '')
        ? supabase.storage.from('ebooks').getPublicUrl(it.storage_path).data.publicUrl
        : null,
    }));
    setFavoritos(items);
  }

  // Fora do Promise.all de carregar(): loja é dado da nutri, não da paciente, e
  // carregar() re-roda a cada suplemento salvo — não faz sentido refetchar as
  // lojas junto. Mesmo formato de carregarFavoritos.
  async function carregarLojas() {
    if (!nutriId) return;
    const { data } = await supabase
      .from('lojas_parceiras').select('id, nome, telefone')
      .eq('nutri_id', nutriId)
      .eq('ativo', true)
      .order('nome');
    setLojas(data ?? []);
  }

  useEffect(() => {
    const signal = { cancelled: false };
    carregar(signal);
    carregarFavoritos();
    carregarLojas();
    return () => { signal.cancelled = true; };
  }, [pacienteId]);

  async function uploadFotoSuplemento(file) {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${nutriId}/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('suplementos').upload(path, file, { contentType: file.type });
    if (error) throw error;
    const { data } = supabase.storage.from('suplementos').getPublicUrl(path);
    return data.publicUrl;
  }

  async function salvar(s, fotoFile) {
    if (!s.nome?.trim()) { avisarJanela('Informe o nome do suplemento.'); return; }
    setBusy(true);
    try {
      let foto_url = s.foto_url ?? null;
      let fotoAviso = null;
      if (fotoFile) {
        try { foto_url = await uploadFotoSuplemento(fotoFile); }
        catch (e) { fotoAviso = e.message; foto_url = s.foto_url ?? null; }
      }
      if (s.novo) {
        const { error } = await supabase.from('suplementos').insert({
          paciente_id: pacienteId, nutri_id: nutriId,
          nome: s.nome.trim(), dose: s.dose?.trim() || null,
          horario: s.horario?.trim() || null, obs: s.obs?.trim() || null,
          foto_url, ativo: true, ordem: suplementos?.length ?? 0,
          data_inicio: s.data_inicio || HOJE_ISO(),
          manipulado: !!s.manipulado,
        });
        if (error) throw error;
      } else {
        const r = await gravar(supabase.from('suplementos').update({
          nome: s.nome.trim(), dose: s.dose?.trim() || null,
          horario: s.horario?.trim() || null, obs: s.obs?.trim() || null,
          foto_url, ativo: s.ativo,
          data_inicio: s.data_inicio || null,
          manipulado: !!s.manipulado,
          updated_at: new Date().toISOString(),
        }).eq('id', s.id), { rotulo: 'salvar o suplemento' });
        if (!r.ok) throw new Error(r.msg);
      }
      setEditar(null);
      setAdicionarOpen(false);
      carregar();
      setFeedback(fotoAviso
        ? `Suplemento salvo! Foto não enviada: ${fotoAviso}`
        : 'Suplemento salvo com sucesso!');
    } catch (e) {
      avisarJanela('Erro ao salvar suplemento: ' + (e?.message ?? 'tente novamente'));
    } finally {
      setBusy(false);
    }
  }

  async function salvarVarios(items) {
    // Itens da Biblioteca cadastrados pelo rótulo e ainda sem a revisão da Kelly.
    const pendentes = items.filter(i => i.revisao_pendente).map(i => i.nome);
    if (pendentes.length > 0 && !(await confirmarJanela(
      `Ainda aguardam a revisão da Kelly: ${pendentes.join(', ')}. Adicionar à paciente mesmo assim?`,
      { confirmarRotulo: 'Adicionar mesmo assim', cancelarRotulo: 'Voltar' }))) return;
    setBusy(true);
    try {
      const base = suplementos?.length ?? 0;
      const rows = items.map((item, i) => ({
        paciente_id: pacienteId, nutri_id: nutriId,
        nome: item.nome,
        dose: item.dose?.trim() || null,
        horario: item.horario?.trim() || null,
        obs: item.obs?.trim() || null,
        foto_url: item.foto_url || null,
        ativo: true, ordem: base + i,
        data_inicio: item.data_inicio || HOJE_ISO(),
        manipulado: !!item.manipulado,
      }));
      const { error } = await supabase.from('suplementos').insert(rows);
      if (error) throw error;
      setAdicionarOpen(false);
      carregar();
      setFeedback(`${items.length} suplemento${items.length > 1 ? 's adicionados' : ' adicionado'} com sucesso!`);
    } catch (e) {
      avisarJanela('Erro ao salvar suplementos: ' + (e?.message ?? 'tente novamente'));
    } finally {
      setBusy(false);
    }
  }

  async function excluir(s) {
    if (!(await confirmarJanela(`Excluir "${s.nome}"? Os logs de aderência também serão removidos.`))) return;
    // Sem o .select(), o PostgREST responde 204 também quando nada foi apagado
    // (linha filtrada pelo RLS ou requisição sem sessão). Pedir as linhas
    // apagadas é o único jeito de a tela saber.
    const { data, error } = await supabase.from('suplementos').delete().eq('id', s.id).select('id');
    if (error) {
      avisarJanela('Erro ao excluir: ' + error.message);
    } else if (!data?.length) {
      avisarJanela('Nada foi excluído. Tente de novo, ou recarregue a página e confira se a sessão continua ativa.');
    }
    carregar();
  }

  async function salvarNaBiblioteca(s) {
    const { error } = await supabase.from('suplementos_favoritos').insert({
      nutri_id: nutriId,
      nome: s.nome.trim(),
      dose: s.dose?.trim() || null,
      horario: s.horario?.trim() || null,
      obs: s.obs?.trim() || null,
      foto_url: s.foto_url ?? null,
    });
    if (error) { avisarJanela('Erro ao salvar: ' + error.message); return; }
    avisarJanela('Salvo na Biblioteca!');
    carregarFavoritos();
  }

  async function enviarParaFarmacia(formula) {
    setEnviandoFarmacia(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const accessToken = sess.session?.access_token;
      if (!accessToken) throw new Error('Sessão expirada. Recarregue a página.');
      const resp = await fetch('/.netlify/functions/enviar-farmacia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${accessToken}` },
        body: JSON.stringify({ paciente_id: pacienteId, formula }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Falha ao enviar.');
      setEnviarFarmaciaOpen(false);
      setFeedback('Fórmula enviada para a farmácia!');
      carregar(); // atualiza "última enviada em"
    } catch (e) {
      avisarJanela('Erro ao enviar: ' + (e?.message ?? 'tente novamente'));
    } finally {
      setEnviandoFarmacia(false);
    }
  }

  const aderencia = useMemo(() => {
    const ativos = (suplementos ?? []).filter(s => s.ativo);
    if (ativos.length === 0) return null;
    const dias7 = [];
    for (let i = 6; i >= 0; i--)
      dias7.push(dataLocalISO(-i));
    const esperado = ativos.length * dias7.length;
    const cumprido = logs.filter(l =>
      l.tomado && dias7.includes(l.data) && ativos.some(s => s.id === l.suplemento_id)
    ).length;
    return Math.round((cumprido / esperado) * 100);
  }, [suplementos, logs]);

  const ativos = (suplementos ?? []).filter(s => s.ativo);
  const manipuladosAtivos = ativos.filter(s => s.manipulado);
  // Prescrição de loja é o oposto de manipulado: o que a paciente compra pronta.
  // Era `filtrarParaLoja(ativos)`, que excluía por nome; agora é o mesmo campo
  // que manda no resto da tela.
  const suplementosLoja = ativos.filter(s => !s.manipulado);

  function abrirEnviarFarmacia() {
    if (manipuladosAtivos.length === 0) {
      avisarJanela('Nenhuma fórmula manipulada prescrita.');
      return;
    }
    setEnviarFarmaciaOpen(true);
  }

  function abrirEnviarLoja() {
    if (suplementosLoja.length === 0) {
      avisarJanela('Nenhum suplemento para a prescrição de loja.');
      return;
    }
    setEnviarLojaOpen(true);
  }

  // gerarPDFPrescricao virou async por causa do import dinâmico do jsPDF: sem o
  // try/catch aqui, uma falha viraria promise rejeitada silenciosa.
  //
  // O recorte é decidido AQUI e o PDF recebe a lista pronta. Antes o
  // gerarPDFPrescricao re-filtrava por conta própria e quem chamava não sabia
  // disso — duas decisões em lugares diferentes para a mesma pergunta.
  async function gerarPdf(modo) {
    setModoPdfOpen(false);
    setGerandoPdf(true);
    try {
      await gerarPDFPrescricao({
        pacienteNome,
        contato,
        suplementosAtivos: ativos.filter(modo.filtro),
        modo,
      });
    } catch (e) {
      avisarJanela('Erro ao gerar o PDF: ' + (e?.message ?? 'tente novamente'));
    } finally {
      setGerandoPdf(false);
    }
  }

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Suplementação de {pacienteNome?.split(' ')[0] ?? 'paciente'}</div>
            <div className="card-sub">Lista pra ela checar todo dia + PDF da prescrição</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn-outline" onClick={() => setManualOpen(true)}>
              <i className="ti ti-pencil" aria-hidden="true"></i> Prescrição manual
            </button>
            <button className="btn" onClick={() => setAdicionarOpen(true)}>
              <i className="ti ti-plus" aria-hidden="true"></i> Adicionar suplemento
            </button>
          </div>
        </div>

        <div className="card-body">
          {feedback && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '10px 14px', borderRadius: 8, marginBottom: 12,
              background: 'var(--green-bg)', border: '0.5px solid var(--green)',
              color: 'var(--green)', fontSize: 13, fontWeight: 500,
            }}>
              <i className="ti ti-check" aria-hidden="true" />
              {feedback}
            </div>
          )}

          {aderencia !== null && (
            <div style={{
              display: 'flex', gap: 12, alignItems: 'center',
              padding: 12, borderRadius: 10, marginBottom: 14,
              background: aderencia >= 70 ? 'var(--green-bg)' : aderencia >= 40 ? 'var(--orange-bg)' : 'var(--red-bg)',
              border: `0.5px solid var(--${aderencia >= 70 ? 'green' : aderencia >= 40 ? 'orange' : 'red'})`,
            }}>
              <div style={{
                fontSize: 24, fontWeight: 600,
                color: `var(--${aderencia >= 70 ? 'green' : aderencia >= 40 ? 'orange' : 'red'})`,
              }}>{aderencia}%</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12, fontWeight: 500 }}>Aderência últimos 7 dias</div>
                <div style={{ fontSize: 11, color: 'var(--text3)' }}>
                  {aderencia >= 70 ? 'Excelente — paciente engajada' :
                   aderencia >= 40 ? 'Atenção — converse no próximo check-in' :
                                     'Baixa aderência — vale investigar o motivo'}
                </div>
              </div>
            </div>
          )}

          <div style={{
            fontSize: 10, letterSpacing: 1, textTransform: 'uppercase',
            color: 'var(--text3)', fontWeight: 500, marginBottom: 8,
          }}>Suplementos prescritos</div>

          {suplementos === null ? (
            <div style={{ padding: 16, color: 'var(--text3)', fontSize: 13 }}>Carregando…</div>
          ) : suplementos.length === 0 ? (
            <div style={{
              padding: '20px 16px', borderRadius: 8, background: 'var(--bg2)',
              fontSize: 12, color: 'var(--text3)', textAlign: 'center',
            }}>
              <i className="ti ti-pill" style={{ fontSize: 28, display: 'block', marginBottom: 8 }} aria-hidden="true"></i>
              Nenhum suplemento prescrito ainda.
              <br />
              <button className="btn" style={{ marginTop: 12 }} onClick={() => setAdicionarOpen(true)}>
                <i className="ti ti-plus" aria-hidden="true"></i> Adicionar suplemento
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {suplementos.map(s => (
                <div key={s.id} style={{
                  display: 'flex', gap: 10, alignItems: 'center',
                  padding: 12, borderRadius: 8,
                  background: s.ativo ? 'var(--white)' : 'var(--bg2)',
                  border: '0.5px solid var(--border)',
                  opacity: s.ativo ? 1 : 0.6,
                }}>
                  {s.foto_url ? (
                    <img src={s.foto_url} alt={s.nome} loading="lazy" decoding="async"
                      style={{ width: 36, height: 36, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }} />
                  ) : (
                    <i className="ti ti-pill"
                      style={{ fontSize: 18, color: 'var(--gold-deep, var(--dark))', flexShrink: 0 }}
                      aria-hidden="true"></i>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500 }}>
                      {s.nome}
                      {!s.ativo && <span style={{ fontSize: 10, color: 'var(--text3)', marginLeft: 6 }}>(pausado)</span>}
                    </div>
                    {/* Mesma hierarquia da tela da paciente: você confere de
                        relance o que ela está lendo do outro lado. */}
                    {s.dose && (
                      <div style={{ fontSize: 13, color: 'var(--dark)', lineHeight: 1.35, marginTop: 2 }}>
                        {s.dose}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: 'var(--text3)', display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                      {s.horario && <span><i className="ti ti-clock" aria-hidden="true"></i> {s.horario}</span>}
                      {s.data_inicio && (
                        <span><i className="ti ti-calendar" aria-hidden="true"></i> desde {dataBR(s.data_inicio)}</span>
                      )}
                      {s.obs && <span style={{ fontStyle: 'italic' }}>"{s.obs}"</span>}
                    </div>
                  </div>
                  <button onClick={() => salvarNaBiblioteca(s)} title="Salvar na Biblioteca"
                    style={{
                      background: 'none', border: '0.5px solid var(--border)',
                      borderRadius: 6, padding: '3px 8px', cursor: 'pointer',
                      color: 'var(--text3)', fontSize: 13,
                    }}>
                    <i className="ti ti-star" aria-hidden="true"></i>
                  </button>
                  <button onClick={() => setEditar({ ...s, novo: false })}
                    className="btn-outline" style={{ fontSize: 11, padding: '3px 8px' }}>
                    <i className="ti ti-edit" aria-hidden="true"></i>
                  </button>
                  <button onClick={() => excluir(s)}
                    style={{
                      background: 'none', border: '0.5px solid var(--red)',
                      borderRadius: 6, padding: '3px 8px', color: 'var(--red)', cursor: 'pointer',
                    }}>
                    <i className="ti ti-trash" aria-hidden="true"></i>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Saídas da prescrição: fórmula manipulada pra farmácia (e-mail),
              PDF pra paciente e texto de WhatsApp pra loja parceira. */}
          <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button className="btn-outline" onClick={abrirEnviarFarmacia}>
              <i className="ti ti-send" aria-hidden="true"></i> Enviar para farmácia
            </button>
            <button className="btn-outline" onClick={() => setModoPdfOpen(true)} disabled={gerandoPdf || ativos.length === 0}>
              <i className="ti ti-file-text" aria-hidden="true"></i>
              {gerandoPdf ? ' Gerando…' : ' Gerar PDF'}
            </button>
            {/* O title fica no span, não no button: navegador suprime evento de
                ponteiro em elemento desabilitado e o tooltip nunca apareceria. */}
            <span title={lojas.length === 0 ? 'Nenhuma loja cadastrada' : undefined}>
              <button className="btn-outline" onClick={abrirEnviarLoja} disabled={lojas.length === 0}>
                <i className="ti ti-building-store" aria-hidden="true"></i> Enviar para loja parceira
              </button>
            </span>
            {ultimoEnvio && (
              <span style={{ fontSize: 11, color: 'var(--text3)' }}>
                <i className="ti ti-check" aria-hidden="true"></i> Última fórmula enviada em {dataBR(ultimoEnvio.enviado_em)}
              </span>
            )}
          </div>

        </div>
      </div>

      {adicionarOpen && (
        <ModalAdicionarSuplemento
          favoritos={favoritos}
          onClose={() => setAdicionarOpen(false)}
          onSalvarBiblioteca={salvarVarios}
          onSalvarManual={(s, fotoFile) => salvar({ ...s, novo: true }, fotoFile)}
          busy={busy}
        />
      )}

      {editar && (
        <ModalSuplemento
          s={editar}
          onClose={() => setEditar(null)}
          onSave={salvar}
          busy={busy}
        />
      )}

      {enviarFarmaciaOpen && (
        <ModalEnviarFarmacia
          pacienteNome={pacienteNome}
          contato={contato}
          suplementosAtivos={manipuladosAtivos}
          farmaciaEmail={[profile?.farmacia_email, profile?.farmacia_email_2].map(x => (x ?? '').trim()).filter(Boolean).join(', ')}
          farmaciaNome={profile?.farmacia_nome}
          onClose={() => setEnviarFarmaciaOpen(false)}
          onEnviar={enviarParaFarmacia}
          busy={enviandoFarmacia}
        />
      )}

      {enviarLojaOpen && (
        <ModalEnviarLoja
          pacienteNome={pacienteNome}
          contato={contato}
          lojas={lojas}
          onClose={() => setEnviarLojaOpen(false)}
        />
      )}

      {manualOpen && (
        <div onClick={() => setManualOpen(false)} style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'flex',
          alignItems: 'flex-start', justifyContent: 'center', zIndex: 110, padding: 16, overflowY: 'auto',
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: 'var(--white)', borderRadius: 12, maxWidth: 520, width: '100%', padding: 20, margin: 'auto',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <div style={{ fontSize: 16, fontWeight: 500 }}>Prescrição manual</div>
              <button onClick={() => setManualOpen(false)} aria-label="Fechar" style={{
                background: 'none', border: 'none', cursor: 'pointer', fontSize: 18, color: 'var(--text3)', padding: 4,
              }}>
                <i className="ti ti-x" aria-hidden="true"></i>
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 14 }}>
              Escreva os itens e a posologia. Não altera a lista de suplementos da paciente; o PDF fica registrado no histórico.
            </div>
            <PrescricaoManual pacienteId={pacienteId} pacienteNome={pacienteNome ?? ''} contato={contato}
              gerarPDF={(dados) => gerarPDFPrescricao(dados)} onGerado={() => setManualOpen(false)} />
          </div>
        </div>
      )}

      {modoPdfOpen && (
        <ModalModoPdf
          ativos={ativos}
          onClose={() => setModoPdfOpen(false)}
          onGerar={gerarPdf}
        />
      )}
    </>
  );
}


/* ============================================================
   MODAL — RECORTE DO PDF DE PRESCRIÇÃO

   Existe por causa de um número: só 22 dos 306 suplementos
   ativos são manipulados, espalhados em 11 pacientes. Ou seja,
   na maioria dos perfis o modo "Manipulados" sai VAZIO. Um
   alert depois do clique diria isso tarde demais; aqui a
   contagem aparece em cada opção e a vazia nasce desabilitada,
   então a nutri vê o porquê antes de escolher.
   ============================================================ */

function ModalModoPdf({ ativos, onClose, onGerar }) {
  // Contagem por modo, calculada uma vez. É ela que decide o que fica
  // desabilitado e qual opção nasce marcada.
  const opcoes = MODOS_PDF.map(m => ({ ...m, n: ativos.filter(m.filtro).length }));

  // Pré-seleção no primeiro modo não-vazio, na ordem de MODOS_PDF. Sem
  // paciente manipulado — o caso comum — isso cai em 'suplementacao' e a nutri
  // só confirma. O `?? opcoes[0]` nunca deveria ser alcançado, porque o botão
  // que abre este modal já exige ativos.length > 0; fica como rede.
  const inicial = opcoes.find(o => o.n > 0) ?? opcoes[0];
  const [escolhidoId, setEscolhidoId] = useState(inicial.id);

  const escolhido = opcoes.find(o => o.id === escolhidoId) ?? inicial;

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 110, padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12,
        maxWidth: 440, width: '100%', padding: 20,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <div style={{ fontSize: 16, fontWeight: 500 }}>Gerar PDF de prescrição</div>
          <button onClick={onClose} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 18, color: 'var(--text3)', padding: 4,
          }}>
            <i className="ti ti-x" aria-hidden="true"></i>
          </button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 14 }}>
          O que entra no documento. Todos saem com a posologia.
        </div>

        <div role="radiogroup" aria-label="Recorte do PDF" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {opcoes.map(o => {
            const vazio = o.n === 0;
            const marcado = o.id === escolhidoId;
            return (
              <label
                key={o.id}
                style={{
                  display: 'flex', alignItems: 'flex-start', gap: 10,
                  padding: '12px 14px', borderRadius: 10,
                  cursor: vazio ? 'default' : 'pointer',
                  opacity: vazio ? 0.5 : 1,
                  background: marcado ? 'var(--amber-bg, #fdf8ee)' : 'var(--bg2)',
                  border: marcado ? '2px solid var(--amber, #c9a96e)' : '0.5px solid var(--border)',
                  // Compensa a diferença de 1,5px entre as duas bordas, senão a
                  // opção marcada empurra as outras ao trocar a seleção.
                  margin: marcado ? 0 : '1.5px',
                }}>
                <input
                  type="radio"
                  name="modo-pdf"
                  checked={marcado}
                  disabled={vazio}
                  onChange={() => setEscolhidoId(o.id)}
                  style={{ marginTop: 2 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                    <span style={{ fontSize: 14, fontWeight: 500 }}>{o.label}</span>
                    <span style={{ fontSize: 12, color: 'var(--text3)', whiteSpace: 'nowrap' }}>
                      {vazio ? 'nenhum' : `${o.n} ${o.n === 1 ? 'item' : 'itens'}`}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>{o.desc}</div>
                </div>
              </label>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn" style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => onGerar(escolhido)}
            disabled={escolhido.n === 0}>
            <i className="ti ti-file-text" aria-hidden="true"></i> Gerar PDF
          </button>
        </div>
      </div>
    </div>
  );
}


/* ============================================================
   MODAL ADICIONAR SUPLEMENTO — escolher da biblioteca ou manual
   ============================================================ */
function ModalAdicionarSuplemento({ favoritos, onClose, onSalvarBiblioteca, onSalvarManual, busy }) {
  const [modo, setModo] = useState(null); // null | 'biblioteca' | 'manual'

  // estado biblioteca: { [favId]: { nome, dose, horario, obs, foto_url, data_inicio, favorito_id } }
  const [selecionados, setSelecionados] = useState({});
  const [busca, setBusca] = useState('');

  // estado manual
  const [form, setForm] = useState({
    nome: '', dose: '', horario: '', obs: '', foto_url: null,
    data_inicio: dataLocalISO(),
    manipulado: false,
  });
  const [fotoFile, setFotoFile] = useState(null);
  const [fotoPreview, setFotoPreview] = useState(null);

  function toggleFav(fav) {
    setSelecionados(prev => {
      if (prev[fav.id]) {
        const next = { ...prev };
        delete next[fav.id];
        return next;
      }
      return {
        ...prev,
        [fav.id]: {
          nome: fav.titulo,
          dose: '',
          horario: '',
          obs: fav.descricao ?? '',
          foto_url: fav.foto_url ?? null,
          data_inicio: dataLocalISO(),
          manipulado: nomeEhShot(fav.titulo),   // shots são fórmulas manipuladas
          favorito_id: fav.id,
          revisao_pendente: !!fav.revisao_pendente,
        },
      };
    });
  }

  function updateSel(favId, field, value) {
    setSelecionados(prev => ({ ...prev, [favId]: { ...prev[favId], [field]: value } }));
  }

  function handleFotoChange(e) {
    const file = e.target.files?.[0] ?? null;
    setFotoFile(file);
    if (file) setFotoPreview(URL.createObjectURL(file));
  }

  const qtd = Object.keys(selecionados).length;

  // A busca vale só para os NÃO escolhidos. Quem já foi selecionado tem
  // posologia sendo preenchida ali em cima — filtrar um deles para fora da tela
  // esconderia texto meio digitado, e a nutri salvaria sem perceber.
  //
  // Casa em título E descrição: a descrição é onde mora a composição da
  // fórmula, e é por ela que se acha "vitamina D" dentro de um item chamado
  // "Fórmula Imuno".
  const naoEscolhidos = useMemo(() => {
    const restantes = favoritos.filter(fav => !selecionados[String(fav.id)]);
    const q = normalizarBusca(busca);
    if (!q) return restantes;
    return restantes.filter(fav =>
      normalizarBusca(fav.titulo).includes(q) ||
      normalizarBusca(fav.descricao).includes(q)
    );
  }, [favoritos, selecionados, busca]);

  const titulo = modo === null
    ? 'Adicionar suplemento'
    : modo === 'biblioteca' ? 'Escolher da Biblioteca' : 'Adicionar manualmente';

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 110, padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12,
        maxWidth: 500, width: '100%',
        maxHeight: '90vh', display: 'flex', flexDirection: 'column',
        padding: 20,
      }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {modo && (
              <button onClick={() => setModo(null)} style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'var(--text3)', padding: '2px 4px', fontSize: 16,
              }}>
                <i className="ti ti-arrow-left" aria-hidden="true"></i>
              </button>
            )}
            <div style={{ fontSize: 16, fontWeight: 500 }}>{titulo}</div>
          </div>
          <button onClick={onClose} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 18, color: 'var(--text3)', padding: 4,
          }}>
            <i className="ti ti-x" aria-hidden="true"></i>
          </button>
        </div>

        {/* ── Chooser ── */}
        {modo === null && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button
              onClick={() => setModo('biblioteca')}
              style={{
                display: 'flex', alignItems: 'center', gap: 14,
                padding: '14px 16px', borderRadius: 10, cursor: 'pointer',
                background: 'var(--bg2)', border: '0.5px solid var(--border)',
                textAlign: 'left', fontFamily: 'var(--font-sans)',
              }}>
              <i className="ti ti-books"
                style={{ fontSize: 24, color: 'var(--gold-deep, #a08456)', flexShrink: 0 }}
                aria-hidden="true"></i>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--dark)' }}>
                  Escolher da Biblioteca
                </div>
                <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                  {favoritos.length === 0
                    ? 'Nenhum item na Biblioteca ainda'
                    : `${favoritos.length} item${favoritos.length !== 1 ? 'ns' : ''} na Biblioteca — posologia editável`}
                </div>
              </div>
              <i className="ti ti-chevron-right" style={{ color: 'var(--text3)' }} aria-hidden="true"></i>
            </button>

            <button
              onClick={() => setModo('manual')}
              style={{
                display: 'flex', alignItems: 'center', gap: 14,
                padding: '14px 16px', borderRadius: 10, cursor: 'pointer',
                background: 'var(--bg2)', border: '0.5px solid var(--border)',
                textAlign: 'left', fontFamily: 'var(--font-sans)',
              }}>
              <i className="ti ti-edit"
                style={{ fontSize: 24, color: 'var(--blue, #1a5a8c)', flexShrink: 0 }}
                aria-hidden="true"></i>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--dark)' }}>
                  Adicionar manualmente
                </div>
                <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                  Preencher nome, posologia e data de início
                </div>
              </div>
              <i className="ti ti-chevron-right" style={{ color: 'var(--text3)' }} aria-hidden="true"></i>
            </button>
          </div>
        )}

        {/* ── Biblioteca ── */}
        {modo === 'biblioteca' && (
          <>
            {favoritos.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text3)', fontSize: 13 }}>
                <i className="ti ti-books" style={{ fontSize: 32, display: 'block', marginBottom: 8 }} aria-hidden="true"></i>
                Nenhum item em Suplementação na Biblioteca.
                <br />
                <span style={{ fontSize: 11, marginTop: 6, display: 'block' }}>
                  Adicione itens na seção Suplementação da página Biblioteca.
                </span>
              </div>
            ) : (
              <>
                {/* Fora da área rolável de propósito: com 35 itens na
                    Biblioteca, o campo tem que continuar à vista enquanto a
                    nutri rola o grid. */}
                <input
                  value={busca}
                  onChange={e => setBusca(e.target.value)}
                  placeholder="Buscar por nome ou composição…"
                  style={{ marginBottom: 10 }}
                />

                <div style={{ overflowY: 'auto', flex: 1 }}>
                {/* Itens selecionados — fora do grid, evita reflow */}
                {Object.entries(selecionados).map(([favId, sel]) => {
                  const fav = favoritos.find(f => String(f.id) === favId);
                  if (!fav) return null;
                  return (
                    <div key={favId} style={{
                      marginBottom: 10, borderRadius: 10, overflow: 'hidden',
                      background: 'var(--amber-bg, #fdf8ee)',
                      border: '2px solid var(--amber, #c9a96e)',
                    }}>
                      <div
                        onClick={() => toggleFav(fav)}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', cursor: 'pointer' }}>
                        <div style={{
                          width: 20, height: 20, borderRadius: 6, flexShrink: 0,
                          background: 'var(--amber, #c9a96e)',
                          border: '1.5px solid var(--amber, #c9a96e)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: 'var(--white)', fontSize: 12,
                        }}>
                          <i className="ti ti-check" aria-hidden="true"></i>
                        </div>
                        {fav.foto_url ? (
                          <img src={fav.foto_url} alt={fav.titulo} loading="lazy" decoding="async"
                            style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                        ) : (
                          <i className="ti ti-pill" style={{ fontSize: 20, color: 'var(--text3)', flexShrink: 0 }} aria-hidden="true"></i>
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 500 }}>{fav.titulo}</div>
                          {fav.revisao_pendente && (
                            <div style={{ fontSize: 10.5, color: 'var(--gold-deep, #8a6d3b)', marginTop: 2 }}>
                              <i className="ti ti-alert-circle" aria-hidden="true" /> Aguardando revisão da Kelly
                            </div>
                          )}
                          {fav.descricao && (
                            <div style={{ fontSize: 11, color: 'var(--text3)' }}>{fav.descricao}</div>
                          )}
                        </div>
                      </div>
                      <div style={{
                        padding: '10px 12px 12px',
                        borderTop: '0.5px solid var(--border)',
                        background: 'var(--white)',
                        display: 'flex', flexDirection: 'column', gap: 8,
                      }}>
                        {/* Posologia em linha inteira: é o campo que a paciente
                            lê em destaque no card, e a instrução completa não
                            cabe em meia largura. */}
                        <div>
                          <label className="form-lbl">Posologia</label>
                          <input
                            value={sel.dose}
                            onChange={e => updateSel(favId, 'dose', e.target.value)}
                            placeholder="1 cápsula durante as principais refeições 3x/dia"
                          />
                          <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
                            Escreva a instrução completa — é isso que aparece em destaque no app dela.
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                          <div>
                            <label className="form-lbl">Horário</label>
                            <input
                              value={sel.horario}
                              onChange={e => updateSel(favId, 'horario', e.target.value)}
                              placeholder="Café da manhã…"
                            />
                          </div>
                          <div>
                            <label className="form-lbl">Data de início</label>
                            <input
                              type="date"
                              value={sel.data_inicio}
                              onChange={e => updateSel(favId, 'data_inicio', e.target.value)}
                            />
                          </div>
                        </div>
                        <div>
                          <label className="form-lbl">Observação</label>
                          <input
                            value={sel.obs}
                            onChange={e => updateSel(favId, 'obs', e.target.value)}
                            placeholder="Tomar em jejum…"
                          />
                        </div>
                        <label style={{
                          display: 'flex', alignItems: 'center', gap: 8,
                          fontSize: 12, cursor: 'pointer',
                        }}>
                          <input type="checkbox" checked={!!sel.manipulado}
                            onChange={e => updateSel(favId, 'manipulado', e.target.checked)} />
                          É fórmula manipulada (vai pra farmácia)
                        </label>
                      </div>
                    </div>
                  );
                })}

                {/* Itens NÃO selecionados — grid compacto, sem reflow */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
                  gap: 10,
                  alignContent: 'start',
                }}>
                  {naoEscolhidos.map(fav => (
                    <div key={fav.id}
                      className="suplemento-card"
                      onClick={() => toggleFav(fav)}
                      style={{ background: 'var(--bg2)' }}
                    >
                      <div style={{
                        width: '100%', height: 120,
                        background: 'white',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        borderRadius: 8, marginBottom: 8,
                      }}>
                        {fav.foto_url ? (
                          <img src={fav.foto_url} alt={fav.titulo} loading="lazy" decoding="async"
                            style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 8 }} />
                        ) : (
                          <i className="ti ti-pill" style={{ fontSize: 28, color: 'var(--text3)' }} aria-hidden="true"></i>
                        )}
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.3 }}>{fav.titulo}</div>
                      {fav.revisao_pendente && (
                            <div style={{ fontSize: 10.5, color: 'var(--gold-deep, #8a6d3b)', marginTop: 2 }}>
                              <i className="ti ti-alert-circle" aria-hidden="true" /> Aguardando revisão da Kelly
                            </div>
                          )}
                      {fav.descricao && (
                        <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>{fav.descricao}</div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Busca sem resultado. Só aparece quando não sobrou nada no
                    grid E existe termo digitado — sem a segunda condição, o
                    aviso apareceria quando a nutri simplesmente já escolheu
                    todos os itens da Biblioteca. */}
                {naoEscolhidos.length === 0 && busca.trim() !== '' && (
                  <div style={{ padding: '20px 0', textAlign: 'center', color: 'var(--text3)', fontSize: 13 }}>
                    Nenhum item encontrado para “{busca.trim()}”.
                  </div>
                )}
                </div>
              </>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
                Cancelar
              </button>
              {qtd > 0 && (
                <button
                  className="btn" style={{ flex: 2, justifyContent: 'center' }}
                  onClick={() => onSalvarBiblioteca(Object.values(selecionados))}
                  disabled={busy}>
                  <i className="ti ti-check" aria-hidden="true"></i>
                  {busy ? 'Salvando…' : `Adicionar ${qtd} suplemento${qtd > 1 ? 's' : ''}`}
                </button>
              )}
            </div>
          </>
        )}

        {/* ── Manual ── */}
        {modo === 'manual' && (
          <>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              <label className="form-lbl">Nome</label>
              <input
                value={form.nome}
                onChange={e => setForm({ ...form, nome: e.target.value, ...(nomeEhShot(e.target.value) ? { manipulado: true } : {}) })}
                placeholder="Ex: Vitamina D3 2000UI"
                autoFocus
              />

              {/* Posologia em linha inteira: é o campo que a paciente lê em
                  destaque no card, e a instrução completa não cabe em meia
                  largura. */}
              <label className="form-lbl" style={{ marginTop: 10 }}>Posologia</label>
              <input
                value={form.dose}
                onChange={e => setForm({ ...form, dose: e.target.value })}
                placeholder="1 cápsula durante as principais refeições 3x/dia"
              />
              <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
                Escreva a instrução completa — é isso que aparece em destaque no app dela.
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
                <div>
                  <label className="form-lbl">Horário</label>
                  <input
                    value={form.horario}
                    onChange={e => setForm({ ...form, horario: e.target.value })}
                    placeholder="Café da manhã, 08:00…"
                  />
                </div>
                <div>
                  <label className="form-lbl">Data de início</label>
                  <input
                    type="date"
                    value={form.data_inicio}
                    onChange={e => setForm({ ...form, data_inicio: e.target.value })}
                  />
                </div>
              </div>

              <label className="form-lbl" style={{ marginTop: 10 }}>Observação (opcional)</label>
              <input
                value={form.obs}
                onChange={e => setForm({ ...form, obs: e.target.value })}
                placeholder="Tomar em jejum, com gordura…"
              />

              <label className="form-lbl" style={{ marginTop: 10 }}>Foto do suplemento (opcional)</label>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4 }}>
                {fotoPreview && (
                  <img src={fotoPreview} alt="preview" loading="lazy" decoding="async"
                    style={{ width: 48, height: 48, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                )}
                <input type="file" accept="image/*" onChange={handleFotoChange}
                  style={{ flex: 1, fontSize: 12 }} />
              </div>

              <label style={{
                display: 'flex', alignItems: 'center', gap: 8,
                marginTop: 14, fontSize: 13, cursor: 'pointer',
              }}>
                <input type="checkbox" checked={!!form.manipulado}
                  onChange={e => setForm({ ...form, manipulado: e.target.checked })} />
                É fórmula manipulada (vai pra farmácia)
              </label>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
                Cancelar
              </button>
              <button
                className="btn" style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => onSalvarManual(form, fotoFile)}
                disabled={busy || !form.nome.trim()}>
                <i className="ti ti-check" aria-hidden="true"></i>
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}


/* ============================================================
   MODAL ENVIAR FÓRMULA PARA FARMÁCIA — prévia + confirmação
   ============================================================ */
function ModalEnviarFarmacia({ pacienteNome, contato, suplementosAtivos, farmaciaEmail, farmaciaNome, onClose, onEnviar, busy }) {
  const inicial = (suplementosAtivos ?? [])
    .map(s => [s.nome, s.dose].filter(Boolean).join(' — '))
    .join('\n');
  const [formula, setFormula] = useState(inicial);
  const semFarmacia = !farmaciaEmail?.trim();

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 110, padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12,
        maxWidth: 520, width: '100%', maxHeight: '90vh',
        display: 'flex', flexDirection: 'column', padding: 20,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ fontSize: 16, fontWeight: 500 }}>Enviar fórmula para farmácia</div>
          <button onClick={onClose} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 18, color: 'var(--text3)', padding: 4,
          }}>
            <i className="ti ti-x" aria-hidden="true"></i>
          </button>
        </div>

        {semFarmacia ? (
          <div style={{
            padding: '12px 14px', borderRadius: 8, marginBottom: 4,
            background: 'var(--orange-bg)', border: '0.5px solid var(--orange)',
            color: 'var(--orange)', fontSize: 13,
          }}>
            <i className="ti ti-alert-triangle" aria-hidden="true"></i>{' '}
            E-mail da farmácia não configurado. Vá em <strong>Personalização</strong> e cadastre o e-mail da farmácia antes de enviar.
          </div>
        ) : (
          <>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 10 }}>
                Para: <strong>{farmaciaNome?.trim() || farmaciaEmail}</strong>
                {farmaciaNome?.trim() && <span> ({farmaciaEmail})</span>}
              </div>

              <label className="form-lbl">Fórmula (edite como precisar)</label>
              <textarea
                value={formula}
                onChange={e => setFormula(e.target.value)}
                rows={8}
                placeholder={'Ex:\nVitamina D3 5000UI\nMagnésio dimalato 300mg\n— manipular em 60 cápsulas —'}
                style={{ width: '100%', resize: 'vertical', fontFamily: 'var(--font-sans)', lineHeight: 1.5 }}
                autoFocus
              />

              <label className="form-lbl" style={{ marginTop: 12 }}>Contato da paciente (vai no e-mail)</label>
              <div style={{
                padding: 12, borderRadius: 8, background: 'var(--bg2)',
                border: '0.5px solid var(--border)', fontSize: 13, lineHeight: 1.6,
              }}>
                <div><strong>Nome:</strong> {pacienteNome}</div>
                <div><strong>Telefone:</strong> {contato?.telefone || '—'}</div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
                Cancelar
              </button>
              <button
                className="btn" style={{ flex: 2, justifyContent: 'center' }}
                onClick={() => onEnviar(formula.trim())}
                disabled={busy || !formula.trim()}>
                <i className="ti ti-send" aria-hidden="true"></i>
                {busy ? 'Enviando…' : 'Confirmar envio'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}


/* ============================================================
   MODAL ENVIAR PRESCRIÇÃO PARA LOJA PARCEIRA — escolha da loja + texto
   ============================================================
   Não escreve nada no banco e não tem estado de envio: o botão final é um
   link wa.me. Quem manda a mensagem é a nutri, no WhatsApp dela — o app não
   tem como confirmar que saiu, então não finge que sabe (ver o comentário da
   migration 2026-08-13_lojas_parceiras.sql). */
function ModalEnviarLoja({ pacienteNome, contato, lojas, onClose }) {
  // Uma loja só: já entra escolhida e o chooser nunca aparece.
  const [loja, setLoja] = useState(lojas.length === 1 ? lojas[0] : null);
  // O texto não depende da loja — o nome dela não entra na prescrição. Por isso
  // é montado uma vez e sobrevive a ir e voltar no chooser sem perder a edição.
  const [texto, setTexto] = useState(
    () => textoPrescricaoLoja({ pacienteNome, contato })
  );
  const podeVoltar = lojas.length > 1;   // com uma loja só, voltar não teria destino
  const vazio = !texto.trim();

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 110, padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12,
        maxWidth: 520, width: '100%', maxHeight: '90vh',
        display: 'flex', flexDirection: 'column', padding: 20,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {loja && podeVoltar && (
              <button onClick={() => setLoja(null)} style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'var(--text3)', padding: '2px 4px', fontSize: 16,
              }}>
                <i className="ti ti-arrow-left" aria-hidden="true"></i>
              </button>
            )}
            <div style={{ fontSize: 16, fontWeight: 500 }}>
              {loja ? 'Enviar para loja parceira' : 'Escolher a loja'}
            </div>
          </div>
          <button onClick={onClose} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 18, color: 'var(--text3)', padding: 4,
          }}>
            <i className="ti ti-x" aria-hidden="true"></i>
          </button>
        </div>

        {/* ── Chooser (só com 2+ lojas ativas) ── */}
        {!loja ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}>
            {lojas.map(l => (
              <button
                key={l.id}
                onClick={() => setLoja(l)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 14,
                  padding: '14px 16px', borderRadius: 10, cursor: 'pointer',
                  background: 'var(--bg2)', border: '0.5px solid var(--border)',
                  textAlign: 'left', fontFamily: 'var(--font-sans)',
                }}>
                <i className="ti ti-building-store"
                  style={{ fontSize: 24, color: 'var(--gold-deep, #a08456)', flexShrink: 0 }}
                  aria-hidden="true"></i>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--dark)' }}>{l.nome}</div>
                  <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>{l.telefone}</div>
                </div>
                <i className="ti ti-chevron-right" style={{ color: 'var(--text3)' }} aria-hidden="true"></i>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 10 }}>
                Para: <strong>{loja.nome}</strong> ({loja.telefone})
              </div>

              <label className="form-lbl">Mensagem (edite como precisar)</label>
              <textarea
                value={texto}
                onChange={e => setTexto(e.target.value)}
                rows={12}
                style={{ width: '100%', resize: 'vertical', fontFamily: 'var(--font-sans)', lineHeight: 1.5 }}
                autoFocus
              />
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
                Cancelar
              </button>
              {/* <a> não aceita disabled: com a mensagem apagada, desligo o clique na mão. */}
              <a
                className="btn"
                style={{
                  flex: 2, justifyContent: 'center',
                  ...(vazio ? { pointerEvents: 'none', opacity: 0.5 } : null),
                }}
                href={`https://wa.me/${normalizarTelefone(loja.telefone)}?text=${encodeURIComponent(texto)}`}
                target="_blank" rel="noopener noreferrer"
                onClick={onClose}>
                <i className="ti ti-brand-whatsapp" aria-hidden="true"></i> Abrir WhatsApp
              </a>
            </div>
          </>
        )}
      </div>
    </div>
  );
}


/* ============================================================
   MODAL EDITAR SUPLEMENTO
   ============================================================ */
function ModalSuplemento({ s, onClose, onSave, busy }) {
  const [form, setForm] = useState({
    ...s,
    data_inicio: s.data_inicio ?? dataLocalISO(),
  });
  const [fotoFile, setFotoFile] = useState(null);
  const [fotoPreview, setFotoPreview] = useState(s.foto_url ?? null);

  function handleFotoChange(e) {
    const file = e.target.files?.[0] ?? null;
    setFotoFile(file);
    if (file) setFotoPreview(URL.createObjectURL(file));
  }

  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 100, padding: 16,
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        background: 'var(--white)', borderRadius: 12,
        maxWidth: 480, width: '100%', padding: 20,
        maxHeight: '90vh', overflowY: 'auto',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 500 }}>Editar suplemento</div>
          <button onClick={onClose} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 18, color: 'var(--text3)', padding: 4,
          }}>
            <i className="ti ti-x" aria-hidden="true"></i>
          </button>
        </div>

        <label className="form-lbl">Nome</label>
        <input value={form.nome} onChange={e => setForm({ ...form, nome: e.target.value })}
          placeholder="Ex: Vitamina D3 2000UI" autoFocus />

        {/* Posologia em linha inteira: é o campo que a paciente lê em destaque
            no card, e a instrução completa não cabe em meia largura. */}
        <label className="form-lbl" style={{ marginTop: 10 }}>Posologia</label>
        <input value={form.dose ?? ''} onChange={e => setForm({ ...form, dose: e.target.value })}
          placeholder="1 cápsula durante as principais refeições 3x/dia" />
        <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
          Escreva a instrução completa — é isso que aparece em destaque no app dela.
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
          <div>
            <label className="form-lbl">Horário</label>
            <input value={form.horario ?? ''} onChange={e => setForm({ ...form, horario: e.target.value })}
              placeholder="Café da manhã, 08:00…" />
          </div>
          <div>
            <label className="form-lbl">Data de início</label>
            <input type="date" value={form.data_inicio ?? ''} onChange={e => setForm({ ...form, data_inicio: e.target.value })} />
          </div>
        </div>

        <label className="form-lbl" style={{ marginTop: 10 }}>Observação (opcional)</label>
        <input value={form.obs ?? ''} onChange={e => setForm({ ...form, obs: e.target.value })}
          placeholder="Tomar em jejum, com gordura…" />

        <label className="form-lbl" style={{ marginTop: 10 }}>Foto do suplemento (opcional)</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4 }}>
          {fotoPreview && (
            <img src={fotoPreview} alt="preview" loading="lazy" decoding="async"
              style={{ width: 52, height: 52, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
          )}
          <input type="file" accept="image/*" onChange={handleFotoChange}
            style={{ flex: 1, fontSize: 12 }} />
        </div>

        <label style={{
          display: 'flex', alignItems: 'center', gap: 8,
          marginTop: 14, fontSize: 13, cursor: 'pointer',
        }}>
          <input type="checkbox" checked={!form.ativo}
            onChange={e => setForm({ ...form, ativo: !e.target.checked })} />
          Pausar (paciente não vê na lista do dia)
        </label>

        <label style={{
          display: 'flex', alignItems: 'center', gap: 8,
          marginTop: 10, fontSize: 13, cursor: 'pointer',
        }}>
          <input type="checkbox" checked={!!form.manipulado}
            onChange={e => setForm({ ...form, manipulado: e.target.checked })} />
          É fórmula manipulada (vai pra farmácia)
        </label>

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button className="btn-outline" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>
            Cancelar
          </button>
          <button className="btn" style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => onSave(form, fotoFile)} disabled={busy}>
            <i className="ti ti-check" aria-hidden="true"></i> {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    </div>
  );
}


/* ============================================================
   PDF DE PRESCRIÇÃO DE SUPLEMENTAÇÃO

   Diverge dos outros documentos do app (_RelatorioEvolucao,
   Checkins, Questionarios), que montam HTML e chamam print():
   aqui o jsPDF desenha em coordenadas e o .pdf baixa direto,
   sem passar pelo diálogo de impressão do navegador.

   FONTES: o jsPDF só traz as 14 padrão do PDF. Cormorant
   Garamond virou Times e Inter virou Helvetica — embutir as
   fontes de marca custaria ~250 kB de TTF por causa de um
   título. Consequência: o texto fica limitado ao CP1252, que
   cobre o português inteiro mas não emoji nem símbolo fora do
   Latin-1 (·, — e acentos estão cobertos).
   ============================================================ */

// Só os dados da paciente: a lista de suplementos vai completa no PDF anexado.
// Texto puro, sem encode: quem monta a URL do wa.me aplica encodeURIComponent
// (mesma divisão de mensagemAcesso.js).
function textoPrescricaoLoja({ pacienteNome, contato }) {
  return [
    'PRESCRIÇÃO DE SUPLEMENTAÇÃO', '',
    `Paciente: ${pacienteNome}`,
    `Contato: ${contato?.telefone || '—'}`, '',
    'Segue em anexo o PDF com os suplementos prescritos.', '',
    'Kelly Oliveira',
    'Nutricionista — CRN 3801',
  ].join('\n');
}

const FS_NOME = 10.5, LH_NOME = 12.6;
const FS_POS  = 10,   LH_POS  = 13.5;
const FS_MIN  = 8.25, LH_MIN  = 10.5;   // horário e observação
const PAD_V   = 9.75;                   // respiro acima e abaixo do item
const GAP_POS = 3;                      // nome → posologia
const GAP_MIN = 2.25;                   // posologia → horário → observação

export async function gerarPDFPrescricao({ pacienteNome, contato, suplementosAtivos, modo, carimbo, retornarArquivo = false }) {
  // Toda prescrição sai com o carimbo e a assinatura da Kelly (padrão).
  if (carimbo === undefined) carimbo = (await import('../../data/carimboAssinatura.js')).CARIMBO_ASSINATURA;
  // A lista chega PRONTA — quem recorta é o gerarPdf(), com o modo escolhido no
  // modal. Esta função não filtra mais nada: filtrar aqui de novo é o que fazia
  // o "Gerar PDF" ignorar a caixinha de manipulado e decidir por nome.
  const itens = suplementosAtivos;

  // Defensivo e silencioso: o modal já desabilita modo vazio e o botão exige
  // pelo menos um ativo, então isto não deveria ser alcançável. Um alert aqui
  // culparia a nutri por um estado que a tela não deixa ela alcançar.
  if (itens.length === 0) return;

  const p = await criarDocumento();
  const { doc, escrever, regua, caberOuQuebrar } = p;
  let y = TOPO;

  y = cabecalho(p, y, {
    sobrancelha: 'Essentia · Prescrição',
    titulo: modo.titulo,
    tamanhoTitulo: 22.5,
    dataEmissao: new Date().toLocaleDateString('pt-BR'),
  });

  y = cardPaciente(p, y, { pacienteNome, contato });

  // ── Lista de suplementos ──
  escrever(modo.secao.toUpperCase(), M, y,
    { estilo: 'bold', tamanho: 7.9, cor: BRONZE, charSpace: 1.1 });
  y += 4.5;
  regua(y, LINHA);
  y += 3;

  for (let i = 0; i < itens.length; i++) {
    const s = itens[i];

    // splitTextToSize mede com a fonte ATUAL do documento — por isso cada bloco
    // tem seu setFont/setFontSize antes da medição, e não depois.
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(FS_NOME);
    const linhasNome = doc.splitTextToSize(String(s.nome ?? ''), W);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(FS_POS);
    const linhasPos = s.dose ? doc.splitTextToSize(String(s.dose), W) : [];

    doc.setFontSize(FS_MIN);
    const linhasHor = s.horario ? doc.splitTextToSize(String(s.horario), W) : [];

    doc.setFont('helvetica', 'italic');
    const linhasObs = s.obs ? doc.splitTextToSize(String(s.obs), W) : [];

    // A fórmula reserva n * LH por bloco; o desenho consome FS + (n-1) * LH
    // para chegar à última linha de base. A diferença é a folga do descendente
    // da última linha — mesma regra que a versão anterior já usava.
    const alturaItem =
      PAD_V
      + FS_NOME + (linhasNome.length - 1) * LH_NOME
      + (linhasPos.length ? GAP_POS + linhasPos.length * LH_POS : 0)
      + (linhasHor.length ? GAP_MIN + linhasHor.length * LH_MIN : 0)
      + (linhasObs.length ? GAP_MIN + linhasObs.length * LH_MIN : 0)
      + PAD_V;

    // page-break-inside: avoid POR ITEM, nunca na lista inteira — um bloco
    // grande com avoid é tudo-ou-nada e empurra meia página em branco (a
    // mesma armadilha que o CSS anterior comentava).
    y = caberOuQuebrar(y, alturaItem);

    // Linha de base corrente: cada bloco avança yb, em vez de cada um
    // recalcular seu offset a partir do topo do item.
    let yb = y + PAD_V + FS_NOME;
    linhasNome.forEach((linha, k) => {
      escrever(linha, M, yb + k * LH_NOME, { estilo: 'bold', tamanho: FS_NOME });
    });
    yb += (linhasNome.length - 1) * LH_NOME;

    // Posologia (a coluna `dose`): sem itálico e em TINTA cheia — é a instrução
    // que a paciente vai seguir, não um comentário. Os defaults de escrever()
    // já são normal/TINTA, então só o tamanho é passado.
    if (linhasPos.length) {
      yb += GAP_POS + FS_POS;
      linhasPos.forEach((linha, k) => {
        escrever(linha, M, yb + k * LH_POS, { tamanho: FS_POS });
      });
      yb += (linhasPos.length - 1) * LH_POS;
    }

    if (linhasHor.length) {
      yb += GAP_MIN + FS_MIN;
      linhasHor.forEach((linha, k) => {
        escrever(linha, M, yb + k * LH_MIN, { tamanho: FS_MIN, cor: SEPIA });
      });
      yb += (linhasHor.length - 1) * LH_MIN;
    }

    // O itálico volta a ter dono: marca a observação, como nos dois cards.
    if (linhasObs.length) {
      yb += GAP_MIN + FS_MIN;
      linhasObs.forEach((linha, k) => {
        escrever(linha, M, yb + k * LH_MIN, { estilo: 'italic', tamanho: FS_MIN, cor: SEPIA });
      });
    }

    y += alturaItem;
    if (i < itens.length - 1) regua(y, LINHA2);   // .sup-item:last-child sem borda
  }

  rodape(p, y, { carimbo });

  // O prefixo vem do modo (prescricao-suplementacao / -manipulados / -completa),
  // e é aqui que o objeto se abre: o nomeArquivoPdf() recebe a string pronta.
  // Não é detalhe: com um nome só, gerar dois recortes para a mesma paciente
  // deixaria "(1)" na pasta de Downloads, sem dizer qual é qual.
  const nomeArquivo = nomeArquivoPdf(modo.slug, pacienteNome);
  // retornarArquivo: quem chama quer o PDF na mão (para compartilhar), e não
  // um download. O padrão continua sendo salvar, como sempre foi.
  if (retornarArquivo) return { blob: doc.output('blob'), nome: nomeArquivo };
  doc.save(nomeArquivo);
}

/** Lista "A", "A e B" ou "A, B e C". */
function juntarNomes(nomes) {
  if (nomes.length <= 1) return nomes.join('');
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

/** Prescrição com um ou mais shots escolhidos (nomes em PRODUTOS_SHOT), em um só PDF. */
export function prescricaoShots(nomes) {
  const escolhidos = PRODUTOS_SHOT.filter(p => nomes.includes(p.nome));
  const lista = escolhidos.map(p => p.nome);
  return {
    itens: escolhidos.map(p => p.item),
    modo: {
      id: lista.join('-').toLowerCase(),
      titulo: `Prescrição ${juntarNomes(lista)}`,
      secao: lista.length > 1 ? 'Produtos prescritos' : 'Produto prescrito',
      slug: `prescricao-${lista.join('-').toLowerCase()}`,
    },
  };
}
