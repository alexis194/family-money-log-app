-- MoMo Log: family shopping list ("things to buy") with reminders.
create table if not exists public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_by_name text,
  name text not null check (char_length(name) between 1 and 120),
  note text not null default '',
  remind_at timestamptz,
  repeat text not null default 'none' check (repeat in ('none', 'weekly', 'monthly')),
  done boolean not null default false,
  done_at timestamptz,
  done_by_name text,
  created_at timestamptz not null default now()
);

create index if not exists shopping_household on public.shopping_items (household_id, done, remind_at);

alter table public.shopping_items enable row level security;

drop policy if exists "family can read shopping" on public.shopping_items;
create policy "family can read shopping" on public.shopping_items
  for select to authenticated using (household_id = (select public.my_household()));

drop policy if exists "family can add shopping" on public.shopping_items;
create policy "family can add shopping" on public.shopping_items
  for insert to authenticated
  with check (household_id = (select public.my_household()) and created_by = (select auth.uid()));

drop policy if exists "family can edit shopping" on public.shopping_items;
create policy "family can edit shopping" on public.shopping_items
  for update to authenticated
  using (household_id = (select public.my_household()))
  with check (household_id = (select public.my_household()));

drop policy if exists "family can delete shopping" on public.shopping_items;
create policy "family can delete shopping" on public.shopping_items
  for delete to authenticated using (household_id = (select public.my_household()));
