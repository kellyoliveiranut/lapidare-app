-- Desfaz 2026-12-23_mensagens_modelos.sql. Os textos editados serão perdidos; o app volta aos textos padrão.
alter table public.nutris drop column if exists mensagens_modelos;
