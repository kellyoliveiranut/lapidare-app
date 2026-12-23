-- =============================================================
-- nutris.mensagens_modelos — textos editáveis das mensagens de WhatsApp
-- =============================================================
-- POR QUE: a Kelly quer ajustar sozinha o texto das mensagens da secretária
-- (remarcação, cancelamento, cobrança), na tela Personalização. Até aqui eram
-- fixos no código. Guarda só o que ela mudar: {"remarcacao": "...", ...};
-- null/ausente = texto padrão do app (lib/modelosMensagem.js).
--
-- Aditiva e idempotente. RLS: a tabela nutris já tem as policies por linha; a
-- coluna herda. Não guarda dado de paciente (os marcadores {nome}, {valor}…
-- são trocados no aparelho, na hora do envio).
-- ATENÇÃO À ORDEM: rode ANTES de publicar o código novo. Sem a coluna, a
-- Personalização salva o resto normalmente e os textos seguem os padrões.
-- Desfazer: supabase/desfazer/2026-12-23_mensagens_modelos_DESFAZER.sql
-- =============================================================
alter table public.nutris
  add column if not exists mensagens_modelos jsonb;

comment on column public.nutris.mensagens_modelos is
  'Textos editados das mensagens de WhatsApp (chaves: remarcacao, cancelamento, cobranca). null = padrão do app.';
