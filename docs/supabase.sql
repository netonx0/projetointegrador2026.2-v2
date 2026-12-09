-- Rode este arquivo no SQL Editor do seu projeto Supabase.
-- As políticas permitem que cada pessoa acesse somente seus próprios dados.

create extension if not exists pgcrypto;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Nova conversa' check (char_length(title) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists conversations_owner_updated_idx
  on public.conversations (user_id, updated_at desc);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 12000),
  image_path text,
  audio_path text,
  provider text check (provider in ('grok', 'openai')),
  created_at timestamptz not null default now()
);

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at asc);

alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy "Users can read their conversations"
  on public.conversations for select using (auth.uid() = user_id);
create policy "Users can create their conversations"
  on public.conversations for insert with check (auth.uid() = user_id);
create policy "Users can update their conversations"
  on public.conversations for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete their conversations"
  on public.conversations for delete using (auth.uid() = user_id);

create policy "Users can read their messages"
  on public.messages for select using (auth.uid() = user_id);
create policy "Users can add messages to their conversations"
  on public.messages for insert with check (
    auth.uid() = user_id and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and c.user_id = auth.uid()
    )
  );
create policy "Users can delete their messages"
  on public.messages for delete using (auth.uid() = user_id);

-- GRANTs dão acesso às tabelas ao cliente autenticado; as políticas RLS acima
-- continuam limitando cada operação às linhas do próprio usuário.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, delete on public.messages to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plant-photos', 'plant-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Users can upload photos to their own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'plant-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users can view their own photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'plant-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users can delete their own photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'plant-photos' and (storage.foldername(name))[1] = auth.uid()::text);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plant-audios', 'plant-audios', false, 10485760, array['audio/webm', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/flac', 'audio/m4a'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Users can upload audio to their own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'plant-audios' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users can view their own audio"
  on storage.objects for select to authenticated
  using (bucket_id = 'plant-audios' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users can delete their own audio"
  on storage.objects for delete to authenticated
  using (bucket_id = 'plant-audios' and (storage.foldername(name))[1] = auth.uid()::text);

