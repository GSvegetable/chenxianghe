create table if not exists public.gs0z1_channel_posts (
  message_id bigint primary key,
  body text not null,
  posted_at timestamptz not null,
  link text not null,
  tags jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists gs0z1_channel_posts_posted_at_idx
  on public.gs0z1_channel_posts (posted_at desc);

alter table public.gs0z1_channel_posts enable row level security;
revoke all on public.gs0z1_channel_posts from anon, authenticated;
grant all on public.gs0z1_channel_posts to service_role;

create or replace function public.gs0z1_search_posts(
  p_query text,
  p_limit integer default 10,
  p_offset integer default 0
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_terms text[];
  v_total integer;
  v_posts jsonb;
begin
  select array_agg(term)
    into v_terms
  from (
    select distinct lower(trim(x)) as term
    from unnest(regexp_split_to_array(coalesce(p_query, ''), '[[:space:],，。.!！?？、;；]+')) as x
    where trim(x) <> ''
    limit 8
  ) terms;

  if v_terms is null or cardinality(v_terms) = 0 then
    return jsonb_build_object('total', 0, 'posts', '[]'::jsonb);
  end if;

  with scored as (
    select p.*,
      (select count(*) from unnest(v_terms) t where lower(p.body) like '%' || t || '%') as score
    from public.gs0z1_channel_posts p
  ),
  matched as (
    select * from scored
    where score = cardinality(v_terms)
       or not exists (select 1 from scored s where s.score = cardinality(v_terms))
       and score > 0
  )
  select count(*) into v_total from matched;

  with scored as (
    select p.*,
      (select count(*) from unnest(v_terms) t where lower(p.body) like '%' || t || '%') as score
    from public.gs0z1_channel_posts p
  ),
  matched as (
    select * from scored
    where score = cardinality(v_terms)
       or not exists (select 1 from scored s where s.score = cardinality(v_terms))
       and score > 0
  )
  select coalesce(jsonb_agg(to_jsonb(page_row) - 'score'), '[]'::jsonb)
    into v_posts
  from (
    select * from matched
    order by score desc, posted_at desc
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    offset greatest(coalesce(p_offset, 0), 0)
  ) page_row;

  return jsonb_build_object('total', v_total, 'posts', v_posts);
end;
$$;

revoke all on function public.gs0z1_search_posts(text, integer, integer) from public, anon, authenticated;
grant execute on function public.gs0z1_search_posts(text, integer, integer) to service_role;
