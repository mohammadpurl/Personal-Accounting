-- Catalog images are small, private JPEG thumbnails. No public storage URLs.
create table public.products (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  slug text not null check (length(slug) between 1 and 100 and slug ~ '^[a-z0-9ءآأؤإئابتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژگکی]+(-[a-z0-9ءآأؤإئابتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژگکی]+)*$'),
  unit text not null check (length(trim(unit)) between 1 and 32),
  description text not null default '' check (length(description)<=500),
  image text check (length(image)<=100000 and image ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]+=*$'),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique(ledger_id,slug)
);
alter table public.products enable row level security;
revoke all on public.products from anon, authenticated, public;
grant select,insert(ledger_id,name,slug,unit,description,image),update(name,slug,unit,description,image) on public.products to authenticated;
create policy product_owner on public.products for all to authenticated
  using (public.has_role(ledger_id,'{owner}')) with check (public.has_role(ledger_id,'{owner}'));

-- An invoice records a trade, never a cash movement. All writes go through record_invoice.
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.ledgers(id) on delete cascade,
  direction text not null check (direction in ('purchase','sale')),
  invoice_no text not null check (length(trim(invoice_no)) between 1 and 60),
  issued_on date not null,
  person_id uuid not null references public.people(id),
  party_name text not null,
  invoice_total_rial bigint not null check(invoice_total_rial>0),
  line_items jsonb not null check(jsonb_array_length(line_items) between 1 and 100),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index invoices_purchase_no on public.invoices(ledger_id,person_id,lower(invoice_no)) where direction='purchase';
create unique index invoices_sale_no on public.invoices(ledger_id,lower(invoice_no)) where direction='sale';
create index invoices_by_date on public.invoices(ledger_id,issued_on desc,id);
alter table public.invoices enable row level security;
revoke all on public.invoices from public,anon,authenticated;
grant select on public.invoices to authenticated;
create policy invoice_owner on public.invoices for select to authenticated using(public.has_role(ledger_id,'{owner}'));

create function public.record_invoice(p_ledger uuid,p_direction text,p_no text,p_date date,p_person uuid,p_lines jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  party text;
  row_data jsonb;
  product record;
  items jsonb:='[]';
  amount numeric;
  total numeric:=0;
  saved uuid;
begin
  perform public.require(public.has_role(p_ledger,'{owner}'),'owner only');
  select p.full_name into party from public.people p join public.ledgers l on p.workspace_id=l.workspace_id
    where l.id=p_ledger and p.id=p_person and p.archived_at is null;
  perform public.require(found,'invalid invoice party');
  perform public.require(jsonb_typeof(p_lines)='array' and jsonb_array_length(p_lines) between 1 and 100,'invalid invoice lines');
  for row_data in select value from jsonb_array_elements(p_lines) loop
    select id,name,unit,slug into product from public.products
      where ledger_id=p_ledger and id=(row_data->>'product_id')::uuid for share;
    perform public.require(found,'invalid invoice product');
    perform public.require(row_data->>'quantity' ~ '^[0-9]{1,12}([.][0-9]{1,6})?$'
      and row_data->>'unit_price_rial' ~ '^[0-9]{1,18}$','invalid invoice amount');
    amount:=(row_data->>'quantity')::numeric*(row_data->>'unit_price_rial')::numeric;
    perform public.require(amount>0 and amount=trunc(amount),'expected positive whole rials');
    total:=total+amount;
    perform public.require(total<=999999999999999999,'invoice amount too large');
    items:=items||jsonb_build_array(jsonb_build_object('product_id',product.id,'slug',product.slug,
      'name',product.name,'unit',product.unit,'quantity',row_data->>'quantity',
      'unit_price_rial',row_data->>'unit_price_rial','line_total_rial',amount::bigint::text));
  end loop;
  insert into public.invoices(ledger_id,direction,invoice_no,issued_on,person_id,party_name,invoice_total_rial,line_items)
    values(p_ledger,p_direction,translate(btrim(p_no),'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789'),p_date,p_person,party,total::bigint,items) returning id into saved;
  return saved;
end;
$$;
revoke all on function public.record_invoice(uuid,text,text,date,uuid,jsonb) from public,anon;
grant execute on function public.record_invoice(uuid,text,text,date,uuid,jsonb) to authenticated;
