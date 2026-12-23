import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase.js';
import { useSession } from '../../lib/session.jsx';
import { ativarNotificacoes, desativarNotificacoes } from '../../lib/push.js';
import { gravar } from '../../lib/gravar.js';
import Secretaria from './_Secretaria.jsx';
import { MODELOS_PADRAO, ROTULOS_MODELOS, modeloDe, modelosParaGravar } from '../../lib/modelosMensagem.js';

import { confirmar as confirmarJanela, avisar as avisarJanela } from '../../lib/dialogos.js';
const TIPOGRAFIAS = [
  { id: 'classica',  nome: 'Clássica',  desc: 'Cormorant + Inter — elegante e atemporal' },
  { id: 'modern',    nome: 'Modern',    desc: 'Manrope — geométrica e contemporânea' },
  { id: 'minimal',   nome: 'Minimal',   desc: 'Inter — limpa e funcional' },
  { id: 'romantica', nome: 'Romântica', desc: 'Playfair + Lato — feminina e suave' },
];

const PALETAS_PRONTAS = [
  { nome: 'Dourado Essentia', primaria: '#a08456', secundaria: '#c9a96e' },
  { nome: 'Rose Gold',        primaria: '#b76e79', secundaria: '#d4a5a5' },
  { nome: 'Verde Sálvia',     primaria: '#5e7a6b', secundaria: '#9bb19f' },
  { nome: 'Terracota',        primaria: '#a0613f', secundaria: '#d4926a' },
  { nome: 'Lavanda',          primaria: '#8e7aa3', secundaria: '#bca8c9' },
  { nome: 'Azul Sereno',      primaria: '#5a7a99', secundaria: '#9fb5cc' },
];

