# Your recipes and foods from a file

Settings, Import from another app, "Your recipes and foods". Get the template there, fill it in with any
spreadsheet app, save it as CSV and choose it. You see a preview first, and one tap undoes the import.

## The file

One table with a header row. **Every row says "this much of this", and its numbers are for that amount.**

- A row with something in `recipe` is one ingredient of that recipe. Ten ingredients are ten rows.
- A row without `recipe` is a food of your own.
- A row with `recipe` but without `name` holds the totals of the whole recipe (optional). With an amount
  ("1", "portion") the totals are for that many portions.

| Column | What goes in |
|---|---|
| `recipe` | The recipe's name, the same on each of its rows. Empty for a food of your own |
| `portions` | How many portions the recipe makes, up to 100. Once is enough; without it, 1 |
| `cooked_weight_g` | What the finished dish weighs, if you know it. Once is enough |
| `name` | The ingredient or the food. The only column a food cannot do without, next to its calories |
| `brand` | Optional |
| `amount`, `unit` | `150` `g`, `2` `tbsp`, `3` `piece`. Units: g, kg, oz, lb, ml, cl, dl, l, cup, tbsp, tsp, fl oz; any other word is a count. A number of 20 or more needs a unit |
| `grams` | What that amount weighs: 3 pieces, `210`. For a food given per 100 g it is the weight of one portion |
| `energy_kcal` | Or `energy_kj`. Needed for a food of your own, optional for an ingredient |
| `protein_g`, `carbs_g`, `fat_g` | Optional, like `fibre_g`, `sugar_g`, `saturated_fat_g`, `salt_g` or `sodium_mg` |

Any other nutrient the app knows works under its name and unit (`iron_mg`, `vitamin_c_mg`). An empty cell
stays unknown, it is never read as zero.

- A header can say its unit: `salt_mg`, `Energy (kJ)`, `Vitamin D (IU)`. So can a cell: `800 kJ`, `1,45 kg`. Units
  that cannot be converted for certain, such as `%` or IU of other vitamins, are left out. Vitamins and minerals
  need their unit in the header.
- `Amount (g)` or `Gewicht (g)` give their unit to the whole column. `1 cup (240 ml)` and `2 slices (50 g)` work in a cell.
- An energy column without a unit is read as kJ when that is what the macros add up to, else as kcal. The preview
  says which.
- `Sale`, `sal` and `sel` are salt only with a unit, or next to other headers in that language.
- `Energy per 100 g (kcal)` or `kcal/100g` is read as per 100 g, whatever the row's amount is.
- The usual headers work in the app's languages too (`Kalorien`, `Eiweiss`, `glucides`, `grasas`, `蛋白质`).
- A cell has to hold one number. `3-4` or `5 or 6` is listed and not guessed at.
- Columns nothing is read from are named in the preview, and only the first 200 columns are looked at.
- A file with days and meals is a diary: name its day column `Date` and choose it at the top of the page.

```csv
recipe,portions,cooked_weight_g,name,amount,unit,grams,energy_kcal,protein_g,carbs_g,fat_g
Lentil stew,4,1450,Lentils,300,g,,,,,
Lentil stew,,,Carrots,3,piece,210,,,,
Lentil stew,,,,,,,1410,78,190,33.5
,,,Seed crackers,1,piece,12,58,2.1,3.4,3.9
,,,Canteen soup,1,portion,,180,7,22,6
```

Commas, semicolons or tabs between the columns, `1.5` or `1,5`, any order of columns. Capitals and spaces in
the headers do not matter. A number such as `1.125` is read the way the other numbers of the file are; if they do
not say, the reading a food can have wins (100 g cannot hold 112 g of protein).

## What happens to it

- An ingredient is looked up among the foods in the file, then your own foods, then the catalogue. Only the
  same name is taken without asking. Everything else is shown to you: take the closest match, pick another food,
  use the numbers from the file, or leave it out. If the file's numbers for it are far from the food's (dry rice
  and cooked rice), you are asked as well.
- Rows of one name whose numbers clearly disagree are treated as different ingredients. Small amounts in whole
  numbers (2 g, 6 kcal) are not held against each other.
- An amount the food does not understand ("1 can") is asked for, not guessed. `grams` in the file comes before what
  a spoon or a slice usually weighs.
- A recipe with open ingredients stays out until they are decided. If the file has its totals, it can come as
  one food per portion instead, marked as an estimate.
- A food with the same name as a recipe in the file is taken for that recipe and stays out, unless another
  recipe has it as an ingredient.
- Rows that cannot be read are listed with their row number and the reason.
- What is here already, by name, stays out: the same file twice brings nothing twice. Names are the same when only
  capitals and spaces differ. "Pâté" and "Pate" are two.
- Your foods are private. They show up in your search and never go into the shared catalogue.
- Undo takes the recipes and foods back out. What you changed since stays, and so does a food that one of your
  recipes uses, that is a favourite or that has a portion of your own. The diary keeps its numbers.

At most 200 ingredients per recipe, and per import 50,000 rows, 1000 recipes, 5000 foods and 500 different
ingredients that neither the file nor your own foods know.
