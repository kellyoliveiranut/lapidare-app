-- =============================================================
-- ebooks.revisao_pendente — item da Biblioteca aguardando revisão da Kelly
-- =============================================================
-- POR QUE: os 14 suplementos cadastrados em 23/12/2026 (Equaliv e Vitafor) vieram só
-- do rótulo/site do fabricante. Se servem para paciente em tratamento oncológico é
-- decisão clínica da Kelly. O selo "Aguardando revisão" aparece no card e o app pede
-- confirmação antes de atribuir o item a uma paciente. Ela tira o selo em "Marcar revisado".
-- Aditiva e idempotente. Os itens que já existiam ficam com false (sem selo).
-- Desfazer: supabase/desfazer/2026-12-23_ebooks_revisao_pendente_DESFAZER.sql
-- =============================================================
alter table public.ebooks
  add column if not exists revisao_pendente boolean not null default false;

update public.ebooks set revisao_pendente = true
 where tag = 'manipulados' and created_at >= '2026-12-23 13:00:00+00'
   and titulo in ('Nutri Mulher Equaliv','Nutri Imunidade A-Z Equaliv','Nutri Homem Equaliv','Nutri Silver Equaliv','Beauty+ Cabelo, Unha e Pele Equaliv','Vitamina D 2.000 UI Equaliv','Metilfolato Equaliv','Calcitratus Equaliv','Magnésio Dimalato Equaliv','Magnésio Inositol Equaliv','Hy Collagen Equaliv','Colágeno Type One Equaliv','Imunomult 60 cápsulas Vitafor','Vita D3 + Vit. C + Zinco 60 cápsulas Vitafor');
