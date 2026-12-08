begin;

alter table public.perfumes drop constraint perfumes_profile_check;
alter table public.perfumes add constraint perfumes_profile_check check (profile in (
  'Fresh', 'Citrus', 'Floral', 'Woody', 'Amber', 'Gourmand', 'Fruity', 'Aquatic',
  'Green', 'Aromatic', 'Spicy', 'Leather', 'Chypre', 'Fougère', 'Musky', 'Powdery'
));
alter table public.perfumes add column import_sources jsonb not null default '[]'::jsonb
  check (jsonb_typeof(import_sources) = 'array');

-- Only the Edge Function's service role can read or populate this five-minute cache.
create table public.fragrance_lookup_cache (
  key text primary key check (length(key) <= 1024),
  response jsonb not null,
  expires_at timestamptz not null
);
create index fragrance_lookup_cache_expiry on public.fragrance_lookup_cache (expires_at);
alter table public.fragrance_lookup_cache enable row level security;
revoke all on table public.fragrance_lookup_cache from public, anon, authenticated;
grant select, insert, update, delete on table public.fragrance_lookup_cache to service_role;

create table private.fragrance_lookup_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_start timestamptz not null,
  calls integer not null
);
alter table private.fragrance_lookup_limits enable row level security;
revoke all on table private.fragrance_lookup_limits from public, anon, authenticated;

-- Check staff membership and atomically limit each staff account to 30 calls/minute.
create function public.staff_fragrance_lookup_access()
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  allowed boolean;
  now_at timestamptz := clock_timestamp();
begin
  perform private.require_catalog_staff();
  insert into private.fragrance_lookup_limits (user_id, window_start, calls)
  values ((select auth.uid()), now_at, 1)
  on conflict (user_id) do update set
    window_start = case when fragrance_lookup_limits.window_start <= now_at - interval '1 minute'
      then now_at else fragrance_lookup_limits.window_start end,
    calls = case when fragrance_lookup_limits.window_start <= now_at - interval '1 minute'
      then 1 else least(fragrance_lookup_limits.calls + 1, 31) end
  returning calls <= 30 into allowed;
  return allowed;
end;
$$;
revoke all on function public.staff_fragrance_lookup_access() from public, anon, authenticated;
grant execute on function public.staff_fragrance_lookup_access() to authenticated;

create function private.validate_fragrance_sources(sources jsonb)
returns void
language plpgsql set search_path = ''
as $$
declare
  source jsonb;
begin
  if jsonb_typeof(sources) is distinct from 'array' then
    raise exception 'Invalid fragrance import history.';
  end if;
  if jsonb_array_length(sources) > 1000 then
    raise exception 'Too many fragrance import history entries.';
  end if;
  for source in select value from jsonb_array_elements(sources) loop
    if jsonb_typeof(source) is distinct from 'object'
      or source->>'provider' is distinct from '10ml'
      or source->>'url' is distinct from 'https://10ml.com/perfume-api'
      or jsonb_typeof(source->'id') is distinct from 'string'
      or coalesce(source->>'id', '') !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$'
      or jsonb_typeof(source->'concentration') is distinct from 'string'
      or length(source->>'concentration') > 80
      or jsonb_typeof(source->'importedAt') is distinct from 'string'
      or jsonb_typeof(source->'fields') is distinct from 'array' then
      raise exception 'Invalid fragrance import history entry.';
    end if;
    perform (source->>'importedAt')::timestamptz;
    if jsonb_array_length(source->'fields') = 0 or exists (
      select 1 from jsonb_array_elements_text(source->'fields') as entry(field)
      where field is null or field not in ('name', 'brand', 'profile', 'gender', 'occasions', 'description', 'top', 'middle', 'base')
    ) then
      raise exception 'Invalid fragrance import fields.';
    end if;
  end loop;
end;
$$;
revoke all on function private.validate_fragrance_sources(jsonb) from public, anon, authenticated;


create or replace function private.catalog_listing(listing public.perfumes, include_stock boolean)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', listing.id, 'name', listing.name, 'brand', listing.brand,
    'profile', listing.profile, 'image', listing.image, 'gallery', listing.gallery,
    'description', listing.description, 'gender', listing.gender, 'occasions', listing.occasions,
    'available', listing.available, 'importSources', listing.import_sources,
    'notes', jsonb_build_array(listing.top_notes, listing.middle_notes, listing.base_notes),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', variant.id, 'concentration', variant.concentration, 'available', variant.available,
        'description', variant.description, 'images', variant.images,
        'notes', case when cardinality(variant.top_notes) + cardinality(variant.middle_notes)
          + cardinality(variant.base_notes) > 0 then
          jsonb_build_array(variant.top_notes, variant.middle_notes, variant.base_notes) end,
        'sizes', sizes.options
      ) || case when include_stock then jsonb_build_object('remainingMl', variant.remaining_ml)
                else '{}'::jsonb end order by variant.sort_order, variant.id)
      from public.concentration_variants as variant
      cross join lateral (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', size.id, 'ml', size.ml, 'centavos', size.centavos
        ) || case when include_stock then '{}'::jsonb else jsonb_build_object(
          'maxQuantity', case when listing.available and variant.available
            then floor(variant.remaining_ml / size.ml)::integer else 0 end
        ) end order by size.ml), '[]'::jsonb) as options
        from public.decant_sizes as size
        where size.perfume_id = listing.id and size.variant_id = variant.id
      ) as sizes
      where variant.perfume_id = listing.id and (include_stock or sizes.options <> '[]'::jsonb)
    ), '[]'::jsonb)
  ) || case when include_stock then
    jsonb_build_object('revision', listing.revision, 'published', listing.published) else '{}'::jsonb end;
