# Data sources and licensing

Every catalogue record keeps: provider, provider record id, barcode and aliases, brand, name, category,
serving information, nutrients with units and per-nutrient quality flags, licence id, attribution text,
source URL, image URL and image licence, import time, import run, source update time, completeness and quality
flags (`no_nutrition_data`, `per_serving_only`, `energy_inconsistent`). Records are never merged because their
names look alike; duplicate candidates (same barcode across sources, or same normalised name + brand with
energy within 10 %) are listed for a moderator, who can link them (`duplicate_of`).

| Source | Use | Licence | In this repo |
| --- | --- | --- | --- |
| Open Food Facts | packaged foods, barcodes | data ODbL 1.0, images CC BY-SA 3.0 | test fixtures only |
| USDA FoodData Central | generic foods, detailed nutrients | public domain / CC0 | Foundation Foods 2026-04 (`seed/`) |
| Swiss Food Composition Database (FSVO) | Swiss generic foods | free use incl. commercial, with source acknowledgement | not bundled; import the workbook |
| Generic CSV food table | regional & custom food tables | depends on your CSV (`--license`, `--attribution`) | not bundled; import any `.csv` |
| NIH Dietary Supplement Label Database | supplement labels | US government work, public domain | 14 labels (`seed/dsld/`) |
| Community contributions | missing products | stored on your server | none |

## Open Food Facts

- **Live**: barcode lookups (after the local catalogue misses) and explicit "Search Open Food Facts".
  Requests send `OFF_USER_AGENT` (set a contact address), stay below 100 product reads and 10 searches per
  minute (enforced client side), time out after `OFF_TIMEOUT_MS`, and misses are cached for 10 minutes.
  Found products are stored in the catalogue with their attribution.
- **Bulk**: download `openfoodfacts-products.jsonl.gz` from https://world.openfoodfacts.org/data and filter:
  `npm run import:off -- ./imports/openfoodfacts-products.jsonl.gz --country=switzerland`.
- **Licence duties**: ODbL requires attribution (shown on every product) and that a *publicly distributed*
  derived database is shared under ODbL. Product photos are CC BY-SA and load from OFF's servers; the app shows
  the image licence next to the photo.
- Values per 100 g are used; liquids are detected from the package unit and stored per 100 ml. kcal derived
  from kJ and sodium derived from salt are flagged `derived`.

## USDA FoodData Central

- Bulk JSON downloads from https://fdc.nal.usda.gov/download-datasets (Foundation, SR Legacy, Survey/FNDDS,
  Branded). The importer streams the file, so the multi-GB Branded download works in constant memory:
  `npm run import:usda -- ./imports/FoodData_Central_sr_legacy_food_json_2018-04.json`.
- Optional live search with a free API key (`USDA_ENABLED=true`, `USDA_API_KEY`).
- Nutrient ids are mapped in `src/modules/sources/usda.ts`; energy prefers 1008, then the Atwater values.
  Densities come only from measured volume portions ("1 cup = 244 g").

## Swiss Food Composition Database

- Download `Schweizer_Nahrwertdatenbank.xlsx` from https://naehrwertdaten.ch/en/downloads/ and run
  `npm run import:swiss -- ./imports/Schweizer_Nahrwertdatenbank.xlsx`. Both sheets (generic foods and branded
  products) are imported. "k.A." stays unknown, "Sp." and "<x" become trace (0 with the `trace` flag), values
  marked "Schätzung" get the `estimated` flag, density is kept.
- Terms: free of charge, commercial use allowed, subject to acknowledgement of the source. The acknowledgement
  (including the database version) is stored on every record. The workbook itself is not redistributed here.

## Generic CSV food tables

- **Import**: `npm run import:csv -- ./imports/foods.csv --prefix=<id>`
  Always pass a distinct `--prefix=<id>` for each CSV table: unprefixed imports share one ID space under `source = 'csv'` and can overwrite rows across tables.
  Flags:
  - `--prefix=<id>` — prefixes every `source_id` as `<prefix>:<id>` so multiple CSV tables can coexist under `source = 'csv'` without colliding (cannot contain `:`).
  - `--attribution="<label>"` — attribution text stored on each record (and shown as the source label in lists, with any trailing version suffix such as `(v1.0)` stripped).
  - `--license="<spdx>"` — licence identifier stored on each record (defaults to `csv-import`).
  - `--language=<code>` — default ISO language code when no `language` column is present (defaults to `en`).
- **CSV format**: UTF-8 RFC 4180 CSV with a header row (case-insensitive; spaces and hyphens match underscores):
  - **Required**: `name` (or `food_name` / `description`). Rows with an empty name are skipped.
  - **Optional metadata**: `id` (or `source_id` / `food_id`) — tables intended for refresh or re-import must provide a stable, unique ID for every row; the 1-based row-index fallback is only for one-off imports that do not need stable IDs. Also supported: `brand`, `category`, `barcode` (or `gtin` / `upc` / `ean`), `synonyms` (`;` or `|` separated), `language`, `basis_unit` (`g` or `ml`, default `g`), `density` (g/ml within `(0.2, 2.5)`), `servings` (semicolon-separated `label=weight[g|ml]`, e.g. `1 cup=240g; 1 piece=50g`).
  - **Nutrients** (per `100 g`, or per `100 ml` when `basis_unit = ml`): values must already be in the canonical units defined by `src/lib/nutrients/registry.ts` (for example `kcal` for `energy` and `mg` for `sodium`), as the importer stores numbers without unit conversion. Supports any registry code (`energy`, `protein`, `carbohydrate`, `fat`, `fibre`, `sugars`, `saturated_fat`, `sodium`, `calcium`, `iron`, `vitamin_c`, etc.) plus common aliases (`calories`/`kcal` → `energy`, `carbs` → `carbohydrate`, `fats` → `fat`, `fiber` → `fibre`, `sugar` → `sugars`, `sat_fat` → `saturated_fat`). Empty cells stay unknown; `0` stays a measured zero.
- **Refreshing**: re-running the command upserts records in place by `(source, source_id)`.

## NIH DSLD

- In the app: "Search the NIH label database" and import a label. From the command line:
  `npm run import:dsld -- --query="magnesium glycinate" --limit=25` or `--ids=…` or `--dir=./seed/dsld`.
- US Supplement Facts declare vitamins and minerals as the nutrient amount, so mineral/vitamin rows are stored
  as declared elemental amounts. Non-nutrient ingredients keep their amount but do not add to nutrient totals.

## Refreshing datasets

1. Download the new file into `./imports` (Compose mounts it read-only into the tools container).
2. Run the importer again. Records are updated in place by `(source, source_id)`; nothing is duplicated.
3. Check `import_runs` for counts and errors. Diary history is unaffected (snapshots).
4. To remove an imported dataset by `--prefix`, run `npm run import:delete -- --source=csv --prefix=<id>` (`--dry-run` to preview). Selective deletion only removes records imported with that exact prefix (`:` is disallowed in `--prefix` so prefix `a` cannot match `a:b`). Passing `--all` instead of `--prefix` removes **all** datasets under that `source`.

## Commercial barcode APIs

`src/modules/sources/registry.ts` exposes `registerCommercialProvider(name, factory)`. Implement the
`FoodSourceAdapter` interface (`lookupBarcode`), set `persistable: false` unless your contract allows storing
and showing results to other users, register it and set `COMMERCIAL_BARCODE_PROVIDER=<name>`. Non-persistable
results are logged from a snapshot without entering the shared catalogue. No commercial adapter ships with
openNutrition.
