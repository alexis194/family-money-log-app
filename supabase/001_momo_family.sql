-- MoMo Log: family accounts and shared transactions.
-- Each family (household) has one owner (Amani) and members. Everyone in a family sees the family's transactions.

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  role text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now()
);

create table if not exists public.transactions (
  id uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,  -- history stays if a member is removed
  created_by_name text,
  amount numeric not null check (amount >= 0),
  fee numeric,
  direction text not null default 'unknown',
  counterparty text,
  transaction_ref text,
  tx_date timestamptz not null,
  category text check (category in ('personal', 'work', 'family')),
  note text not null default '',
  source text not null default 'manual',
  source_asset_id text,
  raw_text text not null default '',
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, created_by, dedupe_key)
);

create index if not exists transactions_household_date on public.transactions (household_id, tx_date desc);
create index if not exists members_household on public.members (household_id);

-- The family of the person who is signed in.
create or replace function public.my_household()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select household_id from public.members where user_id = auth.uid()
$$;

revoke all on function public.my_household() from public, anon;
grant execute on function public.my_household() to authenticated;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists transactions_touch on public.transactions;
create trigger transactions_touch before update on public.transactions
for each row execute function public.touch_updated_at();

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "family can read household" on public.households;
create policy "family can read household" on public.households
  for select to authenticated using (id = (select public.my_household()));

drop policy if exists "family can read members" on public.members;
create policy "family can read members" on public.members
  for select to authenticated using (household_id = (select public.my_household()));

drop policy if exists "family can read transactions" on public.transactions;
create policy "family can read transactions" on public.transactions
  for select to authenticated using (household_id = (select public.my_household()));

drop policy if exists "family can add own transactions" on public.transactions;
create policy "family can add own transactions" on public.transactions
  for insert to authenticated
  with check (household_id = (select public.my_household()) and created_by = (select auth.uid()));

drop policy if exists "family can edit transactions" on public.transactions;
create policy "family can edit transactions" on public.transactions
  for update to authenticated
  using (household_id = (select public.my_household()))
  with check (household_id = (select public.my_household()));

drop policy if exists "family can delete transactions" on public.transactions;
create policy "family can delete transactions" on public.transactions
  for delete to authenticated using (household_id = (select public.my_household()));

-- Accounts are created only by the momo-accounts edge function (service role), never directly by the app.
