-- =============================================================
-- vendas.nf_enviada_em — quando os dados da nota foram enviados à contabilidade
-- =============================================================
-- POR QUE: o envio à contabilidade é feito pelo WhatsApp Web (link wa.me) e o app
-- não sabia que ele aconteceu. Resultado: ninguém enxerga quem já teve os dados
-- enviados e ainda espera a nota, e quem nunca foi enviado. Com esta coluna o
-- cartão "Notas fiscais" mostra três situações: sem envio, enviada (aguardando
-- a nota) e emitida.
--
-- Só registra o clique em "Enviar à contabilidade". O app não vê o WhatsApp: se a
-- mensagem não foi enviada de fato, a secretária pode voltar a enviar (o carimbo
-- é reescrito).
--
-- Aditiva e idempotente. RLS: a policy de `vendas` é por linha (nutri_id), a coluna
-- nova herda a proteção. Não há dado clínico.
-- ATENÇÃO À ORDEM: rode esta migration ANTES de publicar o código novo (o app tem
-- fallback e continua funcionando sem a coluna, mas sem mostrar o envio).
-- Desfazer: supabase/desfazer/2026-12-23_nf_enviada_contabilidade_DESFAZER.sql
-- =============================================================
alter table public.vendas
  add column if not exists nf_enviada_em timestamptz;

comment on column public.vendas.nf_enviada_em is
  'Quando a secretária/nutri clicou em "Enviar à contabilidade" para esta venda. Nulo = dados ainda não enviados.';

-- Conferência:
--   select column_name, data_type from information_schema.columns
--    where table_schema='public' and table_name='vendas' and column_name='nf_enviada_em';
