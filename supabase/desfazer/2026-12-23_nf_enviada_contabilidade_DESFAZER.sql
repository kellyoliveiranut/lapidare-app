-- Desfaz 2026-12-23_nf_enviada_contabilidade.sql. Perde apenas o registro de "enviada".
alter table public.vendas drop column if exists nf_enviada_em;
