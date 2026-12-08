# 10ML catalog enrichment

The admin listing editor can search the [10ML Fragrance Index](https://10ml.com/perfume-api), preview an exact record, and apply selected fields to an unsaved listing. No 10ML account, API key, or paid subscription is required. Photos, prices, sizes, inventory, and publication remain managed in the existing editor.

## Deploy

Run these commands from the repository root against the intended linked Supabase project. Review the dry run before applying the migration:

```powershell
npx.cmd supabase db push --dry-run --remote
npx.cmd supabase db push --remote
npx.cmd supabase functions deploy fragrance-lookup --use-api --remote
npm.cmd run build
```

Supabase CLI v3 defaults database commands to the local stack at `127.0.0.1:54322`. The `--remote` flag selects the linked hosted project, and `--use-api` bundles the function server-side, so Docker is not needed for these hosted deployment commands. Check that the printed target is the intended project before proceeding. The dry run changes nothing. The actual database push and function deployment ask for confirmation when run in an interactive terminal.

Publish `dist/` using the project's existing Cloudflare deployment process. Apply the database migration before publishing the new frontend, since expanded profiles and import history need the new schema. The function's `verify_jwt = false` setting is intentional: the handler validates the bearer token with Supabase Auth and checks staff membership itself, including projects with newer signing keys.

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to hosted Edge Functions. Never add a service role key to Vite environment variables. The browser continues using the existing `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.

## Use

1. Open **Add a perfume** or edit a listing. Search by perfume and brand, or use **Use listing name**.
2. Select a search result. Search requests detailed records, so the preview uses the exact result you clicked without a second request. This preserves its concentration even if 10ML's separate detail endpoint resolves the same ID to a different variant.
3. Choose the matching concentration. Description and note imports require an existing EDT, EDP, or Extrait variant of the same concentration. Add it in the editor if needed. Parfum and Elixir are not automatically classified as Extrait.
4. Review the comparison table. Empty fields and untouched profile/gender defaults on new listings are selected automatically. Existing values require explicit selection. Missing provider fields never erase existing content.
5. Apply selected fields, edit as needed, then save. Descriptions and notes go into concentration-specific overrides. Unselected note groups retain their effective values, including shared-note fallbacks.

Imported listings keep their source ID, URL, import time, concentration, and changed fields. Manual corrections are saved normally; another lookup is a new preview and does not automatically refresh or overwrite them. Source credit appears on imported product cards and product pages, plus the storefront footer and the admin editor. [10ML's terms](https://mcp.10ml.com/terms) permit commercial use and caching with visible linked credit.

Profiles now include Fresh, Citrus, Floral, Woody, Amber, Gourmand, Fruity, Aquatic, Green, Aromatic, Spicy, Leather, Chypre, Fougère, Musky, and Powdery. Known family heads map to these categories; unfamiliar families require a manual choice.

## Backend behavior

- Staff membership is checked before cache access or upstream requests.
- An atomic database counter permits 30 lookups per staff account per minute.
- Search and detail results share a private five-minute database cache. Expired entries are removed during cache writes. Cache errors fall back to a direct lookup.
- Upstream requests have a 12-second timeout. Recoverable errors leave the editor usable for manual entry.
- Responses are validated and normalized before caching. API calls use a fixed 10ML host; request input cannot supply a different destination.
- Import metadata is stored atomically by the existing listing-save RPC and returned by both catalog and cart reads. Listing revisions still prevent stale saves. Stock stays excluded from public catalog data.

## Verify

```powershell
npm.cmd test
npm.cmd run build
deno check supabase/functions/fragrance-lookup/index.ts
```

The Node tests require Node 22.18 or later for native TypeScript loading. They cover field preservation, concentration matching, response validation, authentication failures, quotas, cache behavior, malformed input, and provider errors.

Before production use, smoke-test a staff lookup, apply only selected fields, save/reopen the listing, and confirm the source credit on its public page. Also check that an anonymous request to the Edge Function receives HTTP 401. Existing manual listing edits should continue working if 10ML is offline.
