-- Corrige "permission denied for table conversations" em projetos já configurados.
-- Execute no SQL Editor do Supabase. As políticas RLS existentes continuam ativas
-- e limitam cada pessoa às próprias conversas e mensagens.

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, delete on public.messages to authenticated;

