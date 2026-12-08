-- Rode este arquivo somente se você já executou a versão anterior de supabase.sql.
-- Ele acrescenta o suporte a áudio sem recriar as tabelas de conversas.

alter table public.messages add column if not exists audio_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plant-audios', 'plant-audios', false, 10485760, array['audio/webm', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/flac', 'audio/m4a'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can upload audio to their own folder" on storage.objects;
drop policy if exists "Users can view their own audio" on storage.objects;
drop policy if exists "Users can delete their own audio" on storage.objects;

create policy "Users can upload audio to their own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'plant-audios' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users can view their own audio"
  on storage.objects for select to authenticated
  using (bucket_id = 'plant-audios' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users can delete their own audio"
  on storage.objects for delete to authenticated
  using (bucket_id = 'plant-audios' and (storage.foldername(name))[1] = auth.uid()::text);
