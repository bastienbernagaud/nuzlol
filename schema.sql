-- Nuzlocke LoL : schema Supabase.
-- A executer une fois dans Supabase > SQL Editor.

-- Admins : adresses email des comptes admin (pas d'acces direct depuis le site).
create table if not exists public.admins (
  email text primary key
);

-- Une ligne par partie. Tout l'etat de la partie est dans `state` (jsonb).
-- `version` sert a detecter deux saisies simultanees.
create table if not exists public.runs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  state jsonb not null,
  version integer not null default 0
);

-- Historique : une ligne par game, avec l'etat d'avant pour pouvoir annuler.
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.runs(id) on delete cascade,
  number integer not null,
  created_at timestamptz not null default now(),
  payload jsonb not null,
  state_before jsonb not null,
  unique (run_id, number)
);

-- ---------------------------------------------------------------------------
-- Fonctions
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where email = auth.jwt() ->> 'email');
$$;

-- Enregistre une game : historique + nouvel etat, en une seule transaction.
create or replace function public.record_game(
  p_run uuid, p_version integer, p_number integer, p_new_state jsonb, p_payload jsonb
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_old jsonb;
begin
  select state into v_old from runs where id = p_run and version = p_version for update;
  if not found then
    raise exception 'conflict';
  end if;
  insert into games (run_id, number, payload, state_before) values (p_run, p_number, p_payload, v_old);
  update runs set state = p_new_state, version = version + 1 where id = p_run;
end;
$$;

-- Annule la derniere game : restaure l'etat d'avant et supprime la ligne d'historique.
create or replace function public.undo_last_game(p_run uuid, p_version integer)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_game uuid;
  v_state jsonb;
begin
  perform 1 from runs where id = p_run and version = p_version for update;
  if not found then
    raise exception 'conflict';
  end if;
  select id, state_before into v_game, v_state
    from games where run_id = p_run order by number desc limit 1;
  if v_game is null then
    raise exception 'no_game';
  end if;
  update runs set state = v_state, version = version + 1 where id = p_run;
  delete from games where id = v_game;
end;
$$;

revoke all on function public.record_game(uuid, integer, integer, jsonb, jsonb) from public, anon;
revoke all on function public.undo_last_game(uuid, integer) from public, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.record_game(uuid, integer, integer, jsonb, jsonb) to authenticated;
grant execute on function public.undo_last_game(uuid, integer) to authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Securite (Row Level Security)
-- Seuls les comptes connectes ont acces. Supprimer une partie : admin uniquement.
-- ---------------------------------------------------------------------------

alter table public.admins enable row level security;
alter table public.runs enable row level security;
alter table public.games enable row level security;

drop policy if exists runs_select on public.runs;
drop policy if exists runs_insert on public.runs;
drop policy if exists runs_update on public.runs;
drop policy if exists runs_delete on public.runs;
create policy runs_select on public.runs for select to authenticated using (true);
create policy runs_insert on public.runs for insert to authenticated with check (true);
create policy runs_update on public.runs for update to authenticated using (true) with check (true);
create policy runs_delete on public.runs for delete to authenticated using (public.is_admin());

drop policy if exists games_select on public.games;
drop policy if exists games_insert on public.games;
drop policy if exists games_delete on public.games;
create policy games_select on public.games for select to authenticated using (true);
create policy games_insert on public.games for insert to authenticated with check (true);
create policy games_delete on public.games for delete to authenticated using (true);

-- Aucune policy sur admins : la table n'est lisible que via is_admin().

-- A adapter puis executer pour te declarer admin :
-- insert into public.admins (email) values ('ton.email@exemple.fr');
