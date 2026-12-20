-- ============================================================
-- Module de draft : deux capitaines volontaires composent leur
-- équipe le temps d'un match, avec un nom et une couleur de maillot.
--
-- En interne, l'équipe du capitaine A occupe la place "noir" et celle
-- du capitaine B la place "blanc" : les présences, la feuille de match
-- et les stats joueurs continuent de fonctionner sans changement.
--
-- Toutes les écritures passent par des fonctions serveur qui vérifient
-- les règles (tour de jeu, capitaine, joueur disponible).
-- À exécuter une fois dans Supabase > SQL Editor.
-- ============================================================

create table if not exists public.drafts (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  training_id uuid not null unique references public.trainings(id) on delete cascade,
  status text not null default 'recruiting' check (status in ('recruiting', 'drafting')),
  captain_a uuid references public.players(id) on delete set null,
  captain_b uuid references public.players(id) on delete set null,
  name_a text,
  name_b text,
  color_a text not null default '#003F6E',
  color_b text not null default '#C9A227',
  first_pick text check (first_pick in ('a', 'b')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.draft_picks (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.drafts(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  side text not null check (side in ('a', 'b')),
  pick_number int not null,
  created_at timestamptz not null default now(),
  unique (draft_id, player_id),
  unique (draft_id, pick_number)
);

alter table public.drafts enable row level security;
alter table public.draft_picks enable row level security;

-- Lecture : les joueurs de la même ligue. Aucune écriture directe (fonctions ci-dessous).
drop policy if exists drafts_select on public.drafts;
create policy drafts_select on public.drafts for select using (
  league_id in (select p.league_id from public.players p where p.auth_user_id = auth.uid())
);

drop policy if exists draft_picks_select on public.draft_picks;
create policy draft_picks_select on public.draft_picks for select using (
  draft_id in (
    select d.id from public.drafts d
    where d.league_id in (select p.league_id from public.players p where p.auth_user_id = auth.uid())
  )
);

-- ------------------------------------------------------------
-- Utilitaires internes
-- ------------------------------------------------------------

-- Joueur connecté
create or replace function public.draft_me()
returns public.players
language sql stable security definer set search_path = public as $$
  select * from public.players where auth_user_id = auth.uid() limit 1
$$;

-- Démarrage : capitaines placés dans leur équipe, gardiens répartis d'office,
-- premier choix tiré au sort.
create or replace function public.draft_start(p_draft uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  d public.drafts;
  g record;
  i int := 0;
begin
  select * into d from public.drafts where id = p_draft;

  update public.drafts
     set status = 'drafting',
         first_pick = case when random() < 0.5 then 'a' else 'b' end,
         updated_at = now()
   where id = p_draft;

  update public.attendance set team = 'noir'
   where training_id = d.training_id and player_id = d.captain_a;
  update public.attendance set team = 'blanc'
   where training_id = d.training_id and player_id = d.captain_b;

  for g in
    select a.id
      from public.attendance a
      join public.players p on p.id = a.player_id
     where a.training_id = d.training_id
       and a.status = 'present'
       and p.position = 'gardien'
     order by random()
  loop
    update public.attendance
       set team = case when i % 2 = 0 then 'noir' else 'blanc' end
     where id = g.id;
    i := i + 1;
  end loop;
end;
$$;

-- ------------------------------------------------------------
-- Actions des joueurs
-- ------------------------------------------------------------

-- Se proposer comme capitaine (crée le draft s'il n'existe pas encore)
create or replace function public.draft_volunteer(p_training uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me public.players;
  t public.trainings;
  d public.drafts;
begin
  me := public.draft_me();
  if me.id is null then raise exception 'Joueur introuvable'; end if;

  select * into t from public.trainings where id = p_training;
  if t.id is null or t.league_id <> me.league_id then raise exception 'Match introuvable'; end if;
  if t.date_time < now() - interval '3 hours' then raise exception 'Ce match est déjà passé'; end if;

  if me.position = 'gardien' then raise exception 'Les gardiens ne peuvent pas être capitaines'; end if;
  if not exists (
    select 1 from public.attendance
     where training_id = p_training and player_id = me.id and status = 'present'
  ) then
    raise exception 'Il faut être inscrit comme présent pour être capitaine';
  end if;

  insert into public.drafts (league_id, training_id)
  values (me.league_id, p_training)
  on conflict (training_id) do nothing;

  select * into d from public.drafts where training_id = p_training for update;

  if d.status <> 'recruiting' then raise exception 'Le draft a déjà commencé'; end if;
  if d.captain_a = me.id or d.captain_b = me.id then return; end if;

  if d.captain_a is null then
    update public.drafts set captain_a = me.id, updated_at = now() where id = d.id;
  elsif d.captain_b is null then
    update public.drafts set captain_b = me.id, updated_at = now() where id = d.id;
    perform public.draft_start(d.id);
  else
    raise exception 'Il y a déjà deux capitaines';
  end if;
end;
$$;

-- Se retirer comme capitaine (tant que le draft n'a pas commencé)
create or replace function public.draft_withdraw(p_training uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me public.players;
  d public.drafts;
begin
  me := public.draft_me();
  select * into d from public.drafts where training_id = p_training for update;
  if d.id is null then return; end if;
  if d.status <> 'recruiting' then raise exception 'Le draft a déjà commencé'; end if;

  update public.drafts
     set captain_a = case when captain_a = me.id then null else captain_a end,
         captain_b = case when captain_b = me.id then null else captain_b end,
         updated_at = now()
   where id = d.id;

  delete from public.drafts where id = d.id and captain_a is null and captain_b is null;
end;
$$;

-- Nom et couleur de l'équipe du capitaine connecté
create or replace function public.draft_set_team(p_training uuid, p_name text, p_color text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me public.players;
  d public.drafts;
  clean_name text := nullif(left(trim(coalesce(p_name, '')), 30), '');
begin
  me := public.draft_me();
  select * into d from public.drafts where training_id = p_training for update;
  if d.id is null then raise exception 'Draft introuvable'; end if;
  if p_color !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Couleur invalide'; end if;

  if d.captain_a = me.id then
    update public.drafts set name_a = clean_name, color_a = p_color, updated_at = now() where id = d.id;
  elsif d.captain_b = me.id then
    update public.drafts set name_b = clean_name, color_b = p_color, updated_at = now() where id = d.id;
  else
    raise exception 'Seuls les capitaines peuvent personnaliser leur équipe';
  end if;
end;
$$;

-- Choisir un joueur (draft "serpent" : A, B, B, A, A, B…)
create or replace function public.draft_pick(p_training uuid, p_player uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me public.players;
  d public.drafts;
  n int;
  turn text;
  my_side text;
begin
  me := public.draft_me();
  select * into d from public.drafts where training_id = p_training for update;
  if d.id is null or d.status <> 'drafting' then raise exception 'Le draft n''est pas en cours'; end if;

  select count(*) into n from public.draft_picks where draft_id = d.id;
  if ((n + 1) / 2) % 2 = 0 then
    turn := d.first_pick;
  else
    turn := case when d.first_pick = 'a' then 'b' else 'a' end;
  end if;

  my_side := case when d.captain_a = me.id then 'a' when d.captain_b = me.id then 'b' else null end;
  if my_side is null then raise exception 'Seuls les capitaines peuvent choisir'; end if;
  if my_side <> turn then raise exception 'Ce n''est pas ton tour'; end if;

  if p_player = d.captain_a or p_player = d.captain_b then raise exception 'Ce joueur est capitaine'; end if;
  if exists (select 1 from public.draft_picks where draft_id = d.id and player_id = p_player) then
    raise exception 'Ce joueur a déjà été choisi';
  end if;
  if not exists (
    select 1
      from public.attendance a
      join public.players p on p.id = a.player_id
     where a.training_id = p_training
       and a.player_id = p_player
       and a.status = 'present'
       and coalesce(p.position, '') <> 'gardien'
  ) then
    raise exception 'Ce joueur n''est pas disponible';
  end if;

  insert into public.draft_picks (draft_id, player_id, side, pick_number)
  values (d.id, p_player, turn, n + 1);

  update public.attendance
     set team = case when turn = 'a' then 'noir' else 'blanc' end
   where training_id = p_training and player_id = p_player;

  update public.drafts set updated_at = now() where id = d.id;
end;
$$;

-- Annuler le draft (admin) : les équipes habituelles reprennent leur place
create or replace function public.draft_cancel(p_training uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me public.players;
  d public.drafts;
begin
  me := public.draft_me();
  select * into d from public.drafts where training_id = p_training;
  if d.id is null then return; end if;
  if me.league_id <> d.league_id or me.role not in ('admin', 'super_admin') then
    raise exception 'Seul un admin peut annuler un draft';
  end if;

  update public.attendance set team = null where training_id = p_training;
  delete from public.drafts where id = d.id;
end;
$$;

-- Les utilitaires internes ne sont pas appelables depuis l'app
revoke execute on function public.draft_start(uuid) from public, anon, authenticated;
revoke execute on function public.draft_me() from public, anon;

grant execute on function public.draft_volunteer(uuid) to authenticated;
grant execute on function public.draft_withdraw(uuid) to authenticated;
grant execute on function public.draft_set_team(uuid, text, text) to authenticated;
grant execute on function public.draft_pick(uuid, uuid) to authenticated;
grant execute on function public.draft_cancel(uuid) to authenticated;
