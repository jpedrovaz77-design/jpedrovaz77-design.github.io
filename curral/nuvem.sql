-- Meu Gado — banco da sua conta na nuvem (Supabase).
-- Cole isto em: seu projeto → SQL Editor → New query → Run.
-- Pode rodar quantas vezes quiser: nao apaga nada e so recria as regras.

create table if not exists public.curral (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  dados         jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);

alter table public.curral enable row level security;

drop policy if exists "dono le"       on public.curral;
drop policy if exists "dono cria"     on public.curral;
drop policy if exists "dono atualiza" on public.curral;

create policy "dono le"       on public.curral for select using (auth.uid() = user_id);
create policy "dono cria"     on public.curral for insert with check (auth.uid() = user_id);
create policy "dono atualiza" on public.curral for update using (auth.uid() = user_id)
                                                  with check (auth.uid() = user_id);

create or replace function public.curral_toca() returns trigger
language plpgsql as $$
begin
  new.atualizado_em = now();
  return new;
end $$;

drop trigger if exists curral_toca on public.curral;
create trigger curral_toca before update on public.curral
  for each row execute function public.curral_toca();
