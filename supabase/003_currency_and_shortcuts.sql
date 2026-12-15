-- Family Money Log: a currency per family, and personal keys for iPhone Shortcuts.

alter table public.households add column if not exists currency text not null default 'RWF';
alter table public.households drop constraint if exists households_currency_code;
alter table public.households add constraint households_currency_code check (currency ~ '^[A-Z]{3}$');

-- One Shortcuts key per person. Only a hash of the key is kept; the edge functions (service role) read it.
create table if not exists public.shortcut_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.shortcut_keys enable row level security;
-- No policies on purpose: the app never reads this table directly.

-- Lets the app show whether Shortcuts is turned on, without exposing the hash.
create or replace function public.my_shortcut_status()
returns table (connected boolean, created_at timestamptz, last_used_at timestamptz)
language sql stable security definer set search_path = public as $$
  select true, k.created_at, k.last_used_at from public.shortcut_keys k where k.user_id = auth.uid()
$$;
revoke all on function public.my_shortcut_status() from public, anon;
grant execute on function public.my_shortcut_status() to authenticated;
