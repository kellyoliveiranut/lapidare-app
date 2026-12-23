-- =============================================================
-- pacientes.modo_simples_manual — escolha manual do Modo simples
-- =============================================================
-- POR QUE: o Modo simples passa a ligar sozinho para paciente com mais de 50 anos
-- (regra no app, calculada pela data de nascimento: lib/modoSimplesAuto.js). Para a
-- nutri/secretária ainda poder DESLIGAR para alguém dessa idade, a escolha manual
-- precisa ser distinguível do padrão:
--   null  = automático (vale a idade)   true = ligado à mão   false = desligado à mão
--
-- Backfill: quem já tinha modo_simples = true fica com manual = true (a escolha que
-- já existia continua valendo). Todas as outras ficam null (automático).
--
-- Aditiva e idempotente. RLS: pacientes já tem as policies por linha; a coluna herda.
-- Não é dado clínico (preferência de tela).
-- ATENÇÃO À ORDEM: rode ANTES de publicar o código novo. Sem a coluna, o botão da
-- ficha não consegue gravar a escolha (o app mostra aviso); o resto funciona.
-- Desfazer: supabase/desfazer/2026-12-23_modo_simples_manual_DESFAZER.sql
-- =============================================================
alter table public.pacientes
  add column if not exists modo_simples_manual boolean;

update public.pacientes
   set modo_simples_manual = true
 where modo_simples = true and modo_simples_manual is null;

comment on column public.pacientes.modo_simples_manual is
  'Escolha manual do Modo simples. null = automático (mais de 50 anos liga sozinho); true/false = definido na ficha.';

-- Conferência:
--   select count(*) filter (where modo_simples_manual is true)  as ligadas_a_mao,
--          count(*) filter (where modo_simples_manual is null)  as automaticas,
--          count(*) filter (where nascimento is null)           as sem_nascimento
--     from public.pacientes;
