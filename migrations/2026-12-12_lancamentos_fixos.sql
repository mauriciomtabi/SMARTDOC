-- Lançamentos fixos (recorrentes): modelo + controle de geração por mês
create table if not exists public.recurring_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  description text not null,
  amount numeric not null,
  type text not null check (type in ('income','expense')),
  category text,
  payment_method text,
  day_of_month int not null check (day_of_month between 1 and 31),
  start_month text not null check (start_month ~ '^\d{4}-\d{2}$'),
  active boolean not null default true,
  created_at bigint
);
alter table public.recurring_transactions enable row level security;
drop policy if exists "rec select own" on public.recurring_transactions;
drop policy if exists "rec insert own" on public.recurring_transactions;
drop policy if exists "rec update own" on public.recurring_transactions;
drop policy if exists "rec delete own" on public.recurring_transactions;
create policy "rec select own" on public.recurring_transactions for select using (auth.uid() = user_id);
create policy "rec insert own" on public.recurring_transactions for insert with check (auth.uid() = user_id);
create policy "rec update own" on public.recurring_transactions for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "rec delete own" on public.recurring_transactions for delete using (auth.uid() = user_id);

-- Marca "já gerado neste mês": se o lançamento do mês for excluído, ele não volta
create table if not exists public.recurring_generated (
  recurring_id uuid not null references public.recurring_transactions on delete cascade,
  month text not null,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  primary key (recurring_id, month)
);
alter table public.recurring_generated enable row level security;
drop policy if exists "recgen select own" on public.recurring_generated;
drop policy if exists "recgen insert own" on public.recurring_generated;
create policy "recgen select own" on public.recurring_generated for select using (auth.uid() = user_id);
create policy "recgen insert own" on public.recurring_generated for insert with check (auth.uid() = user_id);

alter table public.transactions add column if not exists recurring_id uuid references public.recurring_transactions on delete set null;

-- Gera os lançamentos fixos de um mês ('YYYY-MM') para o usuário logado. Retorna quantos criou.
create or replace function public.generate_recurring(p_month text)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
  last_day integer;
begin
  if p_month !~ '^\d{4}-\d{2}$' then
    raise exception 'mes invalido';
  end if;
  last_day := extract(day from (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day'))::int;

  with due as (
    select r.* from recurring_transactions r
    where r.user_id = auth.uid()
      and r.active
      and r.start_month <= p_month
      and not exists (select 1 from recurring_generated g where g.recurring_id = r.id and g.month = p_month)
  ), marked as (
    insert into recurring_generated (recurring_id, month, user_id)
    select id, p_month, auth.uid() from due
    on conflict do nothing
    returning recurring_id
  )
  insert into transactions (user_id, description, amount, type, status, category, payment_method, date, created_at, recurring_id)
  select d.user_id, d.description, d.amount, d.type, 'pending', d.category, d.payment_method,
         p_month || '-' || lpad(least(d.day_of_month, last_day)::text, 2, '0'),
         (extract(epoch from now()) * 1000)::bigint, d.id
  from due d join marked m on m.recurring_id = d.id;

  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.generate_recurring(text) from public, anon;
grant execute on function public.generate_recurring(text) to authenticated;
