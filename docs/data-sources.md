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
| Custom SQLite database | custom/local food databases | local import only (not redistributable) | not bundled; import a local `.sqlite` |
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

## Custom SQLite database

- **Import**: requires Node ≥ 22.13 (`node:sqlite`, read-only). Run:
  `npm run import:sqlite -- ./imports/foods.sqlite`
  Optional flags:
  - `--prefix=<id>` — prefixes every `source_id` as `<prefix>:<_id>` so multiple SQLite files can coexist under `source = 'sqlite'` without colliding.
  - `--attribution="<label>"` — overrides the default attribution string (`Custom SQLite food database`).
- **Expected SQLite tables**:
  - `foods`: `_id` (integer primary key), `food_category` (`text`), `calories` (kcal), `protein` (g), `fats` (g), `carbs` (g), `fibre` (g). All nutrient values are interpreted **per 100 g** (`basis_unit = 'g'`). `NULL`, empty strings (`''`), and negative numbers are treated as unknown (omitted from `nutrients`, distinct from `0`). Category codes `I`, `PF`, `R`, and `RF` map to `Ingredient`, `Packaged Food`, `Recipe`, and `Restaurant Food`; any other non-empty string is kept as-is.
  - `foodnames_v2`: `_id`, `food_id` (foreign key to `foods._id`), `food_name`, `canonical_food_name`. Ordered by `_id ASC`: the first non-empty `food_name` becomes the primary `name` (rows with no name are skipped), and all other distinct `food_name` and `canonical_food_name` values are indexed as search synonyms.
  - `foodmeasuretoweightmaps`: `_id`, `food_id`, `measure_name`, `measure_weight` (grams), `measure_rank`. Ordered by `measure_rank ASC, _id ASC`:
    - Non-positive weights and generic units already handled natively (`g`, `gram`, `grams`, `mg`, `kg`, `oz`, `ounce`, `lb`, `ml`, `milliliter`, `millilitre`, etc.) are omitted from `servings`.
    - Remaining measures become `servings` in grams (rounded to 2 decimal places, deduplicated by `(label, quantity)`), with the highest-ranked measure set as `default_serving_id`.
    - `density` (g/ml) is derived from the first volume measure (`ml`, `fl oz`, `fl.oz`, `l`, or household `cup`, `tbsp`, `tablespoon`, `tsp`, `teaspoon`) when `measure_weight / volume_ml` falls within `(0.2, 2.5)`.
  - `food_db_version` *(optional)*: `current_version` is recorded on the import run and appended to `attribution` as `(v<version>)`.
- **Quality & licensing**: records with no nutrient values receive `no_nutrition_data`; inconsistent macro energy receives `energy_inconsistent`. Imported records use `license = 'custom-sql'` (`redistributable: false`) and upsert safely by `(source, source_id)`.

## NIH DSLD

- In the app: "Search the NIH label database" and import a label. From the command line:
  `npm run import:dsld -- --query="magnesium glycinate" --limit=25` or `--ids=…` or `--dir=./seed/dsld`.
- US Supplement Facts declare vitamins and minerals as the nutrient amount, so mineral/vitamin rows are stored
  as declared elemental amounts. Non-nutrient ingredients keep their amount but do not add to nutrient totals.

## Refreshing datasets

1. Download the new file into `./imports` (Compose mounts it read-only into the tools container).
2. Run the importer again. Records are updated in place by `(source, source_id)`; nothing is duplicated.
3. Check `import_runs` for counts and errors. Diary history is unaffected (snapshots).

## Commercial barcode APIs

`src/modules/sources/registry.ts` exposes `registerCommercialProvider(name, factory)`. Implement the
`FoodSourceAdapter` interface (`lookupBarcode`), set `persistable: false` unless your contract allows storing
and showing results to other users, register it and set `COMMERCIAL_BARCODE_PROVIDER=<name>`. Non-persistable
results are logged from a snapshot without entering the shared catalogue. No commercial adapter ships with
openNutrition.
