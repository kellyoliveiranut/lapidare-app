import { useState, useMemo, useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import BrandFooter from './BrandFooter.jsx';
import { useSession, signOut } from '../lib/session.jsx';
import { useTheme } from '../lib/theme.jsx';
import { supabase } from '../lib/supabase.js';
import { avisarStatus } from '../lib/realtime.js';
import { iniciais, diasAte, horaConsultaBR } from '../lib/utils.js';
import { ativarNotificacoes, desativarNotificacoes } from '../lib/push.js';
import { bloqueadoNoPlano, ehAvulsa } from '../lib/planoPaciente.js';
import { gravar } from '../lib/gravar.js';
import { EVENTO_EBOOKS_VISTOS } from '../lib/avisosNutri.js';
import { confirmar as confirmarJanela } from '../lib/dialogos.js';
import { modoSimplesAtivo } from '../lib/modoSimplesAuto.js';
import '../styles/paciente.css';
import '../styles/modo-simples.css';

const TABS = [
  { id: 'inicio',     path: '/paciente/inicio',                   label: 'Início',      icon: 'home-2' },
  { id: 'plano',      path: '/paciente/plano',                    label: 'Plano',       icon: 'salad' },
  { id: 'feed',       path: '/paciente/feed',                     label: 'Pratos',      icon: 'camera' },
  { id: 'habitos',    path: '/paciente/habitos',                   label: 'Hábitos',     icon: 'checklist' },
  { id: 'tratamento', path: '/paciente/monitoramento-oncologico', label: 'Tratamento',  icon: 'stethoscope' },
  { id: 'mais',                                                    label: 'Mais',        icon: 'menu-2' },
];

const MAIS_ITEMS = [
  // Primeiro da lista: é o mapa do acompanhamento. Só do Essentia — para a
  // Avulsa aparece com cadeado (fora de AVULSA_ALLOWED).
  { path: '/paciente/jornada',     icon: 'route',           label: 'Minha jornada',      sub: 'Seu plano e suas consultas' },
  { path: '/paciente/checkins',    icon: 'clipboard-check', label: 'Check-ins',          sub: 'Formulários da Dra.' },
  { path: '/paciente/progresso',   icon: 'trending-up',     label: 'Progresso',          sub: 'Evolução e medidas' },
  { path: '/paciente/compras',     icon: 'shopping-cart',   label: 'Lista de compras',   sub: 'Lista da semana' },
  { path: '/paciente/suplementos', icon: 'pill',            label: 'Suplementos',        sub: 'Lista do dia' },
  { path: '/paciente/ebooks',      icon: 'book-2',          label: 'E-books',            sub: 'Materiais da Dra.' },
  { path: '/paciente/chat',        icon: 'message-circle',  label: 'Chat com a Dra.',    sub: 'Conversa direta' },
  { path: '/paciente/treinos',     icon: 'run',             label: 'Treinos',            sub: 'Plano de exercícios' },
  { path: '/paciente/exames',      icon: 'test-pipe',       label: 'Exames',             sub: 'Solicitações da Dra.' },
];

// Modo simples (pacientes.modo_simples): estes 4 caminhos viram botões da Home
// e saem do "Mais"; Pratos, Hábitos e Tratamento (só Oncologia) entram nele.
const NA_HOME_SIMPLES = new Set(['/paciente/compras', '/paciente/suplementos', '/paciente/chat']);
const ITENS_SIMPLES = {
  tratamento: { path: '/paciente/monitoramento-oncologico', icon: 'stethoscope', label: 'Como estou hoje', sub: 'Check-in do tratamento' },
  feed:       { path: '/paciente/feed',    icon: 'camera',    label: 'Pratos',  sub: 'Registre o que você comeu' },
  habitos:    { path: '/paciente/habitos', icon: 'checklist', label: 'Hábitos', sub: 'Acompanhe sua rotina' },
};

// A lista do que a Avulsa acessa (AVULSA_ALLOWED) mora em lib/planoPaciente.js.

// Minha jornada: não avulsa e objetivo diferente de Emagrecimento (bloco-119).
// Objetivo nulo/vazio tem jornada. A Avulsa continua no bloqueio por plano
// (cadeado + aviso); Emagrecimento não vê o item e a URL volta ao Início sem
// aviso — o aviso do cadeado fala do plano Essentia, que ela pode ter.
const ROTA_JORNADA = '/paciente/jornada';
const temMinhaJornada = profile => !ehAvulsa(profile) && profile?.objetivo !== 'Emagrecimento';

const HEADERS = {
  '/paciente/inicio':       (nome) => { const h = new Date().getHours(); const s = h < 5 || h >= 18 ? 'Boa noite' : h < 12 ? 'Bom dia' : 'Boa tarde'; return { eyebrow: 'Essentia', title: `${s}, ${nome}` }; },
  '/paciente/plano':        () =>                ({ eyebrow: 'Plano alimentar',  title: 'Meu plano',         subtitle: '' }),
  '/paciente/feed':         () =>                ({ eyebrow: 'Diário alimentar', title: 'Pratos',            subtitle: 'Registre o que você comeu' }),
  '/paciente/progresso':    () =>                ({ eyebrow: 'Minha evolução',   title: 'Progresso' }),
  '/paciente/compras':      () =>                ({ eyebrow: 'Lista',            title: 'Compras',           subtitle: 'Para a semana' }),
  '/paciente/ebooks':       () =>                ({ eyebrow: 'Materiais',        title: 'E-books',           subtitle: 'Compartilhados pela sua nutri' }),
  '/paciente/suplementos':  () =>                ({ eyebrow: 'Habit tracker',    title: 'Meus suplementos',  subtitle: 'Marque diariamente' }),
  '/paciente/habitos':      () =>                ({ eyebrow: 'Hábitos do dia',   title: 'Meus hábitos',      subtitle: 'Acompanhe sua rotina' }),
  '/paciente/treinos':                  ()                => ({ eyebrow: 'Plano de exercícios',    title: 'Meus treinos' }),
  '/paciente/chat':                     (_nome, nutriNome) => ({ eyebrow: 'Conversa',              title: nutriNome || 'Sua nutri',      subtitle: 'Online' }),
  '/paciente/checkins':                  ()                => ({ eyebrow: 'Formulários',             title: 'Check-ins',                   subtitle: 'Enviados pela sua nutri' }),
  '/paciente/monitoramento-oncologico': ()                => ({ eyebrow: 'Check-in diário',      title: 'Como você está hoje?',        subtitle: 'Leva menos de 2 minutos' }),
  '/paciente/avaliacao':                ()                => ({ eyebrow: 'Avaliação física',    title: 'Sua avaliação' }),
  '/paciente/exames':                   ()                => ({ eyebrow: 'Exames',              title: 'Solicitações',                subtitle: 'Documentos para levar ao laboratório' }),
  '/paciente/jornada':                  ()                => ({ eyebrow: 'Acompanhamento',      title: 'Minha jornada' }),
};

export default function PacienteLayout() {
  const { profile, user, refreshProfile } = useSession();
  const tema = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [perfilOpen, setPerfilOpen] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const [ebooksNovos, setEbooksNovos] = useState(0);
  const [checkinsPendentes, setCheckinsPendentes] = useState(0);
  const [suplementosNovos, setSuplementosNovos] = useState(0);
  const [treinosNovos, setTreinosNovos] = useState(0);
  const [progressoNovos, setProgressoNovos] = useState(0);
  const [comprasNovas, setComprasNovas] = useState(0);
  const [lockToast, setLockToast] = useState(false);
  const [proximaBanner, setProximaBanner] = useState(null);
  const [bannerTick, setBannerTick] = useState(0);

  const isChat = location.pathname === '/paciente/chat';
  const primeiroNome = profile?.apelido || profile?.nome?.split(' ')[0] || '';

  // Ligado pela nutri na ficha ou automático para quem tem mais de 50 anos (lib/modoSimplesAuto.js).
  const modoSimples = modoSimplesAtivo(profile);
  const ehOnco = profile?.objetivo === 'Oncologia';
  // Modo simples: só Início + "Mais opções". Tudo que não está nos 4 botões da
  // Home vai para a lista do "Mais" (ver ITENS_SIMPLES).
  const tabs = modoSimples
    ? [TABS[0], { ...TABS[TABS.length - 1], label: 'Mais opções' }]
    : (ehOnco ? TABS : TABS.filter(t => t.id !== 'tratamento'));

  const isBlocked = (path) => bloqueadoNoPlano(profile, path);
  // Só com o perfil carregado e só quando não é o bloqueio da Avulsa.
  const semJornada = !!profile && !ehAvulsa(profile) && !temMinhaJornada(profile);
  const maisBase = semJornada ? MAIS_ITEMS.filter(item => item.path !== ROTA_JORNADA) : MAIS_ITEMS;
  const maisItens = modoSimples
    ? [
        ...(ehOnco ? [ITENS_SIMPLES.tratamento] : []),
        ...maisBase.filter(i => !NA_HOME_SIMPLES.has(i.path)),
        ITENS_SIMPLES.feed,
        ITENS_SIMPLES.habitos,
      ]
    : maisBase;

  function handleBlocked() {
    setLockToast(true);
    setTimeout(() => setLockToast(false), 3000);
  }

  // Conta mensagens não lidas vindas da nutri
  const pacienteId = profile?.id ?? user?.id;
  useEffect(() => {
    if (!pacienteId) return;
    let active = true;

    async function recarregar() {
      const { count } = await supabase
        .from('mensagens')
        .select('id', { count: 'exact', head: true })
        .eq('paciente_id', pacienteId)
        .eq('de', 'nutri')
        .eq('lida', false);
      if (active) setUnreadChat(count ?? 0);
    }

    recarregar();
    const channel = supabase
      .channel(`paciente-unread-${pacienteId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'mensagens',
        filter: `paciente_id=eq.${pacienteId}`,
      }, recarregar)
      .subscribe(avisarStatus('paciente-unread'));

    return () => { active = false; supabase.removeChannel(channel); };
  }, [pacienteId]);

  // Conta e-books não visualizados — badge no item E-books e no botão Mais
  useEffect(() => {
    if (!pacienteId) return;
    let active = true;

    async function recarregarEbooks() {
      const { count } = await supabase
        .from('ebooks_pacientes')
        .select('id', { count: 'exact', head: true })
        .eq('paciente_id', pacienteId)
        .is('visto_em', null);
      if (active) setEbooksNovos(count ?? 0);
    }

    recarregarEbooks();
    const ch = supabase
      .channel(`paciente-ebooks-${pacienteId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'ebooks_pacientes',
        filter: `paciente_id=eq.${pacienteId}`,
      }, recarregarEbooks)
      .subscribe(avisarStatus('paciente-ebooks'));
    // O Ebooks.jsx avisa quando gravou o visto_em: reconta pelo banco.
    window.addEventListener(EVENTO_EBOOKS_VISTOS, recarregarEbooks);

    return () => {
      active = false;
      supabase.removeChannel(ch);
      window.removeEventListener(EVENTO_EBOOKS_VISTOS, recarregarEbooks);
    };
  }, [pacienteId]);

  // Conta check-ins enviados pela nutri ainda não respondidos
  useEffect(() => {
    if (!pacienteId) return;
    let active = true;

    async function recarregarCheckins() {
      const { count } = await supabase
        .from('checkin_envios')
        .select('id', { count: 'exact', head: true })
        .eq('paciente_id', pacienteId)
        .is('respondido_em', null);
      if (active) setCheckinsPendentes(count ?? 0);
    }

    recarregarCheckins();
    const ch = supabase
      .channel(`paciente-checkins-${pacienteId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'checkin_envios',
        filter: `paciente_id=eq.${pacienteId}`,
      }, recarregarCheckins)
      .subscribe(avisarStatus('paciente-checkins'));

    return () => { active = false; supabase.removeChannel(ch); };
  }, [pacienteId]);

  // Conta novidades por seção via secoes_vistas (suplementos, treinos, progresso, compras)
  useEffect(() => {
    if (!pacienteId) return;
    let active = true;

    async function recarregarNovidadesSecoes() {
      const { data: vistos } = await supabase
        .from('secoes_vistas')
        .select('secao, visto_em')
        .eq('paciente_id', pacienteId);
      const vm = Object.fromEntries((vistos ?? []).map(v => [v.secao, v.visto_em]));
      const ep = '1970-01-01T00:00:00.000Z';

      const [sup, trei, prog, comp] = await Promise.all([
        supabase.from('suplementos').select('id', { count: 'exact', head: true })
          .eq('paciente_id', pacienteId).eq('ativo', true).gt('created_at', vm['suplementos'] ?? ep),
        supabase.from('treinos_prescritos').select('id', { count: 'exact', head: true })
          .eq('paciente_id', pacienteId).eq('ativo', true).gt('created_at', vm['treinos'] ?? ep),
        supabase.from('peso_registros').select('id', { count: 'exact', head: true })
          .eq('paciente_id', pacienteId).gt('created_at', vm['progresso'] ?? ep),
        supabase.from('listas_compras').select('id', { count: 'exact', head: true })
          .eq('paciente_id', pacienteId).gt('publicado_em', vm['compras'] ?? ep),
      ]);

      if (!active) return;
      setSuplementosNovos(sup.count ?? 0);
      setTreinosNovos(trei.count ?? 0);
      setProgressoNovos(prog.count ?? 0);
      setComprasNovas(comp.count ?? 0);
    }

    recarregarNovidadesSecoes();

    const chs = [
      supabase.channel(`sv-sups-${pacienteId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'suplementos', filter: `paciente_id=eq.${pacienteId}` }, recarregarNovidadesSecoes).subscribe(avisarStatus('sv-sups')),
      supabase.channel(`sv-trei-${pacienteId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'treinos_prescritos', filter: `paciente_id=eq.${pacienteId}` }, recarregarNovidadesSecoes).subscribe(avisarStatus('sv-trei')),
      supabase.channel(`sv-prog-${pacienteId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'peso_registros', filter: `paciente_id=eq.${pacienteId}` }, recarregarNovidadesSecoes).subscribe(avisarStatus('sv-prog')),
      supabase.channel(`sv-comp-${pacienteId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'listas_compras', filter: `paciente_id=eq.${pacienteId}` }, recarregarNovidadesSecoes).subscribe(avisarStatus('sv-comp')),
    ];

    return () => { active = false; chs.forEach(ch => supabase.removeChannel(ch)); };
  }, [pacienteId]);

  // Ao entrar em uma seção, zera o badge imediatamente e persiste visto_em em secoes_vistas
  useEffect(() => {
    if (!pacienteId) return;
    const secoesMap = {
      '/paciente/suplementos': ['suplementos', setSuplementosNovos],
      '/paciente/treinos':     ['treinos',      setTreinosNovos],
      '/paciente/progresso':   ['progresso',    setProgressoNovos],
      '/paciente/compras':     ['compras',      setComprasNovas],
    };
    const entry = secoesMap[location.pathname];
    if (!entry) return;
    const [secao, resetFn] = entry;
    resetFn(0);
    // O .then é o que faz a requisição sair (sem ele o upsert nunca rodava).
    // Marcação automática: na falha, só console.warn. Sem gravar(): a tabela
    // não tem coluna id.
    supabase.from('secoes_vistas').upsert(
      { paciente_id: pacienteId, secao, visto_em: new Date().toISOString() },
      { onConflict: 'paciente_id,secao' }
    ).then(({ error }) => {
      if (error) console.warn('Não consegui registrar a seção vista:', error.message);
    });
  }, [location.pathname, pacienteId]);

  // Banner de consulta: busca a próxima dentro de 48h (ou até 15min passada)
  useEffect(() => {
    if (!pacienteId) return;
    let active = true;

    async function fetchBanner() {
      const janela15m  = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const janela48h  = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
      const { data } = await supabase
        .from('consultas')
        .select('id, data_hora, tipo, status, modalidade, local:locais_atendimento(nome)')
        .eq('paciente_id', pacienteId)
        .eq('status', 'agendada')
        .eq('oculta_paciente', false) // a nutri está reagendando: sem banner com a data
        .gte('data_hora', janela15m)
        .lte('data_hora', janela48h)
        .order('data_hora', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (active) setProximaBanner(data ?? null);
    }

    fetchBanner();

    // Tick a cada minuto para reavaliar condição de tempo
    const tick = setInterval(() => setBannerTick(n => n + 1), 60_000);

    // Realtime: se a nutri finalizar ou cancelar, some o banner imediatamente
    const channel = supabase
      .channel(`banner-consulta-${pacienteId}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'consultas',
        filter: `paciente_id=eq.${pacienteId}`,
      }, () => { if (active) fetchBanner(); })
      .subscribe(avisarStatus('banner-consulta'));

    return () => {
      active = false;
      clearInterval(tick);
      supabase.removeChannel(channel);
    };
  }, [pacienteId]);

  // Bloqueia acesso direto por URL para paciente Avulsa (mesma regra do menu)
  // e, sem aviso, a Minha jornada para quem não a tem (Emagrecimento).
  useEffect(() => {
    if (!profile) return;
    if (isBlocked(location.pathname)) {
      navigate('/paciente/inicio', { replace: true });
      setLockToast(true);
      setTimeout(() => setLockToast(false), 3000);
    } else if (location.pathname === ROTA_JORNADA && !temMinhaJornada(profile)) {
      navigate('/paciente/inicio', { replace: true });
    }
  }, [location.pathname, profile?.tipo_plano, profile?.objetivo]);

  // Dias civis (fuso da clínica) até a consulta do banner. Sai do memo e vem
  // para cima porque o GATE e o RÓTULO precisam do mesmo número: enquanto eram
  // contas diferentes, dava para o gate deixar passar (48h corridas) o que o
  // rótulo não sabia dizer (só tem "hoje" e "amanhã"). Recalculado a cada
  // render, e o tick de minuto garante que a virada da meia-noite troque
  // "amanhã" por "hoje" sozinha.
  const bannerDias = proximaBanner ? diasAte(proximaBanner.data_hora) : null;

  // mostrarBanner: reavalia a cada tick de minuto e a cada mudança de proximaBanner
  // Oculto em /paciente/inicio — o card grande do Inicio.jsx cobre este caso
  const mostrarBanner = useMemo(() => {
    if (!proximaBanner) return false;
    if (location.pathname === '/paciente/inicio') return false;
    const agora = Date.now();
    const dh    = new Date(proximaBanner.data_hora).getTime();
    return (
      proximaBanner.status === 'agendada' &&
      bannerDias !== null && bannerDias <= 1 &&  // hoje ou amanhã, em dia CIVIL
      agora < dh + 15 * 60 * 1000                // não passou 15min do horário
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proximaBanner, bannerTick, location.pathname, bannerDias]);

  const bannerHora = mostrarBanner
    ? horaConsultaBR(proximaBanner.data_hora)
    : null;

  const header = useMemo(() => {
    const factory = HEADERS[location.pathname];
    return factory ? factory(primeiroNome, tema.nutri_nome) : { eyebrow: '', title: '' };
  }, [location.pathname, primeiroNome, tema.nutri_nome]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const sectionBadges = {
    '/paciente/suplementos': suplementosNovos,
    '/paciente/treinos':     treinosNovos,
    '/paciente/progresso':   progressoNovos,
    '/paciente/compras':     comprasNovas,
  };
  const totalNovas = suplementosNovos + treinosNovos + progressoNovos + comprasNovas;

  return (
    <div className={'paciente-app' + (modoSimples ? ' modo-simples' : '')}>
      <header className="app-header">
        {isChat && (
          <button
            onClick={() => navigate('/paciente/inicio')}
            aria-label="Voltar"
            style={{
              width: 32, height: 32, borderRadius: '50%',
              background: 'transparent', border: 'none', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: 0, flexShrink: 0, marginBottom: 4,
            }}>
            <i className="ti ti-chevron-left" style={{ fontSize: 22, color: 'var(--dark-text)' }} aria-hidden="true"></i>
          </button>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          {header.eyebrow && <div className="eyebrow">{header.eyebrow}</div>}
          <div className="app-title">{header.title}</div>
          {header.subtitle && <div className="app-subtitle">{header.subtitle}</div>}
        </div>
        <div className="header-right">
          <button
            className="header-avatar"
            onClick={() => setPerfilOpen(true)}
            aria-label="Editar perfil"
            style={{ border: 'none', cursor: 'pointer', padding: 0, overflow: 'hidden' }}
          >
            {profile?.avatar_url
              ? <img src={profile.avatar_url} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : iniciais(profile?.nome)
            }
          </button>
        </div>
      </header>

      {/* Banner de lembrete de consulta — fixo entre header e body, sem scroll */}
      {mostrarBanner && (
        <div
          onClick={() => navigate('/paciente/inicio')}
          role="button"
          tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') navigate('/paciente/inicio'); }}
          title="Ver a consulta, confirmar presença ou avisar que não irá"
          style={{
          padding: '9px max(16px, env(safe-area-inset-right)) 9px max(16px, env(safe-area-inset-left))',
          background: 'var(--paper)',
          borderBottom: '0.5px solid var(--hair)',
          borderLeft: '3px solid var(--green, #3a7a46)',
          display: 'flex', alignItems: 'center', gap: 10,
          flexShrink: 0, cursor: 'pointer',
        }}>
          <span style={{ fontSize: 15, lineHeight: 1, flexShrink: 0 }}>📅</span>
          <div style={{ minWidth: 0 }}>
            <div style={{
              fontSize: 8, letterSpacing: '.18em', textTransform: 'uppercase',
              color: 'var(--green, #3a7a46)', fontWeight: 600, marginBottom: 1,
            }}>
              Lembrete
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink)', lineHeight: 1.35 }}>
              Consulta{' '}
              {/* Ramo padrão é "hoje": o gate acima só deixa passar 0 ou 1, e
                  no caso degenerado (consulta que começou há menos de 15min,
                  com a meia-noite virando no meio) "hoje" é o que vale. */}
              <strong>{bannerDias === 1 ? 'amanhã' : 'hoje'}</strong>
              {bannerHora && ` às ${bannerHora}`}
              {tema.nutri_nome && ` · ${tema.nutri_nome}`}
              {/* Como e onde: online, presencial com o nome do local, ou só "presencial" quando o
                  local não foi preenchido. Modalidade vazia (consulta antiga): nada. O endereço
                  completo fica no card do Início. */}
              {(proximaBanner?.modalidade === 'online' || proximaBanner?.modalidade === 'presencial') && (
                <span style={{ display: 'block', color: 'var(--muted)' }}>
                  <i className={`ti ti-${proximaBanner.modalidade === 'online' ? 'video' : 'map-pin'}`} style={{ fontSize: 12, marginRight: 3 }} aria-hidden="true" />
                  {proximaBanner.modalidade === 'online'
                    ? 'Online'
                    : (proximaBanner.local?.nome ?? 'Presencial')}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="body">
        <Outlet />
        <div style={{
          textAlign: 'center', padding: '20px 24px 6px',
          fontSize: 11, color: 'var(--muted)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
          lineHeight: 1.4,
        }}>
          🔒 Seus dados estão protegidos pela Lei Geral de Proteção de Dados (LGPD).
        </div>
        <BrandFooter compact />
      </div>

      {!isChat && (
        <nav className="tabbar" role="tablist">
          {tabs.map(t => {
            const active = t.path
              ? location.pathname === t.path
              : (modoSimples
                  ? location.pathname !== '/paciente/inicio'
                  : ['/paciente/jornada', '/paciente/checkins', '/paciente/progresso', '/paciente/compras', '/paciente/suplementos', '/paciente/ebooks', '/paciente/chat', '/paciente/treinos'].includes(location.pathname));
            const blocked = isBlocked(t.path);

            if (!t.path) {
              return (
                <button
                  key={t.id}
                  className={`tab ${active ? 'active' : ''}`}
                  onClick={() => setMoreOpen(true)}
                  role="tab"
                  style={{ position: 'relative' }}
                >
                  <i className={`ti ti-${t.icon}`} aria-hidden="true"></i>
                  <span>{t.label}</span>
                  {(unreadChat + ebooksNovos + checkinsPendentes + totalNovas) > 0 && (
                    <span style={{
                      position: 'absolute', top: 2, right: 'calc(50% - 16px)',
                      background: unreadChat > 0 ? 'var(--red)' : 'var(--gold-deep)',
                      color: 'var(--paper)',
                      fontSize: 9, fontWeight: 600,
                      minWidth: 14, height: 14, borderRadius: 7,
                      padding: '0 4px',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: '1.5px solid var(--paper)',
                    }}>{unreadChat + ebooksNovos + checkinsPendentes + totalNovas}</span>
                  )}
                </button>
              );
            }

            if (blocked) {
              return (
                <button
                  key={t.id}
                  className="tab"
                  onClick={handleBlocked}
                  role="tab"
                  style={{ position: 'relative', opacity: 0.75 }}
                >
                  <span style={{ position: 'relative', display: 'inline-flex' }}>
                    <i className={`ti ti-${t.icon}`} aria-hidden="true"></i>
                    <i className="ti ti-lock" aria-hidden="true" style={{
                      position: 'absolute', top: -4, right: -7,
                      fontSize: 9, color: 'var(--muted)', opacity: 0.6,
                    }} />
                  </span>
                  <span>{t.label}</span>
                </button>
              );
            }

            return (
              <NavLink
                key={t.id}
                to={t.path}
                className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}
                role="tab"
              >
                <i className={`ti ti-${t.icon}`} aria-hidden="true"></i>
                <span>{t.label}</span>
              </NavLink>
            );
          })}
        </nav>
      )}

      {moreOpen && (
        <div className="sheet-backdrop" onClick={() => setMoreOpen(false)}>
          <div className="sheet" onClick={e => e.stopPropagation()}>
            <div className="grabber"></div>
            <div className="serif" style={{ fontSize: 22, marginBottom: 14 }}>{modoSimples ? 'Mais opções' : 'Mais'}</div>
            {maisItens.map(item => {
              const isChatItem = item.path === '/paciente/chat';
              const blocked = isBlocked(item.path);
              return (
                <button key={item.path}
                  className="sheet-item"
                  style={blocked ? { opacity: 0.7 } : {}}
                  onClick={() => {
                    if (blocked) { setMoreOpen(false); handleBlocked(); return; }
                    setMoreOpen(false); navigate(item.path);
                  }}>
                  <div className="icon-wrap" style={{ position: 'relative' }}>
                    <i className={`ti ti-${item.icon}`} aria-hidden="true"></i>
                    {blocked && (
                      <i className="ti ti-lock" aria-hidden="true" style={{
                        position: 'absolute', top: -3, right: -4,
                        fontSize: 10, opacity: 0.6,
                      }} />
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="label">{item.label}</div>
                    <div className="sub">{item.sub}</div>
                  </div>
                  {isChatItem && unreadChat > 0 && !blocked && (
                    <span style={{
                      background: 'var(--red)', color: 'var(--paper)',
                      fontSize: 10, fontWeight: 600,
                      minWidth: 18, height: 18, borderRadius: 9,
                      padding: '0 6px',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>{unreadChat}</span>
                  )}
                  {item.path === '/paciente/ebooks' && ebooksNovos > 0 && !blocked && (
                    <span style={{
                      background: 'var(--gold-deep)', color: 'var(--paper)',
                      fontSize: 10, fontWeight: 600,
                      minWidth: 18, height: 18, borderRadius: 9,
                      padding: '0 6px',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>{ebooksNovos}</span>
                  )}
                  {item.path === '/paciente/checkins' && checkinsPendentes > 0 && !blocked && (
                    <span style={{
                      background: 'var(--gold-deep)', color: 'var(--paper)',
                      fontSize: 10, fontWeight: 600,
                      minWidth: 18, height: 18, borderRadius: 9,
                      padding: '0 6px',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>{checkinsPendentes}</span>
                  )}
                  {sectionBadges[item.path] > 0 && !blocked && (
                    <span style={{
                      background: 'var(--gold-deep)', color: 'var(--paper)',
                      fontSize: 10, fontWeight: 600,
                      minWidth: 18, height: 18, borderRadius: 9,
                      padding: '0 6px',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>{sectionBadges[item.path]}</span>
                  )}
                  <i className="ti ti-chevron-right" style={{ color: 'var(--muted)' }} aria-hidden="true"></i>
                </button>
              );
            })}

            <div style={{ height: 1, background: 'var(--hair)', margin: '12px 0 8px' }}></div>

            <NotificacoesItem />

            <button
              className="sheet-item"
              onClick={async () => {
                if ((await confirmarJanela('Tem certeza que deseja sair?'))) {
                  setMoreOpen(false);
                  await handleSignOut();
                }
              }}>
              <div className="icon-wrap" style={{ background: 'var(--red-soft)' }}>
                <i className="ti ti-logout" style={{ color: 'var(--red)' }} aria-hidden="true"></i>
              </div>
              <div style={{ flex: 1 }}>
                <div className="label" style={{ color: 'var(--red)' }}>Sair</div>
                <div className="sub">Encerrar sessão</div>
              </div>
            </button>
          </div>
        </div>
      )}
      {perfilOpen && (
        <PerfilSheet
          profile={profile}
          user={user}
          onClose={() => setPerfilOpen(false)}
          refreshProfile={refreshProfile}
        />
      )}

      {lockToast && (
        <div style={{
          position: 'fixed', bottom: 90, left: '50%', transform: 'translateX(-50%)',
          background: 'var(--ink)', color: 'var(--paper)',
          padding: '10px 18px', borderRadius: 12,
          fontSize: 13, fontWeight: 500, zIndex: 600,
          maxWidth: '85vw', textAlign: 'center',
          boxShadow: '0 4px 16px rgba(0,0,0,.25)',
          display: 'flex', alignItems: 'center', gap: 8,
          whiteSpace: 'nowrap',
          animation: 'fadeInUp .2s ease',
        }}>
          <i className="ti ti-lock" aria-hidden="true" />
          Esta área está disponível no plano Essentia.
        </div>
      )}

      <AtivarNotificacoesPaciente />
    </div>
  );
}

/* ─────────────────────────────────────────────────────────
   Item permanente do sheet "Mais" para ativar notificações.
   O convite abaixo aparece UMA vez e tem três portas de mão
   única: nunca instalou, bloqueou, dispensou. Este item é o
   caminho de volta, alcançável de qualquer tela.
   ───────────────────────────────────────────────────────── */
function NotificacoesItem() {
  const suporte = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  const [ativo, setAtivo] = useState(false);
  const [permissao, setPermissao] = useState(suporte ? Notification.permission : 'unsupported');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  // Mesma leitura do Personalizacao.jsx:571-577: quem manda é a subscription
  // que existe no aparelho, não o que a gente acha que gravou.
  useEffect(() => {
    if (!suporte) return;
    navigator.serviceWorker.ready
      .then(reg => reg.pushManager.getSubscription())
      .then(sub => setAtivo(!!sub))
      .catch(() => {});
  }, [suporte]);

  // iOS só tem push com o app instalado na tela de início; nos outros, a aba
  // comum serve. Sem esta distinção a paciente de iPhone leria "não suportado",
  // que é falso — e esconderia justamente o que ela precisa fazer.
  const precisaInstalar = ehIOS && !standalone;
  const bloqueado = permissao === 'denied';
  const indisponivel = !suporte && !precisaInstalar;

  async function ativar() {
    setMsg(null);
    setBusy(true);
    try {
      // Idempotente de propósito: getSubscription() reaproveita a assinatura
      // existente e o upsert casa por endpoint. Tocar com tudo já ativo
      // reescreve a linha em push_subscriptions — que é exatamente o conserto
      // de quem tem permissão concedida mas perdeu a linha no banco.
      await ativarNotificacoes();
      try { localStorage.removeItem('push_desativado_pela_paciente'); } catch { /* ignora */ }
      setAtivo(true);
      setPermissao('granted');
      setMsg({ tipo: 'ok', texto: 'Pronto! Você vai receber os avisos da sua nutri neste aparelho.' });
    } catch (err) {
      setMsg({ tipo: 'erro', texto: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function desativar() {
    setMsg(null);
    setBusy(true);
    try {
      await desativarNotificacoes();
      // Escolha dela: o religamento automático do convite não deve desfazê-la.
      try { localStorage.setItem('push_desativado_pela_paciente', '1'); } catch { /* ignora */ }
      setAtivo(false);
      setMsg({ tipo: 'ok', texto: 'Avisos desativados neste aparelho. Você pode ativar de novo quando quiser.' });
    } catch (err) {
      setMsg({ tipo: 'erro', texto: err.message });
    } finally {
      setBusy(false);
    }
  }

  const { label, sub, icone, cor } =
      precisaInstalar ? { label: 'Ativar notificações', icone: 'device-mobile-share', cor: 'var(--gold-deep)',
                          sub: 'Toque em Compartilhar → Adicionar à Tela de Início e abra por lá' }
    : bloqueado      ? { label: 'Notificações bloqueadas', icone: 'bell-off', cor: 'var(--muted)',
                          sub: 'Libere nos ajustes do navegador e volte aqui' }
    : indisponivel   ? { label: 'Notificações indisponíveis', icone: 'bell-off', cor: 'var(--muted)',
                          sub: 'Este navegador não oferece o recurso' }
    : ativo          ? { label: 'Notificações ativadas', icone: 'bell-check', cor: 'var(--green)',
                          sub: 'Toque para reconferir neste aparelho' }
                     : { label: 'Ativar notificações', icone: 'bell', cor: 'var(--gold-deep)',
                          sub: 'Receba avisos da sua nutri' };

  return (
    <>
      <button className="sheet-item"
        disabled={busy || precisaInstalar || bloqueado || indisponivel}
        // Não fecha o sheet: a resposta (sucesso ou erro) aparece logo abaixo,
        // e fechar esconderia o único retorno que ela tem.
        onClick={ativar}
        style={{ opacity: (precisaInstalar || bloqueado || indisponivel) ? .75 : 1 }}>
        <div className="icon-wrap"><i className={`ti ti-${icone}`} style={{ color: cor }} aria-hidden="true" /></div>
        <div style={{ flex: 1 }}>
          <div className="label" style={{ color: cor }}>{busy ? 'Ativando…' : label}</div>
          <div className="sub">{sub}</div>
        </div>
      </button>
      {ativo && !precisaInstalar && !bloqueado && !indisponivel && (
        <button className="sheet-item" disabled={busy} onClick={desativar}>
          <div className="icon-wrap"><i className="ti ti-bell-off" style={{ color: 'var(--muted)' }} aria-hidden="true" /></div>
          <div style={{ flex: 1 }}>
            <div className="label" style={{ color: 'var(--muted)' }}>Desativar notificações</div>
            <div className="sub">Parar de receber avisos neste aparelho</div>
          </div>
        </button>
      )}
      {msg && (
        <div style={{
          fontSize: 11, borderRadius: 8, padding: '6px 10px', margin: '-4px 0 8px',
          color: msg.tipo === 'ok' ? 'var(--green)' : 'var(--red)',
          background: msg.tipo === 'ok' ? 'var(--green-soft)' : 'var(--red-soft)',
        }}>{msg.texto}</div>
      )}
    </>
  );
}

/* ─────────────────────────────────────────────────────────
   Banner de convite para ativar notificações push
   Aparece apenas em modo standalone (PWA instalado),
   permissão ainda não decidida, e se não foi dispensado.
   ───────────────────────────────────────────────────────── */
const TEXTOS_AVISO = {
  convite: {
    titulo: 'Ativar avisos do app',
    texto: 'Quer receber avisos quando sua nutri enviar seu plano, materiais e lembretes de consulta?',
  },
  bloqueado: {
    titulo: 'Seus avisos estão desligados',
    texto: 'Você bloqueou as notificações deste app. Para voltar a receber os avisos da sua nutri, libere as notificações nos ajustes do navegador (ícone de cadeado ao lado do endereço) e abra o app de novo.',
  },
  instalar: {
    titulo: 'Para receber os avisos, instale o app',
    texto: 'No iPhone, toque em Compartilhar → Adicionar à Tela de Início e abra o app por lá. Depois é só tocar em "Ativar avisos".',
  },
};

function AtivarNotificacoesPaciente() {
  // modo: 'convite' (pode pedir permissão agora), 'bloqueado' (ela negou antes)
  // ou 'instalar' (iPhone fora da tela de início). Os dois últimos só explicam.
  const [modo, setModo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(null);
  const visivel = modo !== null;

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    const suporte = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    // Soneca, não porta trancada: 14 dias. A chave é NOVA de propósito — as
    // que já guardam 'push_convite_dispensado' passam a ser ignoradas, então
    // quem dispensou uma vez volta a ver o convite na próxima abertura, que é
    // o objetivo. 65% das pacientes nunca chegaram a ter assinatura.
    const dispensadoEm = Number(localStorage.getItem('push_convite_soneca') ?? 0);
    const dispensado = Date.now() - dispensadoEm < 14 * 86_400_000;
    const permissao = suporte ? Notification.permission : null;
    const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

    // Quem já deu permissão mas perdeu a assinatura (aparelho trocado, dados
    // limpos) é religada sem perguntar nada: com a permissão concedida o
    // navegador não abre diálogo. No máximo uma vez por dia.
    if (suporte && permissao === 'granted') {
      if (localStorage.getItem('push_desativado_pela_paciente')) return undefined;
      const ultima = Number(localStorage.getItem('push_reconferido_em') ?? 0);
      if (Date.now() - ultima > 86_400_000) {
        localStorage.setItem('push_reconferido_em', String(Date.now()));
        ativarNotificacoes().catch(() => {});
      }
      return undefined;
    }

    if (dispensado) return undefined;

    let proximo = null;
    // iOS só entrega push com o app instalado na tela de início.
    if (ehIOS && !standalone) proximo = 'instalar';
    else if (suporte && permissao === 'denied') proximo = 'bloqueado';
    // Nos demais, a aba comum basta (Android pelo navegador também vê o convite).
    else if (suporte && permissao === 'default') proximo = 'convite';

    if (proximo) {
      // Pequeno delay para não disputar atenção com o carregamento inicial
      const t = setTimeout(() => setModo(proximo), 1500);
      return () => clearTimeout(t);
    }
    return undefined;
  }, []);

  if (!visivel) return null;

  async function handleAtivar() {
    setBusy(true);
    setErro(null);
    try {
      await ativarNotificacoes();
      setModo(null);
    } catch (err) {
      setErro(err.message);
      setBusy(false);
    }
  }

  function handleDispensado() {
    localStorage.setItem('push_convite_soneca', String(Date.now()));
    setModo(null);
  }

  return (
    <div style={{
      position: 'fixed',
      bottom: 72,
      left: 12,
      right: 12,
      zIndex: 590,
      background: '#2C3A30',
      borderRadius: 16,
      padding: '14px 16px',
      boxShadow: '0 8px 32px rgba(0,0,0,.32)',
      animation: 'fadeInUp .25s ease',
    }}>
      {/* Ícone + texto */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 12 }}>
        <div style={{
          width: 36, height: 36, borderRadius: 10, flexShrink: 0,
          background: 'rgba(255,255,255,.1)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <i className="ti ti-bell-ringing" style={{ fontSize: 18, color: '#C9A96E' }} aria-hidden="true" />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: 13.5, fontWeight: 600, color: '#FDFBF8',
            marginBottom: 3, fontFamily: 'var(--font-sans)',
            lineHeight: 1.3,
          }}>
            {TEXTOS_AVISO[modo].titulo}
          </div>
          <div style={{
            fontSize: 12, color: 'rgba(253,251,248,.7)',
            lineHeight: 1.5, fontFamily: 'var(--font-sans)',
          }}>
            {TEXTOS_AVISO[modo].texto}
          </div>
        </div>
      </div>

      {/* Erro inline */}
      {erro && (
        <div style={{
          fontSize: 11.5, color: '#fca5a5',
          marginBottom: 10, lineHeight: 1.4,
          fontFamily: 'var(--font-sans)',
        }}>
          {erro}
        </div>
      )}

      {/* Botões */}
      <div style={{ display: 'flex', gap: 8 }}>
        {modo === 'convite' && (
        <button
          onClick={handleAtivar}
          disabled={busy}
          style={{
            flex: 1, padding: '10px 14px', borderRadius: 10,
            background: '#C9A96E', border: 'none',
            color: '#1a2318', fontSize: 13, fontWeight: 600,
            cursor: busy ? 'default' : 'pointer',
            fontFamily: 'var(--font-sans)',
            opacity: busy ? 0.7 : 1,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
          }}
        >
          <i className="ti ti-bell" style={{ fontSize: 14 }} aria-hidden="true" />
          {busy ? 'Ativando…' : 'Ativar avisos'}
        </button>
        )}
        <button
          onClick={handleDispensado}
          disabled={busy}
          style={{
            padding: '10px 14px', borderRadius: 10,
            background: 'transparent',
            border: '1px solid rgba(253,251,248,.2)',
            color: 'rgba(253,251,248,.7)', fontSize: 13, fontWeight: 500,
            cursor: 'pointer', fontFamily: 'var(--font-sans)',
            whiteSpace: 'nowrap',
          }}
        >
          {modo === 'convite' ? 'Agora não' : 'Entendi'}
        </button>
      </div>
    </div>
  );
}

function PerfilSheet({ profile, user, onClose, refreshProfile }) {
  const [apelido, setApelido] = useState(profile?.apelido ?? '');
  const [avatarPreview, setAvatarPreview] = useState(profile?.avatar_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [erro, setErro] = useState(null);
  const fileRef = useRef(null);

  async function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErro(null);
    setUploading(true);
    const ext = file.name.split('.').pop();
    // A pasta é o id da FICHA (pacientes.id), não o do login: a regra do bucket
    // (avatares_pacientes_insert/update/delete) só aceita pastas de
    // `select id from pacientes where user_id = auth.uid()`. Com user.id o envio
    // era barrado para quem tem ficha criada pela nutri (id diferente do login).
    const path = `${profile?.id ?? user.id}/avatar.${ext}`;
    const { error: upErr } = await supabase.storage
      .from('avatares_pacientes')
      .upload(path, file, { upsert: true, contentType: file.type });
    if (upErr) { setErro('Erro ao enviar foto.'); setUploading(false); return; }
    const { data } = supabase.storage.from('avatares_pacientes').getPublicUrl(path);
    // Adiciona timestamp para evitar cache do browser
    setAvatarPreview(data.publicUrl + '?t=' + Date.now());
    setUploading(false);
  }

  async function salvar() {
    setErro(null);
    setSaving(true);
    const updates = { apelido: apelido.trim() || null };
    if (avatarPreview && avatarPreview !== profile?.avatar_url) {
      updates.avatar_url = avatarPreview;
    }
    const r = await gravar(supabase
      .from('pacientes')
      .update(updates)
      .eq('id', profile?.id), { rotulo: 'salvar o perfil' });
    setSaving(false);
    if (!r.ok) { setErro(r.msg); return; }
    await refreshProfile();
    onClose();
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()}>
        <div className="grabber"></div>
        <div className="serif" style={{ fontSize: 22, marginBottom: 20 }}>Meu perfil</div>

        {/* Avatar */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 24 }}>
          <div style={{ position: 'relative', width: 80, height: 80 }}>
            <div style={{
              width: 80, height: 80, borderRadius: '50%',
              background: 'var(--gold)', overflow: 'hidden',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 22, fontWeight: 600, color: 'var(--ink)',
            }}>
              {avatarPreview
                ? <img src={avatarPreview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : iniciais(profile?.nome)
              }
            </div>
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              style={{
                position: 'absolute', bottom: 0, right: 0,
                width: 26, height: 26, borderRadius: '50%',
                background: 'var(--ink)', border: '2px solid var(--paper)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', padding: 0,
              }}>
              <i className="ti ti-camera" style={{ fontSize: 13, color: '#fff' }} aria-hidden="true"></i>
            </button>
          </div>
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            style={{
              marginTop: 10, background: 'none', border: 'none',
              fontSize: 12, color: 'var(--gold-deep)', cursor: 'pointer',
              fontFamily: 'var(--font-sans)', padding: 0,
            }}>
            {uploading ? 'Enviando...' : 'Trocar foto'}
          </button>
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFile} />
        </div>

        {/* Apelido */}
        <label style={{ display: 'block', marginBottom: 16 }}>
          <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginBottom: 5, fontWeight: 500 }}>
            Como gostaria de ser chamada?
          </span>
          <input
            type="text"
            value={apelido}
            onChange={e => setApelido(e.target.value)}
            placeholder={profile?.nome?.split(' ')[0] ?? ''}
            maxLength={30}
            style={{
              width: '100%', padding: '10px 12px', fontSize: 14,
              border: '0.5px solid var(--hair)', borderRadius: 10,
              outline: 'none', fontFamily: 'var(--font-sans)',
              boxSizing: 'border-box', background: 'var(--bg-soft)',
            }}
          />
        </label>

        {erro && (
          <div style={{
            fontSize: 12, padding: '8px 12px', borderRadius: 8, marginBottom: 12,
            background: 'var(--red-soft)', color: 'var(--red)',
          }}>{erro}</div>
        )}

        <button
          onClick={salvar}
          disabled={saving || uploading}
          style={{
            width: '100%', padding: '12px 18px',
            background: 'var(--ink)', color: 'var(--paper)',
            border: 'none', borderRadius: 12, fontSize: 14, fontWeight: 500,
            cursor: 'pointer', fontFamily: 'var(--font-sans)',
            opacity: (saving || uploading) ? 0.6 : 1,
          }}>
          {saving ? 'Salvando...' : 'Salvar'}
        </button>
      </div>
    </div>
  );
}