$$;

create or replace function public.staff_save_listing(listing jsonb, expected_revision integer)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  listing_id text := listing->>'id';
  variant jsonb;
  size jsonb;
  variant_id text;
  variant_order integer := 0;
  previous_photos text[] := '{}';
  current_photos text[];
begin
  perform private.require_catalog_staff();
  if listing ? 'importSources' then
    perform private.validate_fragrance_sources(listing->'importSources');
  end if;
  if coalesce(jsonb_array_length(listing->'variants'), 0) = 0
      or exists (
        select 1 from jsonb_array_elements(listing->'variants') as item
        where coalesce(jsonb_array_length(item->'sizes'), 0) = 0
      ) then
    raise exception 'Add at least one concentration with a priced size for each.';
  end if;

  if expected_revision is not null then
    perform private.editable_catalog_listing(listing_id, expected_revision);
    previous_photos := private.catalog_photo_paths(listing_id);
    update public.perfumes
    set name = listing->>'name', brand = listing->>'brand', profile = listing->>'profile',
        image = listing->>'image', gallery = array(select jsonb_array_elements_text(listing->'gallery')),
        description = coalesce(listing->>'description', ''), gender = listing->>'gender',
        import_sources = coalesce(listing->'importSources', import_sources),
        occasions = array(select jsonb_array_elements_text(listing->'occasions')),
        available = (listing->>'available')::boolean, published = (listing->>'published')::boolean,
        revision = revision + 1,
        top_notes = array(select jsonb_array_elements_text(listing->'notes'->0)),
        middle_notes = array(select jsonb_array_elements_text(listing->'notes'->1)),
        base_notes = array(select jsonb_array_elements_text(listing->'notes'->2))
    where id = listing_id;
  else
    insert into public.perfumes (
      id, name, brand, profile, image, gallery, description, gender, occasions,
      available, published, top_notes, middle_notes, base_notes, import_sources
    ) values (
      listing_id, listing->>'name', listing->>'brand', listing->>'profile', listing->>'image',
      array(select jsonb_array_elements_text(listing->'gallery')), coalesce(listing->>'description', ''), listing->>'gender',
      array(select jsonb_array_elements_text(listing->'occasions')), (listing->>'available')::boolean, true,
      array(select jsonb_array_elements_text(listing->'notes'->0)),
      array(select jsonb_array_elements_text(listing->'notes'->1)),
      array(select jsonb_array_elements_text(listing->'notes'->2)), coalesce(listing->'importSources', '[]'::jsonb)
    ) on conflict (id) do nothing;
    if not found then
      raise exception 'A listing with this address already exists. Refresh the dashboard before adding it.';
    end if;
  end if;

  delete from public.concentration_variants as existing
  where existing.perfume_id = listing_id and not exists (
    select 1 from jsonb_array_elements(listing->'variants') as item where item->>'id' = existing.id
  );

  for variant in select value from jsonb_array_elements(listing->'variants') loop
    variant_id := variant->>'id';
    variant_order := variant_order + 1;
    insert into public.concentration_variants (
      perfume_id, id, concentration, top_notes, middle_notes, base_notes,
      description, images, available, remaining_ml, sort_order
    ) values (
      listing_id, variant_id, variant->>'concentration',
      array(select jsonb_array_elements_text(nullif(variant->'notes'->0, 'null'::jsonb))),
      array(select jsonb_array_elements_text(nullif(variant->'notes'->1, 'null'::jsonb))),
      array(select jsonb_array_elements_text(nullif(variant->'notes'->2, 'null'::jsonb))),
      nullif(variant->>'description', ''), array(select jsonb_array_elements_text(nullif(variant->'images', 'null'::jsonb))),
      (variant->>'available')::boolean, (variant->>'remainingMl')::numeric, variant_order
    ) on conflict (perfume_id, id) do update set
      top_notes = excluded.top_notes, middle_notes = excluded.middle_notes, base_notes = excluded.base_notes,
      description = excluded.description, images = excluded.images, available = excluded.available,
      sort_order = excluded.sort_order
    where public.concentration_variants.concentration = excluded.concentration;
    if not found then
      raise exception 'Remove the old concentration and add a new one to change its type.';
    end if;

    delete from public.decant_sizes as existing
    where existing.perfume_id = listing_id and existing.variant_id = variant->>'id' and not exists (
      select 1 from jsonb_array_elements(variant->'sizes') as item where item->>'id' = existing.id
    );
    for size in select value from jsonb_array_elements(variant->'sizes') loop
      insert into public.decant_sizes (perfume_id, variant_id, id, ml, centavos)
      values (listing_id, variant_id, size->>'id', (size->>'ml')::numeric, (size->>'centavos')::integer)
      on conflict on constraint decant_sizes_pkey do update set centavos = excluded.centavos
      where public.decant_sizes.ml = excluded.ml;
      if not found then
        raise exception 'A replacement size requires its own ID.';
      end if;
    end loop;
  end loop;

  current_photos := private.catalog_photo_paths(listing_id);
  if exists (
    select 1 from unnest(current_photos) as path
    where split_part(path, '/', 1) <> listing_id or not exists (
      select 1 from storage.objects where bucket_id = 'coast-catalog-uploads' and name = path
    )
  ) then
    raise exception 'A listing photo is missing. Choose the photo again and retry.';
  end if;
  return array(select path from unnest(previous_photos) as path where not (path = any(current_photos)));
end;
$$;

commit;
