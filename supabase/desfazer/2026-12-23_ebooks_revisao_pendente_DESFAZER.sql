-- Desfaz 2026-12-23_ebooks_revisao_pendente.sql (o selo some; os itens continuam).
alter table public.ebooks drop column if exists revisao_pendente;
