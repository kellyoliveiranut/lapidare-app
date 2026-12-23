-- =============================================================
-- prescricoes_manuais — registro das prescrições manuais emitidas em PDF
-- =============================================================
-- POR QUE: a Prescrição manual (ficha da paciente e tela Shots) gera o PDF e não
-- deixava registro. Agora cada PDF gerado grava nome da paciente, título e itens
-- (nome, posologia, horário, observação) para consulta e para repetir com um clique.
-- DADO CLÍNICO: RLS ligada, política por nutri_efetiva() (Kelly e secretária da Kelly);
-- a secretária não exclui (mesma regra das parcelas). Só usuário autenticado.
-- Aditiva e idempotente. paciente_id fica null se a prescrição é avulsa (tela Shots) ou
-- se a paciente for excluída (o nome impresso permanece no registro).
-- Desfazer: supabase/desfazer/2026-12-23_prescricoes_manuais_DESFAZER.sql
-- =============================================================
create table if not exists public.prescricoes_manuais (
  id uuid primary key default gen_random_uuid(),
  nutri_id uuid not null,
  paciente_id uuid references public.pacientes(id) on delete set null,
  paciente_nome text not null,
  telefone text,
  titulo text not null,
  itens jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists prescricoes_manuais_nutri_pac_idx
  on public.prescricoes_manuais (nutri_id, paciente_id, created_at desc);
alter table public.prescricoes_manuais enable row level security;
drop policy if exists prescricoes_manuais_all on public.prescricoes_manuais;
create policy prescricoes_manuais_all on public.prescricoes_manuais
  for all to authenticated
  using (nutri_id = nutri_efetiva())
  with check (nutri_id = nutri_efetiva());
drop policy if exists sem_exclusao_secretaria on public.prescricoes_manuais;
create policy sem_exclusao_secretaria on public.prescricoes_manuais
  as restrictive for delete to authenticated
  using (not eh_secretaria());
