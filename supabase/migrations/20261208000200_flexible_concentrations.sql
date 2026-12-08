begin;

-- Labels such as Parfum, EDC and house-specific names must not need a schema change.
-- Existing EDT/EDP/Extrait records, IDs and stock remain unchanged.
alter table public.concentration_variants
  drop constraint concentration_variants_concentration_check;
alter table public.concentration_variants
  add constraint concentration_variants_concentration_check check (
    char_length(concentration) between 1 and 80
    and concentration = btrim(concentration)
    and concentration !~ '[[:cntrl:]]'
  );

-- Case-only duplicate labels would split stock for the same listing.
create unique index concentration_variants_concentration_label_key
  on public.concentration_variants (perfume_id, lower(concentration));

commit;