export default function Personalizacao() {
  const { user, profile } = useSession();
  const [form, setForm] = useState({
    marca_nome: 'Essentia',
    marca_subtitulo: '',
    logo_url: null,
    cor_texto_sidebar: '',  // vazio = auto-calcula contraste
    nome: '',               // nome de exibição da nutri (aparece pras pacientes)
    foto_url: null,         // foto de perfil da nutri
    cor_primaria: '#a08456',
    cor_secundaria: '#c9a96e',
    tipografia: 'classica',
    farmacia_email: '',     // destino dos envios de fórmula
    farmacia_email_2: '',   // segundo destino (opcional)
    contabilidade_nome: '',
    contabilidade_whatsapp: '',
    farmacia_nome: '',      // nome da farmácia (saudação do e-mail)
    modelos: { ...MODELOS_PADRAO }, // textos das mensagens de WhatsApp (remarcação, cancelamento, cobrança)
  });
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setForm({
      marca_nome: profile.marca_nome ?? 'Essentia',
      marca_subtitulo: profile.marca_subtitulo ?? '',
      logo_url: profile.logo_url ?? null,
      cor_texto_sidebar: profile.cor_texto_sidebar ?? '',
      nome: profile.nome ?? '',
      foto_url: profile.foto_url ?? null,
      cor_primaria: profile.cor_primaria ?? '#a08456',
      cor_secundaria: profile.cor_secundaria ?? '#c9a96e',
      tipografia: profile.tipografia ?? 'classica',
      farmacia_email: profile.farmacia_email ?? '',
      farmacia_email_2: profile.farmacia_email_2 ?? '',
      contabilidade_nome: profile.contabilidade_nome ?? '',
      contabilidade_whatsapp: profile.contabilidade_whatsapp ?? '',
      farmacia_nome: profile.farmacia_nome ?? '',
      modelos: Object.fromEntries(Object.keys(MODELOS_PADRAO).map(k => [k, modeloDe(profile.mensagens_modelos, k)])),
    });
  }, [profile]);

  async function salvar() {
    setErro(null); setFeedback(null);
    if (!form.marca_nome.trim()) return setErro('Informe o nome da marca.');
    setBusy(true);
    const r = await gravar(supabase.from('nutris').update({
      marca_nome: form.marca_nome.trim(),
      marca_subtitulo: form.marca_subtitulo.trim() || null,
      logo_url: form.logo_url,
      cor_texto_sidebar: form.cor_texto_sidebar?.trim() || null,
      nome: form.nome?.trim() || profile?.nome || 'Sua nutri',
      foto_url: form.foto_url,
      cor_primaria: form.cor_primaria,
      cor_secundaria: form.cor_secundaria,
      tipografia: form.tipografia,
      farmacia_email: form.farmacia_email.trim() || null,
      farmacia_nome:  form.farmacia_nome.trim()  || null,
      // Só manda a coluna se ela existe no banco (profile a traz) ou se há valor:
      // sem a migração, salvar o resto da personalização continua funcionando.
      ...(('contabilidade_whatsapp' in (profile ?? {})) || form.contabilidade_whatsapp.trim()
        ? { contabilidade_nome: form.contabilidade_nome.trim() || null,
            contabilidade_whatsapp: form.contabilidade_whatsapp.trim() || null } : {}),
      // Textos das mensagens: só grava se a coluna existe (migration 2026-12-23) ou se ela mudou algum texto.
      ...(('mensagens_modelos' in (profile ?? {})) || modelosParaGravar(form.modelos)
        ? { mensagens_modelos: modelosParaGravar(form.modelos) } : {}),
      ...(('farmacia_email_2' in (profile ?? {})) || form.farmacia_email_2.trim()
        ? { farmacia_email_2: form.farmacia_email_2.trim() || null } : {}),
    }).eq('id', user.id), { rotulo: 'salvar a personalização' });
    setBusy(false);
    if (!r.ok) return setErro(r.msg);
    setFeedback('Personalização salva! Recarregue a página pra ver tudo aplicado.');
  }

  async function aplicarPaleta(p) {
    setForm(f => ({ ...f, cor_primaria: p.primaria, cor_secundaria: p.secundaria }));
    // aplica preview imediato (cobertura completa via useEffect abaixo)
  }

  async function uploadLogo(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return avisarJanela('Imagem muito grande (máx 2 MB).');
    setUploading(true);

    // Remove logo antiga se existir
    if (form.logo_url) {
      try {
        const u = new URL(form.logo_url);
        const oldPath = u.pathname.split('/logos/')[1];
        if (oldPath) await supabase.storage.from('logos').remove([oldPath]);
      } catch { /* ignore */ }
    }

    const ext = (file.name.split('.').pop() || 'png').toLowerCase();
    const path = `${user.id}/${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('logos')
      .upload(path, file, { contentType: file.type, upsert: true });
    if (upErr) {
      setUploading(false);
      return avisarJanela('Erro no upload: ' + upErr.message);
    }
    const { data } = supabase.storage.from('logos').getPublicUrl(path);
    setForm(f => ({ ...f, logo_url: data.publicUrl }));
    setUploading(false);
  }

  async function removerLogo() {
    if (!(await confirmarJanela('Remover logo?'))) return;
    setForm(f => ({ ...f, logo_url: null }));
  }

  async function uploadFoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return avisarJanela('Imagem muito grande (máx 2 MB).');
    setUploading(true);

    if (form.foto_url) {
      try {
        const u = new URL(form.foto_url);
        const oldPath = u.pathname.split('/logos/')[1];
        if (oldPath) await supabase.storage.from('logos').remove([oldPath]);
      } catch { /* ignore */ }
    }

    const ext = (file.name.split('.').pop() || 'png').toLowerCase();
    const path = `${user.id}/foto_${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('logos')
      .upload(path, file, { contentType: file.type, upsert: true });
    if (upErr) {
      setUploading(false);
      return avisarJanela('Erro no upload: ' + upErr.message);
    }
    const { data } = supabase.storage.from('logos').getPublicUrl(path);
    setForm(f => ({ ...f, foto_url: data.publicUrl }));
    setUploading(false);
  }

  async function removerFoto() {
    if (!(await confirmarJanela('Remover foto?'))) return;
    setForm(f => ({ ...f, foto_url: null }));
  }

  // Aplica preview ao vivo das mudanças de cor/tipografia
  // IMPORTANTE: só roda quando profile JÁ carregou — senão sobrescreve com
  // os defaults do form e a sidebar perde a personalização atual brevemente.
  useEffect(() => {
    if (!profile) return;
    const r = document.documentElement;
    r.style.setProperty('--gold-deep', form.cor_primaria);
    r.style.setProperty('--amber',     form.cor_secundaria);
    r.style.setProperty('--gold',      form.cor_secundaria);
    r.style.setProperty('--dark',      form.cor_primaria);
    if (form.cor_texto_sidebar) {
      r.style.setProperty('--dark-text', form.cor_texto_sidebar);
    }
    r.dataset.tipografia = form.tipografia;
  }, [profile, form.cor_primaria, form.cor_secundaria, form.tipografia, form.cor_texto_sidebar]);

  return (
    <>
      <style>{`
        .personalizacao-grid {
          display: grid;
          grid-template-columns: minmax(0,1fr) 320px;
          gap: 20px;
        }
        @media (max-width: 768px) {
          .personalizacao-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
      <div className="page-title">Personalização</div>
      <div className="page-sub">Deixe o app com a cara da sua marca — sem mexer em código</div>

      <div className="personalizacao-grid">
        <div>
          {/* Marca */}
          <div className="card" style={{ padding: 18, marginBottom: 14 }}>
            <div className="card-title" style={{ marginBottom: 10 }}>Marca</div>

            <label className="form-lbl">Nome da marca · aparece em CIMA da sidebar e na tela de Login</label>
            <input value={form.marca_nome} onChange={e => setForm(f => ({ ...f, marca_nome: e.target.value }))}
              placeholder="Ex: Essentia, Nutri Ana, Sara Dias..." />
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, fontStyle: 'italic' }}>
              Substitui o "ESSENTIA" no topo da sidebar e na tela de Login das suas pacientes.
            </div>

            <label className="form-lbl" style={{ marginTop: 14 }}>Subtítulo · aparece EMBAIXO do nome na sidebar</label>
            <input value={form.marca_subtitulo} onChange={e => setForm(f => ({ ...f, marca_subtitulo: e.target.value }))}
              placeholder='Ex: "Painel da Nutri", "Nutrição estratégica", "by Sara Dias"' />
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, fontStyle: 'italic' }}>
              Substitui o "Painel da Nutri" embaixo do nome da marca. Deixa vazio se não quiser texto extra.
            </div>

            <label className="form-lbl" style={{ marginTop: 14 }}>Logo</label>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: 12, border: '0.5px dashed var(--border)',
              borderRadius: 10, background: 'var(--bg2)',
            }}>
              {form.logo_url ? (
                <img src={form.logo_url} alt="Logo" loading="lazy" decoding="async" style={{
                  width: 60, height: 60, objectFit: 'contain',
                  background: 'var(--white)', borderRadius: 8, padding: 4,
                }} />
              ) : (
                <div style={{
                  width: 60, height: 60, borderRadius: 8,
                  background: 'var(--white)', display: 'flex',
                  alignItems: 'center', justifyContent: 'center',
                  color: 'var(--text3)', fontSize: 11, fontWeight: 500,
                }}>Sem logo</div>
              )}
              <div style={{ flex: 1 }}>
                <input type="file" accept="image/*" onChange={uploadLogo}
                  disabled={uploading}
                  style={{ fontSize: 12 }} />
                <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
                  PNG ou SVG · máx 2 MB · ideal 300×300px
                </div>
              </div>
              {form.logo_url && (
                <button onClick={removerLogo}
                  style={{
                    background: 'none', border: '0.5px solid var(--red)',
                    borderRadius: 6, padding: '4px 8px',
                    color: 'var(--red)', cursor: 'pointer', fontSize: 12,
                  }}>
                  <i className="ti ti-trash" aria-hidden="true"></i> Remover
                </button>
              )}
            </div>
          </div>

          {/* Meu perfil — nome e foto que aparecem PRAS PACIENTES */}
          <div className="card" style={{ padding: 18, marginBottom: 14 }}>
            <div className="card-title" style={{ marginBottom: 4 }}>Meu perfil</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>
              Como você aparece <strong>pras suas pacientes</strong> no chat, feed e banners.
              <br />Diferente da marca (que aparece na sidebar e Login).
            </div>

            <label className="form-lbl">Seu nome (aparece pras pacientes)</label>
            <input value={form.nome} onChange={e => setForm(f => ({ ...f, nome: e.target.value }))}
              placeholder='Ex: "Dra. Kelly Oliveira", "Sara Dias", "Nutri Ana"' />
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, fontStyle: 'italic' }}>
              Aparece como remetente no chat e nos comentários do feed da paciente.
            </div>

            <label className="form-lbl" style={{ marginTop: 14 }}>Sua foto de perfil</label>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: 12, border: '0.5px dashed var(--border)',
              borderRadius: 10, background: 'var(--bg2)',
            }}>
              {form.foto_url ? (
                <img src={form.foto_url} alt="Foto"
                  loading="lazy" decoding="async"
                  style={{
                    width: 60, height: 60, borderRadius: '50%', objectFit: 'cover',
                    background: 'var(--white)',
                  }} />
              ) : (
                <div style={{
                  width: 60, height: 60, borderRadius: '50%',
                  background: 'var(--white)', display: 'flex',
                  alignItems: 'center', justifyContent: 'center',
                  color: 'var(--text3)', fontSize: 11, fontWeight: 500,
                }}>Sem foto</div>
              )}
              <div style={{ flex: 1 }}>
                <input type="file" accept="image/*" onChange={uploadFoto}
                  disabled={uploading}
                  style={{ fontSize: 12 }} />
                <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
                  JPG, PNG ou SVG · máx 2 MB · ideal quadrada (300×300px)
                </div>
              </div>
              {form.foto_url && (
                <button onClick={removerFoto}
                  style={{
                    background: 'none', border: '0.5px solid var(--red)',
                    borderRadius: 6, padding: '4px 8px',
                    color: 'var(--red)', cursor: 'pointer', fontSize: 12,
                  }}>
                  <i className="ti ti-trash" aria-hidden="true"></i> Remover
                </button>
              )}
            </div>
          </div>

          <Secretaria />

          {/* Farmácia de manipulação — destino dos envios de fórmula */}
          <div className="card" style={{ padding: 18, marginBottom: 14 }}>
            <div className="card-title" style={{ marginBottom: 4 }}>Farmácia de manipulação</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>
              Para onde vão as fórmulas quando você usa <strong>"Enviar para farmácia"</strong> na aba Suplementação de cada paciente.
            </div>

            <label className="form-lbl">E-mail da farmácia</label>
            <input type="email" value={form.farmacia_email}
              onChange={e => setForm(f => ({ ...f, farmacia_email: e.target.value }))}
              placeholder="farmacia@exemplo.com" />

            <label className="form-lbl" style={{ marginTop: 14 }}>Segundo e-mail da farmácia (opcional)</label>
            <input type="email" value={form.farmacia_email_2}
              onChange={e => setForm(f => ({ ...f, farmacia_email_2: e.target.value }))}
              placeholder="outro@exemplo.com" />
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, fontStyle: 'italic' }}>
              Se preencher, a fórmula é enviada para os dois e-mails.
            </div>

            <label className="form-lbl" style={{ marginTop: 14 }}>Nome da farmácia (opcional)</label>
            <input value={form.farmacia_nome}
              onChange={e => setForm(f => ({ ...f, farmacia_nome: e.target.value }))}
              placeholder="Ex: Manipula Belém" />
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, fontStyle: 'italic' }}>
              Usado só na saudação do e-mail pra farmácia. Deixe vazio se preferir.
            </div>
          </div>

          {/* Contabilidade — destino dos dados da nota fiscal */}
          <div className="card" style={{ padding: 18, marginBottom: 14 }}>
            <div className="card-title" style={{ marginBottom: 4 }}>Contabilidade</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>
              Para onde vão os dados das notas fiscais quando você toca em <strong>"Enviar à contabilidade"</strong> (Agenda e Financeiro). O WhatsApp abre com a mensagem pronta; você só envia.
            </div>
            <label className="form-lbl">Nome da contabilidade (opcional)</label>
            <input value={form.contabilidade_nome}
              onChange={e => setForm(f => ({ ...f, contabilidade_nome: e.target.value }))}
              placeholder="Ex: Escritax Serviços Contábeis" />
            <label className="form-lbl" style={{ marginTop: 14 }}>WhatsApp da contabilidade</label>
            <input type="tel" value={form.contabilidade_whatsapp}
              onChange={e => setForm(f => ({ ...f, contabilidade_whatsapp: e.target.value }))}
              placeholder="+55 41 99999-9999" />
          </div>

          {/* Mensagens do WhatsApp — textos editáveis */}
          <div className="card" style={{ padding: 18, marginBottom: 14 }}>
            <div className="card-title" style={{ marginBottom: 4 }}>Mensagens do WhatsApp</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>
              Textos que a secretária envia com um toque. Os trechos entre chaves são trocados na hora do envio
              (nome da paciente, data da consulta, valor…). A secretária sempre confere antes de enviar.
            </div>
            {Object.keys(MODELOS_PADRAO).map(k => (
              <div key={k} style={{ marginBottom: 14 }}>
                <label className="form-lbl">{ROTULOS_MODELOS[k].titulo}</label>
                <textarea rows={k.startsWith('confirmacao_') ? 2 : 4} value={form.modelos[k]}
                  onChange={e => setForm(f => ({ ...f, modelos: { ...f.modelos, [k]: e.target.value } }))} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
                  {ROTULOS_MODELOS[k].marcadores && (
                    <span style={{ fontSize: 11, color: 'var(--text3)' }}>Marcadores: {ROTULOS_MODELOS[k].marcadores}</span>
                  )}
                  {form.modelos[k] !== MODELOS_PADRAO[k] && (
                    <button type="button" className="btn-outline" style={{ fontSize: 11 }}
                      onClick={() => setForm(f => ({ ...f, modelos: { ...f.modelos, [k]: MODELOS_PADRAO[k] } }))}>
                      Voltar ao texto padrão
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Cores */}
          <div className="card" style={{ padding: 18, marginBottom: 14 }}>
            <div className="card-title" style={{ marginBottom: 10 }}>Cores</div>

            <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1, fontWeight: 500 }}>
              Paletas prontas
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 16 }}>
              {PALETAS_PRONTAS.map(p => (
                <button key={p.nome} onClick={() => aplicarPaleta(p)}
                  style={{
                    background: 'var(--white)',
                    border: '0.5px solid var(--border)',
                    borderRadius: 8, padding: 8, cursor: 'pointer',
                    fontFamily: 'var(--font-sans)', textAlign: 'left',
                  }}>
                  <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
                    <span style={{ width: 18, height: 18, borderRadius: 4, background: p.primaria, display: 'block' }}></span>
                    <span style={{ width: 18, height: 18, borderRadius: 4, background: p.secundaria, display: 'block' }}></span>
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 500 }}>{p.nome}</div>
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label className="form-lbl">Cor primária</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="color" value={form.cor_primaria}
                    onChange={e => setForm(f => ({ ...f, cor_primaria: e.target.value }))}
                    style={{ width: 50, height: 36, padding: 0, border: '0.5px solid var(--border)', borderRadius: 6, cursor: 'pointer' }} />
                  <input value={form.cor_primaria}
                    onChange={e => setForm(f => ({ ...f, cor_primaria: e.target.value }))}
                    style={{ flex: 1, fontFamily: 'monospace', fontSize: 13 }} />
                </div>
              </div>
              <div>
                <label className="form-lbl">Cor secundária</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="color" value={form.cor_secundaria}
                    onChange={e => setForm(f => ({ ...f, cor_secundaria: e.target.value }))}
                    style={{ width: 50, height: 36, padding: 0, border: '0.5px solid var(--border)', borderRadius: 6, cursor: 'pointer' }} />
                  <input value={form.cor_secundaria}
                    onChange={e => setForm(f => ({ ...f, cor_secundaria: e.target.value }))}
                    style={{ flex: 1, fontFamily: 'monospace', fontSize: 13 }} />
                </div>
              </div>
            </div>

            {/* Cor do texto da sidebar — override manual */}
            <div style={{ marginTop: 16, padding: 14, background: 'var(--bg2)', borderRadius: 10 }}>
              <label className="form-lbl" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Cor do texto da sidebar · opcional</span>
                {form.cor_texto_sidebar && (
                  <button type="button"
                    onClick={() => setForm(f => ({ ...f, cor_texto_sidebar: '' }))}
                    style={{
                      background: 'none', border: 'none', cursor: 'pointer',
                      color: 'var(--gold-deep)', fontSize: 11, fontWeight: 500,
                      textTransform: 'none', letterSpacing: 0,
                    }}>
                    ↻ Voltar pro automático
                  </button>
                )}
              </label>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input type="color" value={form.cor_texto_sidebar || '#ffffff'}
                  onChange={e => setForm(f => ({ ...f, cor_texto_sidebar: e.target.value }))}
                  style={{ width: 50, height: 36, padding: 0, border: '0.5px solid var(--border)', borderRadius: 6, cursor: 'pointer' }} />
                <input value={form.cor_texto_sidebar}
                  onChange={e => setForm(f => ({ ...f, cor_texto_sidebar: e.target.value }))}
                  placeholder="vazio = automático"
                  style={{ flex: 1, fontFamily: 'monospace', fontSize: 13 }} />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 6, lineHeight: 1.5 }}>
                Por padrão o app escolhe sozinho (preto se a primária for clara, branco se for escura).
                Se quiser forçar uma cor específica pro texto "Visão geral", "Pacientes" etc, escolhe aqui.
              </div>
            </div>
          </div>

          {/* Tipografia */}
          <div className="card" style={{ padding: 18 }}>
            <div className="card-title" style={{ marginBottom: 10 }}>Tipografia</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
              {TIPOGRAFIAS.map(t => {
                const ativo = form.tipografia === t.id;
                return (
                  <button key={t.id} onClick={() => setForm(f => ({ ...f, tipografia: t.id }))}
                    style={{
                      background: ativo ? 'var(--amber-bg, var(--bg2))' : 'var(--white)',
                      border: `0.5px solid ${ativo ? 'var(--gold-deep)' : 'var(--border)'}`,
                      borderWidth: ativo ? 2 : 1,
                      borderRadius: 10, padding: 14, cursor: 'pointer',
                      fontFamily: 'var(--font-sans)', textAlign: 'left',
                    }}>
                    <div style={{
                      fontSize: 18, fontWeight: 500, marginBottom: 4,
                      fontFamily: previewFontPara(t.id),
                    }}>{t.nome}</div>
                    <div style={{ fontSize: 11, color: 'var(--text3)', lineHeight: 1.4 }}>{t.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Preview à direita */}
        <div>
          <div className="section-label" style={{ marginBottom: 8 }}>Preview ao vivo</div>
          <div style={{
            background: 'var(--bg)', border: '0.5px solid var(--border)',
            borderRadius: 12, padding: 18, position: 'sticky', top: 16,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
              {form.logo_url ? (
                <img src={form.logo_url} alt="" loading="lazy" decoding="async" style={{ width: 36, height: 36, objectFit: 'contain' }} />
              ) : (
                <div style={{
                  width: 36, height: 36, borderRadius: '50%',
                  background: form.cor_primaria,
                }}></div>
              )}
              <div>
                <div style={{
                  fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 500,
                }}>{form.marca_nome}</div>
                {form.marca_subtitulo && (
                  <div style={{ fontSize: 10, color: 'var(--text3)' }}>{form.marca_subtitulo}</div>
                )}
              </div>
            </div>

            <div style={{
              padding: '10px 14px', borderRadius: 8,
              background: form.cor_primaria, color: '#fff',
              fontSize: 13, fontWeight: 500, marginBottom: 8,
              textAlign: 'center',
            }}>
              Botão primário
            </div>
            <div style={{
              padding: '10px 14px', borderRadius: 8,
              background: 'transparent',
              border: `0.5px solid ${form.cor_secundaria}`,
              color: form.cor_secundaria,
              fontSize: 13, fontWeight: 500, marginBottom: 14,
              textAlign: 'center',
            }}>
              Botão secundário
            </div>

            <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 6, fontWeight: 500, textTransform: 'uppercase', letterSpacing: 1 }}>
              Tipografia
            </div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 22, lineHeight: 1.2 }}>
              Bom dia, Ana
            </div>
            <div style={{ fontFamily: 'var(--font-sans)', fontSize: 13, color: 'var(--text2)', marginTop: 4 }}>
              Texto de corpo · Inter / Manrope / Lato
            </div>

            <div style={{ marginTop: 16, fontSize: 11, color: 'var(--text3)', lineHeight: 1.5 }}>
              ✨ As mudanças aparecem na hora no painel. Pra ver no app da paciente, peça pra ela recarregar.
            </div>
          </div>
        </div>
      </div>

      <NotificacoesCard />

      {/* Banner GRANDE de sucesso (aparece após salvar) */}
      {feedback && (
        <div style={{
          marginTop: 18, padding: '20px 24px',
          background: 'linear-gradient(135deg, #fff3b8, #ffe88a)',
          border: '2px solid #c9a233',
          borderRadius: 14,
          display: 'flex', alignItems: 'center', gap: 16,
          boxShadow: '0 6px 20px rgba(201,162,51,0.18)',
        }}>
          <div style={{
            width: 48, height: 48, borderRadius: '50%',
            background: '#c9a233', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <i className="ti ti-refresh" style={{ fontSize: 26 }} aria-hidden="true"></i>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: '#5a4500', marginBottom: 4 }}>
              ✅ Personalização salva!
            </div>
            <div style={{ fontSize: 14, color: '#5a4500', lineHeight: 1.5 }}>
              <strong>Aperte F5 (ou Cmd+R no Mac)</strong> agora pra ver tudo aplicado no painel.
              Sem isso, algumas mudanças ficam invisíveis até a próxima atualização da página.
            </div>
          </div>
          <button onClick={() => window.location.reload()}
            style={{
              background: '#5a4500', color: '#fff',
              padding: '10px 18px', borderRadius: 8,
              fontSize: 13, fontWeight: 600, cursor: 'pointer',
              border: 'none', whiteSpace: 'nowrap',
              fontFamily: 'var(--font-sans)',
            }}>
            <i className="ti ti-refresh" style={{ marginRight: 6 }} aria-hidden="true"></i>
            Recarregar agora
          </button>
        </div>
      )}

      {/* Salvar */}
      <div style={{
        marginTop: 18, padding: 14,
        background: 'var(--white)', borderRadius: 12,
        border: '0.5px solid var(--border)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14,
        position: 'sticky', bottom: 16,
      }}>
        <div style={{ flex: 1 }}>
          {erro && <div style={{ color: 'var(--red)', fontSize: 13 }}>{erro}</div>}
        </div>
        <button className="btn" onClick={salvar} disabled={busy}>
          <i className="ti ti-device-floppy" aria-hidden="true"></i> {busy ? 'Salvando...' : 'Salvar personalização'}
        </button>
      </div>
    </>
  );
}

/* ────────────────────────────────────────────
   Card de notificações push (somente nutri)
   ──────────────────────────────────────────── */
function NotificacoesCard() {
  const suporte =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const [ativo, setAtivo] = useState(false);   // o navegador tem inscrição
  const [banco, setBanco] = useState(null);    // null = ainda não sabemos
  const [permissao, setPermissao] = useState(suporte ? Notification.permission : 'unsupported');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busyTeste, setBusyTeste] = useState(false);
  const [msgTeste, setMsgTeste] = useState(null);

  /**
   * Estado do card = navegador CRUZADO com banco, nunca só o navegador.
   *
   * Sozinho, o getSubscription() pinta "Ativas neste dispositivo" em verde
   * mesmo quando não existe linha em push_subscriptions — e nesse estado
   * nenhum push pode chegar. É justamente a divergência que precisa aparecer.
   *
   * Os awaits ficam em sequência dentro de uma função só, sem fire-and-forget:
   * é o padrão que não disputa o lock de auth (ver iniciarTokenPush em push.js).
   */
  async function revalidar() {
    if (!suporte) return;

    let sub;
    try {
      const reg = await navigator.serviceWorker.ready;
      sub = await reg.pushManager.getSubscription();
    } catch (err) {
      setMsg({ tipo: 'erro', texto: 'Não foi possível ler o service worker: ' + err.message });
      return;
    }
    setAtivo(!!sub);
    setPermissao(Notification.permission);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setBanco(null); return; }

    const { count: naConta } = await supabase
      .from('push_subscriptions')
      .select('endpoint', { count: 'exact', head: true })
      .eq('user_id', user.id);

    let esteAparelho = 0;
    if (sub) {
      const { count } = await supabase
        .from('push_subscriptions')
        .select('endpoint', { count: 'exact', head: true })
        .eq('endpoint', sub.endpoint);
      esteAparelho = count ?? 0;
    }
    setBanco({ naConta: naConta ?? 0, esteAparelho });
  }

  useEffect(() => {
    // A regra mira setState síncrono no corpo do efeito; aqui todo setState
    // acontece depois de um await, então a cascata que ela previne não existe.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    revalidar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suporte]);

  // Navegador inscrito, banco sem este endpoint: o card mostrava verde e nada
  // chegava. Este é o estado que o cruzamento existe para revelar.
  const divergente = ativo && banco != null && banco.esteAparelho === 0;

  async function handleAtivar() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await ativarNotificacoes();
      setMsg({
        tipo: 'ok',
        texto: r.reaproveitada
          ? 'Notificações ativadas. Este aparelho já tinha inscrição — o registro no banco foi atualizado, não recriado.'
          : 'Notificações ativadas — inscrição nova neste dispositivo.',
      });
    } catch (err) {
      setMsg({ tipo: 'erro', texto: err.message });
    } finally {
      setBusy(false);
      await revalidar();
    }
  }

  async function handleDesativar() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await desativarNotificacoes();
      if (r.removidas === 0) {
        setMsg({
          tipo: 'aviso',
          texto: 'O navegador parou de receber, mas nenhuma linha foi removida do banco — ou já não havia nenhuma, ou a exclusão foi bloqueada.',
        });
      } else if (r.via === 'user_id') {
        setMsg({
          tipo: 'ok',
          texto: `Notificações desativadas. Este aparelho não tinha inscrição ativa, então foram removidas ${r.removidas ?? '?'} assinatura(s) da conta — inclusive de outros aparelhos.`,
        });
      } else {
        setMsg({ tipo: 'ok', texto: 'Notificações desativadas neste dispositivo.' });
      }
    } catch (err) {
      setMsg({ tipo: 'erro', texto: err.message });
    } finally {
      setBusy(false);
      await revalidar();
    }
  }

  async function enviarTeste() {
    setMsgTeste(null);
    setBusyTeste(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const { data: { user } } = await supabase.auth.getUser();
      if (!session?.access_token || !user) throw new Error('Sessão não encontrada.');

      const res = await fetch('/.netlify/functions/send-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          user_id: user.id,
          payload: { title: 'Essentia', body: 'Notificação de teste funcionando', url: '/nutri/visao' },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `Erro ${res.status}`);
      // res.ok só diz que a função respondeu — não que algo chegou. Com zero
      // dispositivos inscritos nada é entregue, e pintar isso de sucesso
      // esconde justamente a falha que este botão existe para revelar.
      const n = json.enviados ?? 0;
      setMsgTeste(n > 0
        ? { tipo: 'ok',   texto: `Enviada! (${n} dispositivo${n !== 1 ? 's' : ''})` }
        : { tipo: 'erro', texto: 'Nenhum dispositivo registrado — nada foi entregue. Ative as notificações neste aparelho e tente de novo.' });
    } catch (err) {
      setMsgTeste({ tipo: 'erro', texto: err.message });
    } finally {
      setBusyTeste(false);
    }
  }

  // Verde só quando navegador E banco concordam. Divergência é âmbar, nunca
  // verde: dizer "Ativas" com o banco vazio é o erro que estava na tela.
  const saudavel = ativo && !divergente;
  const corBorda = divergente
    ? 'var(--gold-deep, #a08456)'
    : saudavel
    ? 'var(--green, #3a7a46)'
    : 'var(--border)';
  const bgTopo = divergente ? 'var(--amber-bg, #fdf8ee)' : saudavel ? '#f0fdf4' : 'var(--bg2)';

  const subtitulo = !suporte
    ? 'Não suportado neste navegador'
    : divergente
    ? 'Inscrito neste navegador, mas ausente do banco — nada chega'
    : saudavel
    ? 'Ativas neste dispositivo'
    : banco && banco.naConta > 0
    ? `Desativadas aqui — a conta tem ${banco.naConta} assinatura(s) em outros aparelhos`
    : 'Desativadas neste dispositivo';

  return (
    <div style={{
      marginTop: 20,
      border: `1px solid ${corBorda}`,
      borderRadius: 12,
      overflow: 'hidden',
      background: 'var(--white)',
    }}>
      {/* Topo colorido */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 18px',
        background: bgTopo,
        borderBottom: `0.5px solid ${corBorda}`,
      }}>
        <div style={{
          width: 36, height: 36, borderRadius: 9, flexShrink: 0,
          background: divergente ? 'var(--gold-deep, #a08456)' : saudavel ? 'var(--green, #3a7a46)' : 'var(--bg)',
          border: `1px solid ${corBorda}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <i
            className={`ti ti-${divergente ? 'bell-exclamation' : saudavel ? 'bell-ringing' : 'bell-off'}`}
            style={{ fontSize: 17, color: divergente || saudavel ? '#fff' : 'var(--text3)' }}
            aria-hidden="true"
          />
        </div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--dark)', lineHeight: 1.2 }}>
            Notificações push
          </div>
          <div style={{
            fontSize: 11, marginTop: 2,
            color: divergente
              ? 'var(--gold-deep, #a08456)'
              : saudavel
              ? 'var(--green, #3a7a46)'
              : 'var(--text3)',
          }}>
            {subtitulo}
          </div>
        </div>
        {(saudavel || divergente) && (
          <span style={{
            marginLeft: 'auto', fontSize: 10, fontWeight: 700,
            letterSpacing: '.06em', textTransform: 'uppercase',
            color: divergente ? 'var(--gold-deep, #a08456)' : 'var(--green, #3a7a46)',
            background: divergente ? 'var(--amber-bg, #fdf8ee)' : '#dcfce7',
            border: divergente ? '0.5px solid var(--gold-deep, #a08456)' : 'none',
            borderRadius: 6, padding: '3px 8px',
          }}>
            {divergente ? 'Divergente' : 'Ativo'}
          </span>
        )}
      </div>

      {/* Corpo */}
      <div style={{ padding: '14px 18px' }}>
        <div style={{ fontSize: 12.5, color: 'var(--text2)', marginBottom: 14, lineHeight: 1.6 }}>
          Receba notificações push neste navegador — avisos de mensagens de pacientes,
          ciclos de quimio e lembretes da agenda, mesmo com o app em segundo plano.
        </div>

        {!suporte ? (
          <div style={{
            padding: '9px 12px', borderRadius: 7, fontSize: 13,
            background: 'var(--bg2)', color: 'var(--text3)',
            border: '0.5px solid var(--border)',
          }}>
            <i className="ti ti-alert-circle" style={{ marginRight: 5 }} />
            Seu navegador não suporta notificações push. Tente Chrome, Edge ou Firefox.
          </div>
        ) : permissao === 'denied' ? (
          <div style={{
            padding: '9px 12px', borderRadius: 7, fontSize: 13,
            background: 'var(--red-bg, #fef2f2)', color: 'var(--red, #dc2626)',
            border: '0.5px solid var(--red, #dc2626)',
          }}>
            <i className="ti ti-alert-triangle" style={{ marginRight: 5 }} />
            Notificações bloqueadas. Para ativar, clique no cadeado na barra de endereço
            e permita notificações para este site.
          </div>
        ) : ativo ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {/* Na divergência, re-registrar é o conserto direto: o upsert
                recria a linha sem passar pelo desativar-e-ativar, que é
                justamente o fluxo sob suspeita. */}
            {divergente && (
              <button
                onClick={handleAtivar}
                disabled={busy || busyTeste}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  padding: '8px 16px', borderRadius: 8, cursor: busy ? 'default' : 'pointer',
                  border: 'none',
                  background: 'var(--gold-deep, #a08456)', color: '#fff',
                  fontSize: 13, fontWeight: 500,
                  fontFamily: 'var(--font-sans)',
                  opacity: busy ? 0.6 : 1,
                }}
              >
                <i className="ti ti-refresh" style={{ fontSize: 15 }} aria-hidden="true" />
                {busy ? 'Aguarde…' : 'Re-registrar neste dispositivo'}
              </button>
            )}
            <button
              onClick={handleDesativar}
              disabled={busy || busyTeste}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                padding: '8px 16px', borderRadius: 8, cursor: busy ? 'default' : 'pointer',
                border: '1px solid var(--border)',
                background: 'var(--bg2)', color: 'var(--text2)',
                fontSize: 13, fontWeight: 500,
                fontFamily: 'var(--font-sans)',
                opacity: busy ? 0.6 : 1,
              }}
            >
              <i className="ti ti-bell-off" style={{ fontSize: 15 }} aria-hidden="true" />
              {busy ? 'Aguarde…' : 'Desativar notificações'}
            </button>
            <button
              onClick={enviarTeste}
              disabled={busy || busyTeste}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                padding: '8px 16px', borderRadius: 8, cursor: busyTeste ? 'default' : 'pointer',
                border: '1px solid var(--gold-deep, #a08456)',
                background: 'var(--amber-bg, #fdf8ee)', color: 'var(--gold-deep, #a08456)',
                fontSize: 13, fontWeight: 500,
                fontFamily: 'var(--font-sans)',
                opacity: busyTeste ? 0.6 : 1,
              }}
            >
              <i className="ti ti-send" style={{ fontSize: 15 }} aria-hidden="true" />
              {busyTeste ? 'Enviando…' : 'Enviar notificação de teste'}
            </button>
          </div>
        ) : (
          <button
            onClick={handleAtivar}
            disabled={busy}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '8px 16px', borderRadius: 8, cursor: busy ? 'default' : 'pointer',
              border: 'none',
              background: 'var(--dark)',
              color: '#fff',
              fontSize: 13, fontWeight: 500,
              fontFamily: 'var(--font-sans)',
              opacity: busy ? 0.6 : 1,
            }}
          >
            <i className="ti ti-bell-ringing" style={{ fontSize: 15 }} aria-hidden="true" />
            {busy ? 'Ativando…' : 'Ativar notificações'}
          </button>
        )}

        {/* Três tons, não dois: 'aviso' âmbar existe para o caso legítimo de
            não haver nada a remover. Pintar isso de vermelho ensinaria a
            ignorar o vermelho, que é onde mora a falha de verdade. */}
        {msg && (
          <div style={{
            marginTop: 10, padding: '8px 12px', borderRadius: 7, fontSize: 13,
            background: msg.tipo === 'ok'
              ? '#f0fdf4'
              : msg.tipo === 'aviso'
              ? 'var(--amber-bg, #fdf8ee)'
              : 'var(--red-bg, #fef2f2)',
            color: msg.tipo === 'ok'
              ? 'var(--green, #166534)'
              : msg.tipo === 'aviso'
              ? 'var(--gold-deep, #a08456)'
              : 'var(--red, #dc2626)',
            border: `0.5px solid ${
              msg.tipo === 'ok'
                ? '#bbf7d0'
                : msg.tipo === 'aviso'
                ? 'var(--gold-deep, #a08456)'
                : 'var(--red, #dc2626)'
            }`,
            display: 'flex', alignItems: 'center', gap: 6,
          }}>
            <i
              className={`ti ti-${
                msg.tipo === 'ok' ? 'check' : msg.tipo === 'aviso' ? 'alert-triangle' : 'alert-circle'
              }`}
              aria-hidden="true"
            />
            {msg.texto}
          </div>
        )}
        {msgTeste && (
          <div style={{
            marginTop: 8, padding: '8px 12px', borderRadius: 7, fontSize: 13,
            background: msgTeste.tipo === 'ok' ? 'var(--amber-bg, #fdf8ee)' : 'var(--red-bg, #fef2f2)',
            color: msgTeste.tipo === 'ok' ? 'var(--gold-deep, #a08456)' : 'var(--red, #dc2626)',
            border: `0.5px solid ${msgTeste.tipo === 'ok' ? 'var(--amber, #c9a96e)' : 'var(--red, #dc2626)'}`,
            display: 'flex', alignItems: 'center', gap: 6,
          }}>
            <i className={`ti ti-${msgTeste.tipo === 'ok' ? 'check' : 'alert-circle'}`} aria-hidden="true" />
            {msgTeste.texto}
          </div>
        )}
      </div>
    </div>
  );
}

function previewFontPara(id) {
  switch (id) {
    case 'modern':    return '"Manrope", sans-serif';
    case 'minimal':   return '"Inter", sans-serif';
    case 'romantica': return '"Playfair Display", serif';
    default:          return '"Cormorant Garamond", serif';
  }
}
