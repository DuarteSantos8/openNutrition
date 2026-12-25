// The food groups the Foods tab lists, in the order people look for them. Every catalogue has its own: the
// USDA about 25 in English, the Swiss database 90 in German ("Milch und Milchprodukte/Hartkäse"). Here each
// of them belongs to one group, so the list is the same short one whatever a server has imported.
// A group is called by its USDA name, and CAT_KEY has that name in every language.

const S_GRAIN = 'Getreideprodukte, Hülsenfrüchte und Kartoffeln'
const S_BREAD = 'Brote, Flocken und Frühstückscerealien'
const S_MEAT = 'Fleisch und Innereien'

/**
 * name; further USDA categories; how the Swiss ones start; and how the names of its everyday foods start
 * (as in search_text: lower case, no accents), which lead the list: apples before abiyuch, chicken before
 * goose. The patterns work in JavaScript and in Postgres, and those of two groups never overlap.
 */
const GROUPS: { name: string; also?: string[]; swiss?: string; everyday?: string }[] = [
  { name: 'Fruits and Fruit Juices', swiss: '^Früchte',
    everyday: 'apples?|bananas?|oranges?(?! peel)|strawberries|blueberries|raspberries|grapes|pears?|kiwifruit|kiwi|mangos?|pineapple|watermelon|peaches|avocados?|lemons?(?! peel)|apfel|banane|orange|erdbeere|heidelbeere|himbeere|traube|birne|ananas|wassermelone|pfirsich|avocado|zitrone' },
  { name: 'Vegetables and Vegetable Products', swiss: `^(Gemüse(?!/Kräuter)|${S_GRAIN}/Kartoffeln)`,
    everyday: 'carrots?|tomato(es)?|cucumber|broccoli|lettuce|spinach|onions?|peppers?, (sweet|bell)|potato(es)?(?! flour)|sweet potato(es)?|mushrooms?, white|zucchini|squash, summer, zucchini|cauliflower|karotte|tomate|gurke|kopfsalat|eisbergsalat|spinat|zwiebel|peperoni|kartoffel|champignon|zucchetti|blumenkohl' },
  { name: 'Baked Products', swiss: `^${S_BREAD}/(Brote|Knäckebrote)`,
    everyday: 'bread, (white|whole|wheat|rye|pita|french|multi)|rolls?|bagels?|croissants?|tortillas?|english muffins?|toast|brot|weissbrot|vollkornbrot|ruchbrot|halbweissbrot|zopf|knackebrot|gipfeli?|toastbrot' },
  { name: 'Breakfast Cereals', swiss: `^${S_BREAD}/(Müesli|Flocken)`,
    everyday: 'oats?|haferflocken|muesli[a-z]*|cereals, (oats|quaker, quick|corn flakes|muesli|granola)|cornflakes|granola|birchermuesli' },
  { name: 'Cereal Grains and Pasta', swiss: `^${S_GRAIN}/(?!Kartoffeln|Hülsenfrüchte)`,
    everyday: 'rice, (white|brown)|pasta|spaghetti|noodles|macaroni|couscous|quinoa|oats|bulgur|cornmeal|wheat flour|reis|teigwaren|spaghetti|griess|mais|weissmehl' },
  { name: 'Dairy and Egg Products', swiss: '^(Milch und Milchprodukte|Eier|Fette und Öle/Rahm)',
    everyday: 'milk, (whole|reduced|lowfat|nonfat)|eggs?, (whole|grade)|yogurt, (plain|greek)|cheese, (cheddar|mozzarella|feta|cottage|cream|swiss|gouda|parmesan)|butter|vollmilch|milch|magermilch|ei|huhnerei|joghurt, nature|quark|magerquark|emmentaler|gruyere|mozzarella|huttenkase|butter' },
  { name: 'Poultry Products', swiss: `^${S_MEAT}/Geflügel`,
    everyday: 'chicken, (breast|broilers? or fryers, (breast|thigh|drumstick))|chicken, ground|turkey, (breast|ground)|ground turkey|poulet|trute' },
  { name: 'Beef Products', swiss: `^${S_MEAT}/Rind`,
    everyday: 'beef, ground|beef, (loin|round|rib|tenderloin)|rind' },
  { name: 'Pork Products', swiss: `^${S_MEAT}/Schwein`,
    everyday: 'pork, (fresh, )?(loin|ground|tenderloin)|pork, cured, (bacon|ham)|bacon|schwein' },
  { name: 'Lamb, Veal, and Game Products', swiss: `^${S_MEAT}(?!/(Rind|Schwein|Geflügel))` },
  { name: 'Sausages and Luncheon Meats', swiss: '^Fleisch- und Wurstwaren',
    everyday: 'ham|salami|bologna|frankfurter|sausage|turkey breast|schinken|cervelat|wienerli|bratwurst|aufschnitt' },
  { name: 'Finfish and Shellfish Products', swiss: '^Fisch',
    everyday: 'fish, (salmon|tuna|cod|trout|tilapia)|crustaceans, shrimp|lachs|thunfisch|thon|forelle|kabeljau|dorsch|crevette' },
  { name: 'Legumes and Legume Products', swiss: `^(${S_GRAIN}/Hülsenfrüchte|Pflanzliche Proteinlieferanten(?!.*/Pflanzliche Getränke))`,
    everyday: 'lentils|chickpeas|beans, (black|kidney|white|baked)|hummus|tofu|peanut butter|peanuts|soymilk|linsen|kichererbsen|bohnen|kidneybohnen|tofu' },
  { name: 'Nut and Seed Products', swiss: '^Nüsse',
    everyday: 'nuts, (almonds|walnuts|cashew|hazelnuts|pistachio)|seeds, (chia|flaxseed|sunflower|pumpkin|sesame)|mandel|baumnuss|haselnuss|cashew[a-z]*|pistazie|leinsamen|sonnenblumenkerne?|kurbiskerne?|chia' },
  { name: 'Meals, Entrees, and Side Dishes', swiss: '^Gerichte/(?!Eintöpfe|Fast Food)',
    everyday: 'lasagna|pizza|spaghetti|macaroni|rosti|lasagne|risotto|ravioli|fondue|raclette|sandwich|birchermuesli|omelette' },
  { name: 'Restaurant Foods', also: ['Fast Foods'], swiss: '^Gerichte/Fast Food',
    everyday: 'pizza|fast foods?, (hamburger|cheeseburger|pizza|potato|chicken|taco|burrito)|hamburger|cheeseburger|kebab|doner|pommes' },
  { name: 'Soups, Sauces, and Gravies', swiss: '^(Gerichte/Eintöpfe|Verschiedenes/Saucen|Fette und Öle/Salatsaucen)',
    everyday: 'soup, (tomato|chicken noodle|vegetable|minestrone)|sauce, (pasta|salsa|tomato|soy|barbecue)|bouillon|ketchup|tomatensauce|salatsauce|gemusesuppe|minestrone|senf' },
  { name: 'Snacks', swiss: '^Salzige Snacks',
    everyday: 'popcorn|snacks, (popcorn|potato chips|pretzels|rice cakes|granola bars|tortilla chips)|pretzels|chips|salzstangen|nusse|erdnuss' },
  { name: 'Sweets', swiss: '^Süssigkeiten',
    everyday: 'chocolate|candies, (milk|dark)|ice creams?|honey|jams?|sugars?, (white|granulated|brown)|syrups?, maple|schokolade|milchschokolade|honig|konfiture|zucker|ahornsirup|glace' },
  { name: 'Beverages', swiss: '^(Alkoholfreie Getränke|Alkoholhaltige Getränke|Pflanzliche Proteinlieferanten.*/Pflanzliche Getränke)',
    everyday: 'water|beverages, (water, tap|coffee, brewed|tea, (black|green), brewed|carbonated|orange juice)|coffee|tea|cola|orange juice|kaffee|tee|cappuccino|trinkwasser|orangensaft|apfelsaft|colagetrank|hafergetrank|sojagetrank' },
  { name: 'Fats and Oils', swiss: '^Fette und Öle(?!/(Rahm|Salatsaucen))',
    everyday: 'oil, (olive|canola|sunflower|coconut)|olive oil|butter|margarine|mayonnaise|salad dressing|olivenol|rapsol|sonnenblumenol|margarine|mayonnaise|butter' },
  { name: 'Spices and Herbs', swiss: '^(Verschiedenes/Salz|Gemüse/Kräuter)',
    everyday: 'salt|spices, (pepper|cinnamon|basil|oregano|paprika|curry)|basil|parsley|mustard|vinegar|salz|pfeffer|zimt|basilikum|petersilie|schnittlauch|curry' },
  { name: 'Baby Foods' },
  { name: 'American Indian/Alaska Native Foods' },
]

const COMPILED = GROUPS.map((g) => ({ names: [g.name, ...(g.also ?? [])], swiss: g.swiss ? new RegExp(g.swiss) : null }))

/** The group a catalogue's own category belongs to, or null: a product's category from Open Food Facts is far too narrow for a list. */
export function groupOf(category: string): string | null {
  const g = COMPILED.find((x) => x.names.includes(category) || x.swiss?.test(category))
  return g ? g.names[0] : null
}

/** What a group is made of, for the database. */
export function groupParts(name: string): { names: string[]; swiss: string | null; everyday: string | null } | null {
  const g = GROUPS.find((x) => x.name === name)
  return g ? { names: [g.name, ...(g.also ?? [])], swiss: g.swiss ?? null, everyday: g.everyday ? `^(${g.everyday})\\M` : null } : null
}

export const GROUP_ORDER = GROUPS.map((g) => g.name)
