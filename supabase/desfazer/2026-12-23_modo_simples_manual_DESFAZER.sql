-- Desfaz 2026-12-23_modo_simples_manual.sql. A coluna modo_simples (antiga) não foi alterada.
alter table public.pacientes drop column if exists modo_simples_manual;
