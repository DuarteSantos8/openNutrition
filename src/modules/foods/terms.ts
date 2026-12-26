import { ZH_HANT } from './terms-zh'

// German food words -> the English words USDA and most Open Food Facts records use. The
// catalogue is largely English; with this a German search ("Haferflocken", "Hähnchenbrust",
// "Vollmilch") still finds "Oats", "Chicken breast", "Milk, whole". Keys are search keys
// (lowercase, accents removed: "käse" -> "kase"); "ae/oe/ue" spellings are looked up too.
const DE: Record<string, string[]> = {
  // front parts and whole words of German compounds, see compound()
  weissbrot: ['bread white'], kalbsschnitzel: ['veal cutlet'], ziegen: ['goat'], roggen: ['rye'], vanille: ['vanilla'], schokoladen: ['chocolate'], schokoglace: ['ice cream chocolate'], gurken: ['cucumber'], zitronen: ['lemon'], kasekuchen: ['cheesecake'], apfelkuchen: ['pie apple'], apfelwahe: ['pie apple'], reiswaffel: ['rice cake'], reiswaffeln: ['rice cake'], laugenbrezel: ['pretzel soft'], bratkartoffeln: ['potato home fries'], rindshackfleisch: ['beef ground raw'], rinderhackfleisch: ['beef ground raw'], huhner: ['chicken'], truten: ['turkey'], puten: ['turkey'], rinds: ['beef'], schweins: ['pork'], kalbs: ['veal'], nudel: ['pasta'], gersten: ['barley'], mineralwasser: ['water carbonated', 'water bottled'], sprudel: ['water carbonated'], wienerli: ['frankfurter meat'], wurstchen: ['frankfurter meat'], spatzle: ['noodles egg enriched cooked'], spatzli: ['noodles egg enriched cooked'], schnitzel: ['chicken fillet breaded', 'veal cutlet'], toastbrot: ['bread white', 'toast'], hackballchen: ['meatballs'], frikadelle: ['meatballs'], fleischballchen: ['meatballs'], vollmilchpulver: ['milk dry whole'], magermilchpulver: ['milk dry nonfat'], tomatensauce: ['tomato sauce for use'], tomatensosse: ['tomato sauce for use'], salatsauce: ['salad dressing italian commercial regular'], salatsosse: ['salad dressing italian commercial regular'], rohmilch: ['milk whole'], apfelsauce: ['applesauce'], nussbutter: ['cashew butter', 'almond butter'], eiweissbrot: ['bread high protein'], bananenbrot: ['bread banana'], nussbrot: ['bread nut'], pilz: ['mushroom'], enten: ['duck'], fleischkase: ['bologna'],
  brezel: ['pretzel soft'], brezeln: ['pretzel soft'],
  // the records know these shapes only as pasta
  spaghettini: ['pasta'], penne: ['pasta'], linguine: ['pasta'], fusilli: ['pasta'], farfalle: ['pasta'], rigatoni: ['pasta'], tagliatelle: ['pasta'], fettuccine: ['pasta'], pappardelle: ['pasta'], bucatini: ['pasta'], cavatappi: ['pasta'], makkaroni: ['pasta'], maccheroni: ['pasta'], macaroni: ['pasta'], hornli: ['pasta'], tortiglioni: ['pasta'], conchiglie: ['pasta'], orecchiette: ['pasta'], espaguetis: ['pasta'], espagueti: ['pasta'], espaguete: ['pasta'], esparguete: ['pasta'], spaguetti: ['pasta'], spaghettis: ['pasta'], tallarines: ['pasta'], macarrones: ['pasta'], coquillettes: ['pasta'],
  vollkornnudeln: ['pasta whole grain'], vollkornpasta: ['pasta whole grain'], vollkornteigwaren: ['pasta whole grain'], vollkornspaghetti: ['pasta whole grain'],
  // dishes and snacks of every day
  karpfen: ['fish carp'], emmental: ['swiss cheese'], emmenthal: ['swiss cheese'], speckwurfel: ['bacon'], schmelzkase: ['cheese processed'], muesliriegel: ['cereal or granola bar nfs'], musliriegel: ['cereal or granola bar nfs'], berliner: ['doughnut jelly'], krapfen: ['doughnut jelly'],
  gulasch: ['stew beef'], linseneintopf: ['soup lentil'], erbseneintopf: ['soup pea'], hackbraten: ['meat loaf made with beef', 'meat loaf'], fischstabchen: ['fish sticks'], milchreis: ['pudding rice'], griessbrei: ['cream of wheat'], knodel: ['dumpling'], semmelknodel: ['dumpling'], kartoffelknodel: ['dumpling potato', 'dumpling'], salzstangen: ['pretzels hard'],
  studentenfutter: ['trail mix'], birchermusli: ['muesli', 'granola'], doner: ['gyro sandwich'], currywurst: ['bratwurst'], burli: ['roll'], hefezopf: ['bread egg'],
  // grains, bread, pasta
  haferflocken: ['oats'], hafer: ['oats'], musli: ['muesli', 'granola'], granola: ['granola'], haferbrei: ['oatmeal'], cornflakes: ['corn flakes'],
  brot: ['bread'], vollkornbrot: ['bread whole wheat'], toast: ['bread white', 'toast'], brotchen: ['roll'], semmel: ['roll'], weggli: ['roll'], gipfeli: ['croissant'], gipfel: ['croissant'],
  zopf: ['bread egg', 'challah'], knackebrot: ['crispbread'], reis: ['rice'], basmati: ['rice basmati'], vollkornreis: ['rice brown'], naturreis: ['rice brown'],
  nudeln: ['pasta', 'noodles'], teigwaren: ['pasta'], spaghetti: ['pasta'], mehl: ['flour wheat all purpose', 'flour'], vollkornmehl: ['flour whole wheat'], couscous: ['couscous'], quinoa: ['quinoa'],
  hirse: ['millet'], gerste: ['barley'], mais: ['corn'], polenta: ['cornmeal', 'polenta'], kartoffel: ['potato'], kartoffeln: ['potatoes'], susskartoffel: ['sweet potato'],
  pommes: ['french fries'], rosti: ['hash brown', 'potato'], gnocchi: ['gnocchi'], pizza: ['pizza'], lasagne: ['lasagna'], burger: ['hamburger', 'burger'],
  // meat, fish, eggs
  hahnchen: ['chicken'], hahnchenbrust: ['chicken breast'], huhn: ['chicken'], poulet: ['chicken'], pouletbrust: ['chicken breast'], truthahn: ['turkey'], pute: ['turkey'], putenbrust: ['turkey breast'],
  rind: ['beef'], rindfleisch: ['beef'], hackfleisch: ['beef ground', 'ground'], gehacktes: ['ground beef'], steak: ['steak'], schwein: ['pork'], schweinefleisch: ['pork'], speck: ['bacon'],
  schinken: ['ham'], salami: ['salami'], wurst: ['sausage'], bratwurst: ['bratwurst', 'sausage'], cervelat: ['sausage'], lamm: ['lamb'], kalb: ['veal'], kalbfleisch: ['veal'],
  fisch: ['fish'], lachs: ['salmon'], thunfisch: ['tuna'], forelle: ['trout'], kabeljau: ['cod'], dorsch: ['cod'], hering: ['herring'], sardinen: ['sardines'], garnelen: ['shrimp'], crevetten: ['shrimp'],
  ei: ['egg'], eier: ['egg'], eiweiss: ['egg white'], eigelb: ['egg yolk'], tofu: ['tofu'], tempeh: ['tempeh'],
  // dairy
  milch: ['milk'], vollmilch: ['milk whole'], magermilch: ['milk fat free skim', 'milk nonfat'], joghurt: ['yogurt'], jogurt: ['yogurt'], griechischer: ['greek'], quark: ['quark', 'cottage cheese'],
  kase: ['cheese nfs', 'cheese'], hartkase: ['cheese hard'], frischkase: ['cream cheese'], huttenkase: ['cottage cheese'], mozzarella: ['cheese mozzarella'], parmesan: ['parmesan'], emmentaler: ['swiss cheese'], gruyere: ['gruyere'],
  butter: ['butter'], sahne: ['cream'], rahm: ['cream'], schlagrahm: ['cream whipping'], saurer: ['sour'], kefir: ['kefir'], molke: ['whey'], milchpulver: ['milk dry whole'],
  // vegetables
  gemuse: ['vegetables'], salat: ['lettuce', 'salad'], kopfsalat: ['lettuce'], tomate: ['tomato'], tomaten: ['tomatoes'], gurke: ['cucumber'], karotte: ['carrot'], karotten: ['carrots'], rubli: ['carrot'], mohre: ['carrot'],
  zwiebel: ['onion'], zwiebeln: ['onions'], knoblauch: ['garlic'], paprika: ['pepper sweet', 'peppers'], peperoni: ['peppers sweet', 'pepper'], brokkoli: ['broccoli'], broccoli: ['broccoli'], blumenkohl: ['cauliflower'],
  spinat: ['spinach'], zucchini: ['zucchini'], aubergine: ['eggplant'], pilze: ['mushrooms'], champignons: ['mushrooms'], erbsen: ['peas'], bohnen: ['beans'], grune: ['green'], linsen: ['lentils'],
  kichererbsen: ['chickpeas'], kidneybohnen: ['kidney beans'], kohl: ['cabbage'], rotkohl: ['cabbage red'], rosenkohl: ['brussels sprouts'], lauch: ['leeks'], sellerie: ['celery'], kurbis: ['pumpkin', 'squash'],
  rande: ['beets'], randen: ['beets'], rote: ['red'], avocado: ['avocado'], oliven: ['olives'], spargel: ['asparagus'], fenchel: ['fennel'], radieschen: ['radishes'], ruebli: ['carrot'], mais_: ['corn'],
  // fruit
  obst: ['fruit'], frucht: ['fruit'], apfel: ['apple'], apfel_: ['apples'], banane: ['banana'], bananen: ['bananas'], birne: ['pear'], orange: ['orange'], mandarine: ['tangerine', 'mandarin'],
  zitrone: ['lemon'], limette: ['lime'], erdbeeren: ['strawberries'], erdbeere: ['strawberries'], himbeeren: ['raspberries'], heidelbeeren: ['blueberries'], blaubeeren: ['blueberries'], brombeeren: ['blackberries'],
  kirschen: ['cherries'], trauben: ['grapes'], weintrauben: ['grapes'], pfirsich: ['peach'], aprikose: ['apricot'], aprikosen: ['apricots'], pflaume: ['plum'], zwetschge: ['plum'], ananas: ['pineapple'],
  mango: ['mango'], kiwi: ['kiwifruit', 'kiwi'], melone: ['melon'], wassermelone: ['watermelon'], datteln: ['dates'], feigen: ['figs'], rosinen: ['raisins'], granatapfel: ['pomegranate'],
  // nuts, seeds, oils
  nusse: ['nuts'], mandeln: ['almonds'], baumnusse: ['walnuts'], walnusse: ['walnuts'], haselnusse: ['hazelnuts'], cashew: ['cashew'], erdnusse: ['peanuts'], erdnussbutter: ['peanut butter'],
  pistazien: ['pistachio'], sonnenblumenkerne: ['sunflower seeds'], kurbiskerne: ['pumpkin seeds'], leinsamen: ['seeds flaxseed', 'flaxseed'], chiasamen: ['chia seeds'], sesam: ['seeds sesame', 'sesame seeds'],
  ol: ['oil'], olivenol: ['olive oil'], rapsol: ['oil canola', 'oil rapeseed'], kokosol: ['oil coconut'], margarine: ['margarine'], mayonnaise: ['mayonnaise'],
  // sweets, spreads, drinks
  zucker: ['sugar'], honig: ['honey'], konfiture: ['jam'], marmelade: ['jam', 'marmalade'], schokolade: ['chocolate'], kakao: ['cocoa'], nutella: ['hazelnut spread'], glace: ['ice cream'], eis: ['ice cream'],
  kuchen: ['cake'], keks: ['cookie'], kekse: ['cookies'], guetzli: ['cookies'], chips: ['potato chips'], popcorn: ['popcorn'], gummibarchen: ['gummy'],
  wasser: ['water'], kaffee: ['coffee'], tee: ['tea'], saft: ['juice'], orangensaft: ['orange juice'], apfelsaft: ['apple juice'], bier: ['beer'], wein: ['wine'], rotwein: ['wine red'], weisswein: ['wine white'],
  limonade: ['soft drink', 'lemonade'], cola: ['soft drink cola', 'carbonated cola'], sojamilch: ['soymilk'], hafermilch: ['oat milk', 'oat beverage'], mandelmilch: ['almond milk', 'almond beverage'],
  // preparation words
  gekocht: ['cooked', 'boiled'], roh: ['raw', 'dry'], gebraten: ['fried', 'roasted'], gegrillt: ['grilled'], gebacken: ['baked'], gedampft: ['steamed'], frisch: ['fresh', 'raw'], getrocknet: ['dried'],
  vollkorn: ['whole wheat', 'whole grain'], mager: ['lean', 'low fat'], fettarm: ['low fat', 'reduced fat'], light: ['light', 'reduced'], ungesusst: ['unsweetened'], gesalzen: ['salted'], gerostet: ['roasted'],
  krautsalat: ['coleslaw', 'cabbage'], spiegelei: ['egg fried'], ruhrei: ['egg scrambled'], huhnchen: ['chicken'], hendl: ['chicken'], ente: ['duck'], gans: ['goose'], hirsch: ['deer'], reh: ['deer'], kaninchen: ['rabbit'], leber: ['liver'], schwertfisch: ['swordfish'], zander: ['pike'], tintenfisch: ['squid'], muscheln: ['mussel', 'clam'],
  zartbitterschokolade: ['chocolate dark'], milchschokolade: ['candies milk chocolate', 'milk chocolate candy'], schokoladenmilch: ['chocolate milk'], schwarztee: ['tea black'], gruntee: ['tea green'], krautertee: ['tea herbal'], eistee: ['tea iced'], sirup: ['syrup'], ahornsirup: ['syrups maple'], magerquark: ['quark', 'cottage cheese low fat'], nusslisalat: ['cornsalad'], feldsalat: ['cornsalad'], kartoffelstock: ['potatoes mashed'], kartoffelpuree: ['potatoes mashed'], kartoffelbrei: ['potatoes mashed'], apfelmus: ['applesauce'], halbrahm: ['cream light'], vollrahm: ['cream heavy'], sauerrahm: ['cream sour'], stangensellerie: ['celery'], essiggurken: ['pickles'], essiggurke: ['pickles'], gewurzgurken: ['pickles'], cornichon: ['pickles'], salzkartoffeln: ['potato boiled'], pellkartoffeln: ['potato boiled'], skyr: ['skyr', 'yogurt'], topfen: ['quark'], paradeiser: ['tomato'], erdapfel: ['potato'], pfannkuchen: ['pancakes'], waffel: ['waffle'], waffeln: ['waffles'], suppe: ['soup'], ingwer: ['ginger'], petersilie: ['parsley'], mangold: ['chard'], rucola: ['arugula'], edamame: ['edamame'], wirsing: ['cabbage savoy'], kohlrabi: ['kohlrabi'],
}

// French, Italian, Spanish and Portuguese food words -> English, for the same reason. Keys are
// search keys too (accents removed: "pâtes" -> "pates", "maçã" -> "maca").
const ROMANCE: Record<string, string[]> = {
  // dishes of every day
  vin_rouge: ['wine red'], vino_rosso: ['wine red'], vino_tinto: ['wine red'], vinho_tinto: ['wine red'], vin_blanc: ['wine white'], vino_bianco: ['wine white'], vino_blanco: ['wine white'], vinho_branco: ['wine white'], vin_rose: ['wine rose'], vino_rosato: ['wine rose'], vino_rosado: ['wine rose'], vinho_rose: ['wine rose'], rosewein: ['wine rose'],
  cola_zero: ['soft drink cola diet'], cola_light: ['soft drink cola diet'], coca_zero: ['soft drink cola diet'], coca_light: ['soft drink cola diet'], coca_cola_zero: ['soft drink cola diet'], coca_cola_light: ['soft drink cola diet'], coke_zero: ['soft drink cola diet'], diet_coke: ['soft drink cola diet'], cola_zero_zucker: ['soft drink cola diet'],
  gateau_au_chocolat: ['cake chocolate'], fromage_rape: ['cheese nfs'], tarte: ['pie nfs'], tarte_aux_pommes: ['pie apple'], crostata: ['pie nfs'], lardons: ['bacon'],
  pizza_margherita: ['pizza cheese'], pelati: ['tomatoes canned'], pomodori_pelati: ['tomatoes canned'], bocadillo_de_jamon: ['ham sandwich'], pao_frances: ['roll french'], pizza_salami: ['pizza with pepperoni'], pizza_al_salame: ['pizza with pepperoni'],
  spaghetti_bolognese: ['spaghetti with meat sauce'], spaghetti_alla_bolognese: ['spaghetti with meat sauce'], spaghettis_bolognaise: ['spaghetti with meat sauce'], spaghetti_bolognaise: ['spaghetti with meat sauce'], espaguetis_a_la_bolonesa: ['spaghetti with meat sauce'],
  confiture_de_fraises: ['jam'], confiture_de_framboises: ['jam'], pain_au_chocolat: ['croissant chocolate'], gratin_dauphinois: ['potato scalloped'], riz_au_lait: ['pudding rice'], steak_hache: ['ground beef', 'beef ground'], saucisson: ['salami'],
  uovo_sodo: ['egg whole cooked hard boiled'], uova_sode: ['egg whole cooked hard boiled'], pollo_arrosto: ['chicken rotisserie'], fette_biscottate: ['zwieback toast', 'crackers rusk toast'], caffellatte: ['coffee latte'], insalata_mista: ['mixed salad greens'],
  tortilla_de_patatas: ['egg omelet potatoes'], tortilla_de_patata: ['egg omelet potatoes'], tortilla_espanola: ['egg omelet potatoes'], merluza: ['whiting'], arroz_con_leche: ['pudding rice'],
  ovo_mexido: ['egg scrambled'], torrada: ['bread toasted'], torradas: ['bread toasted'], geleia: ['jam'], salada_mista: ['mixed salad greens'], arroz_doce: ['pudding rice'],
  // drinks and dishes whose own word finds something else
  ei_gekocht: ['egg whole cooked hard boiled'], eier_gekocht: ['egg whole cooked hard boiled'], oeuf_dur: ['egg whole cooked hard boiled'], oeufs_durs: ['egg whole cooked hard boiled'], huevo_duro: ['egg whole cooked hard boiled'], huevos_duros: ['egg whole cooked hard boiled'], ovo_cozido: ['egg whole cooked hard boiled'], ovos_cozidos: ['egg whole cooked hard boiled'],
  gehacktes_rindfleisch: ['beef ground raw'], gekochtes_ei: ['egg whole cooked hard boiled'], gekochte_eier: ['egg whole cooked hard boiled'], hartgekochtes_ei: ['egg whole cooked hard boiled'], polpette: ['meatballs'], albondigas: ['meatballs'], almondegas: ['meatballs'], bistecca: ['beef steak', 'steak'], bife: ['beef steak', 'steak'], bistec: ['beef steak', 'steak'], acqua_minerale: ['water carbonated plain'], acqua_frizzante: ['water carbonated plain'], eau_gazeuse: ['water carbonated plain'], eau_petillante: ['water carbonated plain'], agua_con_gas: ['water carbonated plain'], agua_com_gas: ['water carbonated plain'], agua_mineral: ['water bottled plain'], eau_minerale: ['water bottled plain'],
  // what a recipe asks for besides the food itself
  lait_en_poudre: ['milk dry whole'], latte_in_polvere: ['milk dry whole'], leche_en_polvo: ['milk dry whole'], leite_em_po: ['milk dry whole'],
  sauce_tomate: ['tomato sauce for use'], salsa_di_pomodoro: ['tomato sauce for use'], sugo_di_pomodoro: ['tomato sauce for use'], salsa_de_tomate: ['tomato sauce for use'], molho_de_tomate: ['tomato sauce for use'],
  vinaigrette: ['salad dressing italian commercial regular'], vinagreta: ['salad dressing italian commercial regular'], vinagrete: ['salad dressing italian commercial regular'], sauce_salade: ['salad dressing italian commercial regular'],
  ranch: ['ranch dressing'],
  caesar: ['caesar dressing'],
  safflower: ['safflower oil'],
  heisse_schokolade: ['hot chocolate'], heise_schokolade: ['hot chocolate'], chocolat_chaud: ['hot chocolate'], cioccolata_calda: ['hot chocolate'], chocolate_caliente: ['hot chocolate'], chocolate_quente: ['hot chocolate'],
  farinha_de_trigo: ['flour wheat all purpose'], harina_de_trigo: ['flour wheat all purpose'], farine_de_ble: ['flour wheat all purpose'], farina_di_grano_tenero: ['flour wheat all purpose'], farina_di_frumento: ['flour wheat all purpose'],
  sonnenblumenol: ['oil sunflower'], huile_de_tournesol: ['oil sunflower'], olio_di_girasole: ['oil sunflower'], aceite_de_girasol: ['oil sunflower'], oleo_de_girassol: ['oil sunflower'], reibkase: ['cheese shredded'], weissmehl: ['flour wheat all purpose'], weizenmehl: ['flour wheat all purpose'], ruchmehl: ['flour wheat all purpose'], halbweissmehl: ['flour wheat all purpose'],
  huile_d_olive: ['olive oil'], huile_olive: ['olive oil'], olio_d_oliva: ['olive oil'], olio_di_oliva: ['olive oil'], olio_extravergine_d_oliva: ['olive oil'], aceite_de_oliva: ['olive oil'], aceite_oliva: ['olive oil'], azeite_de_oliva: ['olive oil'],
  gemusebouillon: ['soup vegetable broth ready'], gemusebruhe: ['soup vegetable broth ready'], bouillon_de_legumes: ['soup vegetable broth ready'], brodo_vegetale: ['soup vegetable broth ready'], caldo_de_verduras: ['soup vegetable broth ready'], caldo_de_legumes: ['soup vegetable broth ready'],
  huhnerbouillon: ['soup chicken broth ready'], huhnerbruhe: ['soup chicken broth ready'], bouillon_de_poule: ['soup chicken broth ready'], bouillon_de_volaille: ['soup chicken broth ready'], brodo_di_pollo: ['soup chicken broth ready'], caldo_de_pollo: ['soup chicken broth ready'], caldo_de_galinha: ['soup chicken broth ready'],
  rindsbouillon: ['soup beef broth ready'], rinderbruhe: ['soup beef broth ready'], fleischbruhe: ['soup beef broth ready'], bouillon_de_boeuf: ['soup beef broth ready'], brodo_di_carne: ['soup beef broth ready'], caldo_de_carne: ['soup beef broth ready'],
  zitronensaft: ['lemon juice raw'],
  limettensaft: ['lime juice raw'], jus_de_citron_vert: ['lime juice raw'], succo_di_lime: ['lime juice raw'], zumo_de_lima: ['lime juice raw'], suco_de_lima: ['lime juice raw'],
  knoblauchzehe: ['garlic raw'], knoblauchzehen: ['garlic raw'],
  pouletbrustchen: ['chicken breast raw'], hahnchenbrustfilet: ['chicken breast raw'], hahnchenbrustfilets: ['chicken breast raw'],
  rote_peperoni: ['peppers sweet red raw'], rote_paprika: ['peppers sweet red raw'], poivron_rouge: ['peppers sweet red raw'], peperone_rosso: ['peppers sweet red raw'], peperoni_rossi: ['peppers sweet red raw'], pimiento_rojo: ['peppers sweet red raw'], pimentao_vermelho: ['peppers sweet red raw'],
  lauchzwiebel: ['onions spring'], lauchzwiebeln: ['onions spring'], fruhlingszwiebel: ['onions spring'], fruhlingszwiebeln: ['onions spring'], oignon_nouveau: ['onions spring'], cipollotto: ['onions spring'], cipollotti: ['onions spring'], cebolleta: ['onions spring'], cebolletas: ['onions spring'],
  schalotte: ['shallots'], schalotten: ['shallots'], echalote: ['shallots'], echalotes: ['shallots'], scalogno: ['shallots'], scalogni: ['shallots'], chalota: ['shallots'], chalotas: ['shallots'], chalote: ['shallots'], chalotes: ['shallots'],
  thon_en_boite: ['tuna canned water'], tonno_in_scatola: ['tuna canned water'], atun_en_lata: ['tuna canned water'], lata_de_atun: ['tuna canned water'], atum_em_lata: ['tuna canned water'],
  hackfleisch_gemischt: ['beef ground raw'], gemischtes_hackfleisch: ['beef ground raw'],
  backpulver: ['leavening baking powder double'], levure_chimique: ['leavening baking powder double'], poudre_a_lever: ['leavening baking powder double'], lievito_per_dolci: ['leavening baking powder double'], lievito_in_polvere: ['leavening baking powder double'], levadura_quimica: ['leavening baking powder double'], levadura_en_polvo: ['leavening baking powder double'], polvo_de_hornear: ['leavening baking powder double'], polvo_para_hornear: ['leavening baking powder double'], fermento_em_po: ['leavening baking powder double'], fermento_quimico: ['leavening baking powder double'],
  hefe: ['leavening yeast baker'], frischhefe: ['leavening yeast baker'], trockenhefe: ['leavening yeast baker'], levure: ['leavening yeast baker'], levure_de_boulanger: ['leavening yeast baker'], levure_boulangere: ['leavening yeast baker'], lievito: ['leavening yeast baker'], lievito_di_birra: ['leavening yeast baker'], levadura: ['leavening yeast baker'], levadura_fresca: ['leavening yeast baker'], levadura_seca: ['leavening yeast baker'], fermento_biologico: ['leavening yeast baker'], fermento_de_padeiro: ['leavening yeast baker'],
  natron: ['leavening baking soda'], backnatron: ['leavening baking soda'], bicarbonate: ['leavening baking soda'], bicarbonate_de_soude: ['leavening baking soda'], bicarbonato: ['leavening baking soda'], bicarbonato_di_sodio: ['leavening baking soda'], bicarbonato_de_sodio: ['leavening baking soda'],
  zimt: ['spices cinnamon ground'], zimtpulver: ['spices cinnamon ground'], cannelle: ['spices cinnamon ground'], cannella: ['spices cinnamon ground'], canela: ['spices cinnamon ground'], canela_em_po: ['spices cinnamon ground'], canela_en_polvo: ['spices cinnamon ground'],
  muskat: ['spices nutmeg ground'], muskatnuss: ['spices nutmeg ground'], muscade: ['spices nutmeg ground'], noix_de_muscade: ['spices nutmeg ground'], noce_moscata: ['spices nutmeg ground'], nuez_moscada: ['spices nutmeg ground'], noz_moscada: ['spices nutmeg ground'],
  kreuzkummel: ['spices cumin seed'], comino: ['spices cumin seed'], cominho: ['spices cumin seed'], cominos: ['spices cumin seed'], cumino: ['spices cumin seed'],
  kurkuma: ['spices turmeric'], curcuma: ['spices turmeric'], acafrao_da_terra: ['spices turmeric'],
  currypulver: ['spices curry powder'], curry_en_poudre: ['spices curry powder'], curry_in_polvere: ['spices curry powder'], curry_en_polvo: ['spices curry powder'], curry_em_po: ['spices curry powder'],
  paprikapulver: ['spices paprika'], pimenton: ['spices paprika'], paprika_en_poudre: ['spices paprika'], paprika_in_polvere: ['spices paprika'], pimentao_doce: ['spices paprika'], colorau: ['spices paprika'],
  lorbeer: ['spices bay leaf'], lorbeerblatt: ['spices bay leaf'], lorbeerblatter: ['spices bay leaf'], laurier: ['spices bay leaf'], feuille_de_laurier: ['spices bay leaf'], feuilles_de_laurier: ['spices bay leaf'], alloro: ['spices bay leaf'], laurel: ['spices bay leaf'], louro: ['spices bay leaf'], folha_de_louro: ['spices bay leaf'], hoja_de_laurel: ['spices bay leaf'],
  thymian: ['spices thyme dried'], thym: ['spices thyme dried'], timo: ['spices thyme dried'], tomillo: ['spices thyme dried'], tomilho: ['spices thyme dried'],
  rosmarin: ['rosemary'], romarin: ['rosemary'], rosmarino: ['rosemary'], romero: ['rosemary'], alecrim: ['rosemary'],
  schnittlauch: ['chives'], ciboulette: ['chives'], erba_cipollina: ['chives'], cebollino: ['chives'], cebollinho: ['chives'], cebolinha: ['chives'],
  tomatenmark: ['tomato paste canned'], tomatenpuree: ['tomato paste canned'], concentre_de_tomate: ['tomato paste canned'], concentre_de_tomates: ['tomato paste canned'], concentrato_di_pomodoro: ['tomato paste canned'], tomate_concentrado: ['tomato paste canned'], concentrado_de_tomate: ['tomato paste canned'], extrato_de_tomate: ['tomato paste canned'],
  passata: ['tomato puree canned'], passierte_tomaten: ['tomato puree canned'], passata_di_pomodoro: ['tomato puree canned'], tomate_triturado: ['tomato puree canned'], polpa_de_tomate: ['tomato puree canned'], coulis_de_tomate: ['tomato puree canned'],
  puderzucker: ['sugars powdered'], staubzucker: ['sugars powdered'], sucre_glace: ['sugars powdered'], zucchero_a_velo: ['sugars powdered'], azucar_glas: ['sugars powdered'], azucar_glass: ['sugars powdered'], azucar_impalpable: ['sugars powdered'], acucar_de_confeiteiro: ['sugars powdered'], acucar_em_po: ['sugars powdered'],
  vanillezucker: ['sugar white'], vanillinzucker: ['sugar white'], sucre_vanille: ['sugar white'], zucchero_vanigliato: ['sugar white'], azucar_avainillado: ['sugar white'], acucar_baunilhado: ['sugar white'],
  rohrzucker: ['sugar brown'], rohzucker: ['sugar brown'], brauner_zucker: ['sugar brown'], sucre_roux: ['sugar brown'], cassonade: ['sugar brown'], zucchero_di_canna: ['sugar brown'], azucar_moreno: ['sugar brown'], acucar_mascavo: ['sugar brown'],
  paniermehl: ['bread crumbs dry'], semmelbrosel: ['bread crumbs dry'], chapelure: ['bread crumbs dry'], pangrattato: ['bread crumbs dry'], pan_rallado: ['bread crumbs dry'], farinha_de_rosca: ['bread crumbs dry'], pao_ralado: ['bread crumbs dry'],
  speisestarke: ['cornstarch'], maisstarke: ['cornstarch'], maizena: ['cornstarch'], maicena: ['cornstarch'], fecule_de_mais: ['cornstarch'], amido_di_mais: ['cornstarch'], amido_de_milho: ['cornstarch'], fecula_de_maiz: ['cornstarch'],
  essig: ['vinegar'], weissweinessig: ['vinegar'], rotweinessig: ['vinegar'], vinaigre: ['vinegar'], aceto: ['vinegar'], vinagre: ['vinegar'], vinaigre_de_vin: ['vinegar'], aceto_di_vino: ['vinegar'], vinagre_de_vino: ['vinegar'],
  sojasauce: ['soy sauce'], sojasosse: ['soy sauce'], sauce_soja: ['soy sauce'], salsa_di_soia: ['soy sauce'], salsa_de_soja: ['soy sauce'], molho_de_soja: ['soy sauce'], molho_shoyu: ['soy sauce'], shoyu: ['soy sauce'],
  kokosmilch: ['nuts coconut milk'], lait_de_coco: ['nuts coconut milk'], latte_di_cocco: ['nuts coconut milk'], leche_de_coco: ['nuts coconut milk'], leite_de_coco: ['nuts coconut milk'],
  kakaopulver: ['cocoa dry powder unsweetened'], backkakao: ['cocoa dry powder unsweetened'], cacao_en_poudre: ['cocoa dry powder unsweetened'], cacao_amaro: ['cocoa dry powder unsweetened'], cacao_in_polvere: ['cocoa dry powder unsweetened'], cacao_en_polvo: ['cocoa dry powder unsweetened'], cacau_em_po: ['cocoa dry powder unsweetened'], poudre_de_cacao: ['cocoa dry powder unsweetened'],
  gemahlene_mandeln: ['almonds'], mandelmehl: ['flour almond', 'almonds'], poudre_d_amande: ['almonds'], poudre_d_amandes: ['almonds'], amandes_en_poudre: ['almonds'], farina_di_mandorle: ['almonds'], almendra_molida: ['almonds'], farinha_de_amendoa: ['almonds'],
  sultaninen: ['raisins'], raisins_secs: ['raisins'], uvetta: ['raisins'], pasas: ['raisins'], uvas_passas: ['raisins'],
  kuverture: ['chocolate dark'], chocolat_patissier: ['chocolate dark'],
  griess: ['semolina'], weizengriess: ['semolina'], hartweizengriess: ['semolina'], semola: ['semolina'], semolino: ['semolina'], semoule_de_ble: ['semolina'],
  kondensmilch: ['milk canned condensed sweetened'], lait_concentre: ['milk canned condensed sweetened'], lait_concentre_sucre: ['milk canned condensed sweetened'], latte_condensato: ['milk canned condensed sweetened'], leche_condensada: ['milk canned condensed sweetened'], leite_condensado: ['milk canned condensed sweetened'],
  creme_de_leite: ['cream'], nata_para_cozinhar: ['cream'], panna_da_cucina: ['cream'],
  unsalted_butter: ['butter without salt'], ungesalzene_butter: ['butter without salt'], beurre_doux: ['butter without salt'], burro_non_salato: ['butter without salt'], mantequilla_sin_sal: ['butter without salt'], manteiga_sem_sal: ['butter without salt'],
  pinch_of_salt: ['salt table'], sea_salt: ['salt table'], kosher_salt: ['salt table'], meersalz: ['salt table'], fleur_de_sel: ['salt table'], sel_fin: ['salt table'], sale_fino: ['salt table'], sale_grosso: ['salt table'], sal_marina: ['salt table'], sal_marinho: ['salt table'],
  // names of more than one word that mean something else than their words, or nothing word by word
  // herbs and spices: the plant first, pepper as the spice
  koriander: ['cilantro', 'coriander'], coriandre: ['cilantro', 'coriander'], coriandolo: ['cilantro', 'coriander'], coentro: ['cilantro', 'coriander'], persil: ['parsley'], prezzemolo: ['parsley'], perejil: ['parsley'], salsinha: ['parsley'],
  basilikum: ['basil'], basilic: ['basil'], basilico: ['basil'], albahaca: ['basil'], manjericao: ['basil'], minze: ['spearmint', 'peppermint'], menthe: ['spearmint', 'peppermint'], menta: ['spearmint', 'peppermint'], hierbabuena: ['spearmint'], hortela: ['spearmint', 'peppermint'],
  pfeffer: ['spices pepper black'], poivre: ['spices pepper black'], pepe: ['spices pepper black'], pimienta: ['spices pepper black'], senf: ['mustard'],
  patate_douce: ['sweet potato'], patates_douces: ['sweet potato'], patatas_fritas: ['potato french fries'], batatas_fritas: ['potato french fries'], batata_frita: ['potato french fries'], patatine_fritte: ['potato french fries'],
  parmigiano_reggiano: ['parmesan'], presunto_cru: ['ham prosciutto', 'ham cured'], rohschinken: ['ham prosciutto', 'ham cured'], weisse_schokolade: ['white chocolate'], chocolat_blanc: ['white chocolate'], cioccolato_bianco: ['white chocolate'], chocolate_blanco: ['white chocolate'], chocolate_branco: ['white chocolate'],
  weisse_bohnen: ['beans white'], chocolate_preto: ['chocolate dark'], chocolate_meio_amargo: ['chocolate dark'], champinones: ['mushrooms'], champinon: ['mushrooms'], abobrinha: ['zucchini'], abobrinhas: ['zucchini'],
  yogur_griego_natural: ['yogurt greek plain'], iogurte_grego_natural: ['yogurt greek plain'], yaourt_grec_nature: ['yogurt greek plain'], yogurt_greco_bianco: ['yogurt greek plain'], griechischer_joghurt_nature: ['yogurt greek plain'], feijao_preto: ['beans black'], feijoes_pretos: ['beans black'], fagioli_bianchi: ['beans white'], fagioli_neri: ['beans black'], frijoles_negros: ['beans black'], au_four: ['baked'], vapeur: ['steamed', 'boiled'], al_horno: ['baked'], al_forno: ['baked'], al_vapor: ['steamed', 'boiled'], al_vapore: ['steamed', 'boiled'], desnatado: ['nonfat', 'skim'], desnatada: ['nonfat', 'skim'], scremato: ['nonfat', 'skim'], ecreme: ['nonfat', 'skim'],
  the_vert: ['tea green'], te_verde: ['tea green'], cha_verde: ['tea green'], gruner_tee: ['tea green'], the_noir: ['tea black'], te_negro: ['tea black'], cha_preto: ['tea black'], te_nero: ['tea black'], schwarzer_tee: ['tea black'], the_a_la_menthe: ['tea herbal'], te_de_menta: ['tea herbal'], te_alla_menta: ['tea herbal'], cha_de_menta: ['tea herbal'], cha_de_hortela: ['tea herbal'], pfefferminztee: ['tea herbal'], tisane: ['tea herbal'], tisana: ['tea herbal'], infusion: ['tea herbal'], the_glace: ['tea iced'], te_helado: ['tea iced'], te_freddo: ['tea iced'], cha_gelado: ['tea iced'], pimienta_negra: ['spices pepper black'], pimenta_preta: ['spices pepper black'], pimenta_do_reino: ['spices pepper black'], schwarzer_pfeffer: ['spices pepper black'], poivre_noir: ['spices pepper black'], pepe_nero: ['spices pepper black'], pimienta_blanca: ['spices pepper white'], pimenta_branca: ['spices pepper white'], weisser_pfeffer: ['spices pepper white'], poivre_blanc: ['spices pepper white'], pepe_bianco: ['spices pepper white'], pfefferminze: ['peppermint'], maionese: ['mayonnaise'], mayonesa: ['mayonnaise'], papas_fritas: ['potato french fries'], patate_dolci: ['sweet potato'], patata_dolce: ['sweet potato'], pizza_au_four: ['pizza'], pizza_al_forno: ['pizza'], pizza_al_horno: ['pizza'],
  cornetto: ['croissant'],
  spiegeleier: ['egg fried'], ruhreier: ['egg scrambled'], oeuf_au_plat: ['egg fried'], oeufs_au_plat: ['egg fried'], oeufs_brouilles: ['egg scrambled'], uova_strapazzate: ['egg scrambled'], uovo_fritto: ['egg fried'], uova_fritte: ['egg fried'], huevo_frito: ['egg fried'], huevos_fritos: ['egg fried'], huevos_revueltos: ['egg scrambled'], ovo_frito: ['egg fried'], ovos_fritos: ['egg fried'], ovos_estrelados: ['egg fried'], ovos_mexidos: ['egg scrambled'],
  dunkle_schokolade: ['chocolate dark'], joghurt_nature: ['yogurt plain'], jogurt_nature: ['yogurt plain'], naturjoghurt: ['yogurt plain'], joghurt_natur: ['yogurt plain'], kaffee_mit_milch: ['coffee latte'],
  yaourt_nature: ['yogurt plain'], yaourt_grec: ['yogurt greek'], pommes_de_terre: ['potato'], haricots_verts: ['beans snap green'], haricots_rouges: ['kidney beans'], haricots_blancs: ['beans white'],
  lait_demi_ecreme: ['milk reduced fat'], lait_entier: ['milk whole'], lait_ecreme: ['milk fat free skim', 'milk nonfat'], creme_fraiche: ['cream sour'], jambon_cru: ['ham prosciutto', 'ham cured'], puree_de_pommes_de_terre: ['potatoes mashed'],
  compote_de_pommes: ['applesauce'], compote: ['applesauce'], cornichons: ['pickles'], pommes_frites: ['potato french fries'], mache: ['cornsalad'], pomme_au_four: ['apple baked'],
  parmigiano: ['parmesan'], cioccolato_fondente: ['chocolate dark'], cioccolato_al_latte: ['candies milk chocolate', 'milk chocolate candy'], bresaola: ['beef cured dried', 'beef dried'], yogurt_bianco: ['yogurt plain'], yogurt_naturale: ['yogurt plain'], prosciutto_crudo: ['ham prosciutto', 'ham cured'], prosciutto_cotto: ['ham'], pure_di_patate: ['potatoes mashed'], latte_intero: ['milk whole'], latte_parzialmente_scremato: ['milk reduced fat'],
  latte_scremato: ['milk fat free skim', 'milk nonfat'], caffe_latte: ['coffee latte'],
  chocolate_negro: ['chocolate dark'], chocolate_amargo: ['chocolate dark'], chocolate_con_leche: ['candies milk chocolate', 'milk chocolate candy'], chocolate_ao_leite: ['candies milk chocolate', 'milk chocolate candy'],
  yogur_natural: ['yogurt plain'], yogur_griego: ['yogurt greek'], jamon_serrano: ['ham prosciutto', 'ham cured'], jamon_york: ['ham'], jamon_cocido: ['ham'], judias_verdes: ['beans snap green'], pure_de_patatas: ['potatoes mashed'], pure_de_papas: ['potatoes mashed'],
  leche_entera: ['milk whole'], leche_semidesnatada: ['milk reduced fat'], leche_desnatada: ['milk fat free skim', 'milk nonfat'],
  mandioca: ['cassava'], yuca: ['cassava'], iogurte_natural: ['yogurt plain'], iogurte_grego: ['yogurt greek'], pure_de_batata: ['potatoes mashed'], feijao_verde: ['beans snap green'], leite_integral: ['milk whole'], leite_meio_gordo: ['milk reduced fat'], leite_gordo: ['milk whole'],
  leite_desnatado: ['milk fat free skim', 'milk nonfat'], leite_magro: ['milk fat free skim', 'milk nonfat'],
  // French; pâté is its own food, not the plural of nothing ("pates" is pasta)
  sirop: ['syrup'], 'sirop erable': ['syrups maple'], 'sirop d erable': ['syrups maple'],
  pate: ['pate'],
  poulet_: ['chicken'], blanc: ['white', 'breast'], dinde: ['turkey'], boeuf: ['beef'], porc: ['pork'], jambon: ['ham'], lard: ['bacon'], saucisse: ['sausage'], agneau: ['lamb'], veau: ['veal'],
  poisson: ['fish'], saumon: ['salmon'], thon: ['tuna'], truite: ['trout'], cabillaud: ['cod'], crevettes: ['shrimp'], oeuf: ['egg'], oeufs: ['egg'],
  lait: ['milk'], yaourt: ['yogurt'], fromage: ['cheese nfs', 'cheese'], beurre: ['butter'], creme: ['cream'], fromage_blanc: ['cottage cheese', 'quark'], chocolat_noir: ['chocolate dark'], chocolat_au_lait: ['candies milk chocolate', 'milk chocolate candy'],
  pain: ['bread'], riz: ['rice'], pates: ['pasta'], flocons: ['flakes', 'oats'], avoine: ['oats'], pomme: ['apple'], pommes: ['apples'], pomme_de_terre: ['potato'], patate: ['potato'],
  legumes: ['vegetables'], salade: ['lettuce', 'salad'], tomate: ['tomato'], concombre: ['cucumber'], carotte: ['carrot'], oignon: ['onion'], ail: ['garlic'], poivron: ['pepper sweet'], brocoli: ['broccoli'],
  epinards: ['spinach'], champignons: ['mushrooms'], petits_pois: ['peas'], haricots: ['beans'], lentilles: ['lentils'], pois_chiches: ['chickpeas'], chou: ['cabbage'], courgette: ['zucchini'],
  fruits: ['fruit'], banane: ['banana'], poire: ['pear'], citron: ['lemon'], fraises: ['strawberries'], framboises: ['raspberries'], myrtilles: ['blueberries'], cerises: ['cherries'], raisin: ['grapes'],
  peche: ['peach'], abricot: ['apricot'], prune: ['plum'], noix: ['walnuts', 'nuts'], amandes: ['almonds'], noisettes: ['hazelnuts'], cacahuetes: ['peanuts'], beurre_de_cacahuete: ['peanut butter'],
  huile: ['oil'], olive: ['olive'], sucre: ['sugar'], miel: ['honey'], confiture: ['jam'], chocolat: ['chocolate'], gateau: ['cake'], biscuits: ['cookies'],
  eau: ['water'], cafe: ['coffee'], the: ['tea'], jus: ['juice'], biere: ['beer'], vin: ['wine'], cuit: ['cooked'], cru: ['raw'], grille: ['grilled'], complet: ['whole wheat', 'whole grain'],
  // Italian
  sciroppo: ['syrup'], 'sciroppo acero': ['syrups maple'], 'sciroppo d acero': ['syrups maple'],
  pollo: ['chicken'], petto: ['breast'], tacchino: ['turkey'], manzo: ['beef'], maiale: ['pork'], prosciutto: ['ham'], salsiccia: ['sausage'], agnello: ['lamb'], vitello: ['veal'],
  pesce: ['fish'], salmone: ['salmon'], tonno: ['tuna'], trota: ['trout'], merluzzo: ['cod'], gamberi: ['shrimp'], uovo: ['egg'], uova: ['egg'],
  latte: ['milk'], yogurt: ['yogurt'], formaggio: ['cheese nfs', 'cheese'], burro: ['butter'], panna: ['cream'], ricotta: ['ricotta'],
  pane: ['bread'], riso: ['rice'], pasta: ['pasta'], fiocchi: ['flakes', 'oats'], avena: ['oats'], mela: ['apple'], mele: ['apples'], patata: ['potato'], patate_: ['potatoes'],
  verdure: ['vegetables'], insalata: ['lettuce', 'salad'], pomodoro: ['tomato'], pomodori: ['tomatoes'], cetriolo: ['cucumber'], carota: ['carrot'], carote: ['carrots'], cipolla: ['onion'], aglio: ['garlic'],
  peperone: ['pepper sweet'], spinaci: ['spinach'], funghi: ['mushrooms'], piselli: ['peas'], fagioli: ['beans'], lenticchie: ['lentils'], ceci: ['chickpeas'], cavolo: ['cabbage'], zucchine: ['zucchini'],
  frutta: ['fruit'], pera: ['pear'], arancia: ['orange'], limone: ['lemon'], fragole: ['strawberries'], lamponi: ['raspberries'], mirtilli: ['blueberries'], ciliegie: ['cherries'], uva: ['grapes'],
  pesca: ['peach'], albicocca: ['apricot'], noci: ['walnuts', 'nuts'], mandorle: ['almonds'], nocciole: ['hazelnuts'], arachidi: ['peanuts'], olio: ['oil'], zucchero: ['sugar'], miele: ['honey'],
  marmellata: ['jam'], cioccolato: ['chocolate'], torta: ['cake'], biscotti: ['cookies'], acqua: ['water'], caffe: ['coffee'], te: ['tea'], succo: ['juice'], birra: ['beer'], vino: ['wine'],
  cotto: ['cooked'], crudo: ['raw'], integrale: ['whole wheat', 'whole grain'],
  // Spanish
  jarabe: ['syrup'], sirope: ['syrup'], 'sirope arce': ['syrups maple'], 'sirope de arce': ['syrups maple'], 'jarabe de arce': ['syrups maple'],
  pechuga: ['breast', 'chicken breast'], pavo: ['turkey'], ternera: ['beef', 'veal'], carne: ['meat', 'beef'], cerdo: ['pork'], jamon: ['ham'], salchicha: ['sausage'], cordero: ['lamb'],
  pescado: ['fish'], salmon: ['salmon'], atun: ['tuna'], bacalao: ['cod'], gambas: ['shrimp'], huevo: ['egg'], huevos: ['egg'],
  leche: ['milk'], queso: ['cheese nfs', 'cheese'], mantequilla: ['butter'], nata: ['cream'], pan: ['bread'], arroz: ['rice'], copos: ['flakes', 'oats'], manzana: ['apple'], patatas: ['potatoes'],
  verduras: ['vegetables'], lechuga: ['lettuce'], pepino: ['cucumber'], zanahoria: ['carrot'], cebolla: ['onion'], ajo: ['garlic'], pimiento: ['pepper sweet'], espinacas: ['spinach'], setas: ['mushrooms'],
  guisantes: ['peas'], judias: ['beans'], alubias: ['beans'], garbanzos: ['chickpeas'], lentejas: ['lentils'], calabacin: ['zucchini'], platano: ['banana'], pera_: ['pear'], naranja: ['orange'], limon: ['lemon'],
  fresas: ['strawberries'], frambuesas: ['raspberries'], arandanos: ['blueberries'], cerezas: ['cherries'], melocoton: ['peach'], nueces: ['walnuts', 'nuts'], almendras: ['almonds'], cacahuetes_: ['peanuts'],
  aceite: ['oil'], azucar: ['sugar'], mermelada: ['jam'], chocolate: ['chocolate'], galletas: ['cookies'], agua: ['water'], zumo: ['juice'], jugo: ['juice'], cerveza: ['beer'],
  cocido: ['cooked', 'boiled'], crudo_: ['raw'], integral: ['whole wheat', 'whole grain'],
  // Portuguese
  xarope: ['syrup'], 'xarope de acer': ['syrups maple'], 'xarope de bordo': ['syrups maple'],
  frango: ['chicken'], peito: ['breast'], peru: ['turkey'], vaca: ['beef'], porco: ['pork'], fiambre: ['ham'], presunto: ['ham'], linguica: ['sausage'], borrego: ['lamb'],
  peixe: ['fish'], salmao: ['salmon'], atum: ['tuna'], bacalhau: ['cod'], camarao: ['shrimp'], ovo: ['egg'], ovos: ['egg'],
  leite: ['milk'], iogurte: ['yogurt'], queijo: ['cheese nfs', 'cheese'], manteiga: ['butter'], natas: ['cream'], pao: ['bread'], massa: ['pasta'], flocos: ['flakes', 'oats'], aveia: ['oats'], maca: ['apple'],
  batata: ['potato'], batatas: ['potatoes'], legumes_: ['vegetables'], alface: ['lettuce'], tomate_: ['tomato'], cenoura: ['carrot'], cebola: ['onion'], alho: ['garlic'], espinafres: ['spinach'],
  cogumelos: ['mushrooms'], ervilhas: ['peas'], feijao: ['beans'], grao: ['chickpeas'], lentilhas: ['lentils'], couve: ['cabbage'], banana: ['banana'], laranja: ['orange'], morangos: ['strawberries'],
  framboesas: ['raspberries'], mirtilos: ['blueberries'], cerejas: ['cherries'], uvas: ['grapes'], pessego: ['peach'], amendoas: ['almonds'], amendoins: ['peanuts'], azeite: ['olive oil'], oleo: ['oil'],
  acucar: ['sugar'], mel: ['honey'], compota: ['jam'], bolo: ['cake'], bolachas: ['cookies'], agua_: ['water'], cha: ['tea'], sumo: ['juice'], cozido: ['cooked', 'boiled'], cru_: ['raw'], grelhado: ['grilled'],
  // more everyday words (all four languages)
  ananas: ['pineapple'], pasteque: ['watermelon'], avocat: ['avocado'], aubergine: ['eggplant'], semoule: ['semolina', 'couscous'], mais: ['corn'], canard: ['duck'], miel_: ['honey'], potiron: ['pumpkin'], citrouille: ['pumpkin'], betterave: ['beets'], poireau: ['leeks'], celeri: ['celery'], radis: ['radishes'], laitue: ['lettuce'], roquette: ['arugula'], mangue: ['mango'], pamplemousse: ['grapefruit'], figue: ['figs'], datte: ['dates'], noisette: ['hazelnuts'], farine: ['flour wheat all purpose', 'flour'], frites: ['french fries'], crepe: ['crepe', 'pancakes'], glace: ['ice cream'], soupe: ['soup'], sel: ['salt'], moutarde: ['mustard'],
  anguria: ['watermelon'], cocomero: ['watermelon'], melanzana: ['eggplant'], melanzane: ['eggplant'], fagiolini: ['beans snap green'], spada: ['swordfish'], zucca: ['pumpkin', 'squash'], barbabietola: ['beets'], sedano: ['celery'], finocchio: ['fennel'], carciofi: ['artichokes'], asparagi: ['asparagus'], broccoli: ['broccoli'], farina: ['flour wheat all purpose', 'flour'], gelato: ['ice cream'], minestra: ['soup'], fichi: ['figs'], datteri: ['dates'], pompelmo: ['grapefruit'], anatra: ['duck'], coniglio: ['rabbit'], sale: ['salt'], senape: ['mustard'], patatine: ['potato chips'],
  sandia: ['watermelon'], pina: ['pineapple'], aguacate: ['avocado'], palta: ['avocado'], calabaza: ['pumpkin', 'squash'], maiz: ['corn'], frijoles: ['beans'], frijol: ['beans'], molida: ['ground'], picada: ['ground'], papa: ['potato'], papas: ['potatoes'], batata_: ['sweet potato'], camote: ['sweet potato'], boniato: ['sweet potato'], yogur: ['yogurt'], berenjena: ['eggplant'], brocoli_: ['broccoli'], coliflor: ['cauliflower'], repollo: ['cabbage'], remolacha: ['beets'], apio: ['celery'], esparragos: ['asparagus'], uva_: ['grapes'], uvas_: ['grapes'], ciruela: ['plum'], higos: ['figs'], datiles: ['dates'], pomelo: ['grapefruit'], toronja: ['grapefruit'], pinones: ['pine nuts'], avellanas: ['hazelnuts'], harina: ['flour wheat all purpose', 'flour'], helado: ['ice cream'], sopa: ['soup'], sal: ['salt'], mostaza: ['mustard'], tocino: ['bacon'], pato: ['duck'], conejo: ['rabbit'], camarones: ['shrimp'], trigo: ['wheat'], cacahuates: ['peanuts'], mani: ['peanuts'], blanco: ['white'], frito: ['fried'], tostada: ['toast'],
  azeitonas: ['olives'], batata_doce: ['sweet potato'], grao_de_bico: ['chickpeas'], melancia: ['watermelon'], abacate: ['avocado'], abacaxi: ['pineapple'], milho: ['corn'], moida: ['ground'], macarrao: ['pasta', 'noodles'], abobora: ['pumpkin', 'squash'], beringela: ['eggplant'], berinjela: ['eggplant'], couve_flor: ['cauliflower'], repolho: ['cabbage'], beterraba: ['beets'], aipo: ['celery'], espargos: ['asparagus'], pepino_: ['cucumber'], manga: ['mango'], ameixa: ['plum'], figos: ['figs'], tamaras: ['dates'], toranja: ['grapefruit'], limao: ['lemon'], avelas: ['hazelnuts'], nozes: ['walnuts', 'nuts'], castanha: ['nuts'], farinha: ['flour wheat all purpose', 'flour'], gelado: ['ice cream'], sorvete: ['ice cream'], sopa_: ['soup'], mostarda: ['mustard'], pato_: ['duck'], coelho: ['rabbit'], trigo_: ['wheat'], frito_: ['fried'], inteiro: ['whole'],
}
// Vietnamese food words -> English. Search keys drop the tone marks and fold đ to d, so many syllables collide
// ("ca" is cá fish and cà eggplant, "bo" is bò beef and bơ butter/avocado, "dua" is dứa, dừa and dưa);
// only syllables that stay unambiguous without their marks are listed. Used for Vietnamese searches only,
// so an English "bun" or a German "mit" is never read as Vietnamese. One deliberate collision: tone-less "sua"
// means milk (sữa), not jellyfish (sứa); a food diary asks for milk far more often.
const VI: Record<string, string[]> = {
  'mat ong': ['honey'],
  ga: ['chicken'], uc: ['breast'], dui: ['thigh', 'leg'], vit: ['duck'], heo: ['pork'], thit: ['meat'], tom: ['shrimp'], cua: ['crab'], muc: ['squid'], oc: ['snail'], trung: ['egg'],
  sua: ['milk'], gao: ['rice'], com: ['rice cooked'], bun: ['rice noodles'], mien: ['noodles cellophane'], rau: ['vegetables'], hanh: ['onion'], toi: ['garlic'],
  gung: ['ginger'], nam: ['mushrooms'], mit: ['jackfruit'], chuoi: ['banana'], tao: ['apple'], cam: ['orange'], xoai: ['mango'], oi: ['guava'], nho: ['grapes'], chanh: ['lemon', 'lime'],
  nhan: ['longans'], vai: ['litchis'], muoi: ['salt'], duong: ['sugar'], bia: ['beer'], tra: ['tea'], phe: ['coffee'], kem: ['ice cream'],
  'ca phe': ['coffee'], 'ca phe den': ['coffee brewed'], 'ca phe da': ['coffee iced'], 'gao lut': ['rice brown'], 'com gao lut': ['rice brown cooked'],
  'com trang': ['rice white cooked'], 'sua tuoi': ['milk whole'], 'ca phe sua': ['coffee latte'],
}

// Chinese food words -> English, for the same reason. Chinese has no spaces between words, so a search is one
// long run of Han characters ("鸡胸肉") that no single dictionary entry covers: chineseFor walks the run and
// longest-matches the words below. Everything matched in that run is an alternative for the SAME search word,
// never a new one: searchFoods ANDs words, so cutting "鸡胸肉" into "鸡胸" and "肉" would demand both.
const ZH: Record<string, string[]> = {
  // grains, noodles, bread
  米: ['rice'], 大米: ['rice'], 米饭: ['rice cooked'], 糙米: ['rice brown'], 糯米: ['rice glutinous'], 粥: ['rice porridge'], 白粥: ['rice porridge'],
  面条: ['noodles'], 面: ['noodles', 'flour'], 挂面: ['noodles'], 拉面: ['noodles'], 米粉: ['rice noodles'], 米线: ['rice noodles'], 河粉: ['rice noodles'], 粉丝: ['vermicelli'],
  意面: ['pasta'], 意大利面: ['pasta'], 通心粉: ['pasta'], 面包: ['bread'], 吐司: ['bread white', 'toast'], 全麦面包: ['bread whole wheat'],
  馒头: ['steamed bun'], 包子: ['steamed bun'], 小笼包: ['steamed bun'], 饺子: ['dumplings'], 水饺: ['dumplings'], 红豆: ['beans adzuki'], 绿豆: ['beans mung'], 生米: ['rice'], 馄饨: ['wonton'], 烧麦: ['dumplings'], 春卷: ['spring roll'], 油条: ['fried dough'], 年糕: ['rice cake'], 汤圆: ['rice balls'],
  燕麦: ['oats'], 麦片: ['cereal flakes', 'oats'], 玉米: ['corn'], 小米: ['millet'], 大麦: ['barley'], 荞麦: ['buckwheat'], 面粉: ['flour'], 全麦面粉: ['flour whole wheat'],
  土豆: ['potato'], 马铃薯: ['potato'], 红薯: ['sweet potato'], 山药: ['yam'], 芋头: ['taro'],
  // meat, fish, eggs, tofu
  鸡: ['chicken'], 鸡肉: ['chicken'], 鸡胸: ['chicken breast'], 鸡胸肉: ['chicken breast'], 鸡腿: ['chicken leg', 'chicken thigh'], 鸡翅: ['chicken wing'],
  牛: ['beef'], 牛肉: ['beef'], 牛腩: ['beef brisket'], 牛排: ['steak'], 猪: ['pork'], 猪肉: ['pork'], 五花肉: ['pork belly'], 排骨: ['pork ribs', 'ribs'],
  培根: ['bacon'], 火腿: ['ham'], 香肠: ['sausage'], 羊肉: ['lamb'], 羊: ['lamb'], 鸭: ['duck'], 鸭肉: ['duck'], 鹅: ['goose'], 兔肉: ['rabbit'],
  肉馅: ['ground meat'], 肉末: ['ground meat'], 肉: ['meat'],
  鱼: ['fish'], 三文鱼: ['salmon'], 金枪鱼: ['tuna'], 鳕鱼: ['cod'], 虾: ['shrimp'], 明虾: ['shrimp'], 蟹: ['crab'], 螃蟹: ['crab'], 鱿鱼: ['squid'], 蛤蜊: ['clam'], 牡蛎: ['oyster'],
  鸡蛋: ['egg'], 蛋: ['egg'], 蛋白: ['egg white'], 蛋黄: ['egg yolk'],
  豆腐: ['tofu'], 豆干: ['tofu firm'], 豆皮: ['tofu skin'], 豆浆: ['soymilk'], 毛豆: ['soybeans'], 豆: ['beans'],
  // dairy
  牛奶: ['milk'], 巧克力牛奶: ['chocolate milk'], 全脂牛奶: ['milk whole'], 脱脂牛奶: ['milk fat free skim'], 酸奶: ['yogurt'], 奶酪: ['cheese'], 芝士: ['cheese'], 黄油: ['butter'], 奶油: ['cream'], 炼乳: ['condensed milk'], 奶粉: ['milk dry'],
  // vegetables
  蔬菜: ['vegetables'], 生菜: ['lettuce'], 白菜: ['cabbage chinese'], 卷心菜: ['cabbage'], 西兰花: ['broccoli'], 菜花: ['cauliflower'],
  番茄: ['tomato'], 西红柿: ['tomato'], 黄瓜: ['cucumber'], 胡萝卜: ['carrot'], 洋葱: ['onion'], 大蒜: ['garlic'], 蒜: ['garlic'], 姜: ['ginger'], 生姜: ['ginger'],
  辣椒: ['chili pepper'], 青椒: ['pepper sweet'], 甜椒: ['pepper sweet'], 茄子: ['eggplant'], 菠菜: ['spinach'], 芹菜: ['celery'], 韭菜: ['chinese chives'],
  蘑菇: ['mushrooms'], 香菇: ['mushroom shiitake'], 木耳: ['mushroom wood ear'], 豌豆: ['peas'], 豆角: ['green beans'], 四季豆: ['green beans'],
  南瓜: ['pumpkin'], 冬瓜: ['winter melon'], 西葫芦: ['zucchini'], 萝卜: ['radish'], 白萝卜: ['radish white'], 莲藕: ['lotus root'], 竹笋: ['bamboo shoots'],
  海带: ['kelp'], 紫菜: ['seaweed'], 牛油果: ['avocado'], 鳄梨: ['avocado'], 芦笋: ['asparagus'], 甜菜: ['beets'],
  // fruit
  水果: ['fruit'], 苹果: ['apple'], 香蕉: ['banana'], 橙子: ['orange'], 橘子: ['tangerine', 'mandarin'], 柠檬: ['lemon'], 青柠: ['lime'], 葡萄: ['grapes'],
  草莓: ['strawberries'], 蓝莓: ['blueberries'], 树莓: ['raspberries'], 樱桃: ['cherries'], 桃子: ['peach'], 梨: ['pear'], 西瓜: ['watermelon'], 哈密瓜: ['melon'],
  菠萝: ['pineapple'], 芒果: ['mango'], 猕猴桃: ['kiwifruit'], 奇异果: ['kiwifruit'], 枣: ['dates'], 红枣: ['dates'], 无花果: ['figs'], 石榴: ['pomegranate'],
  荔枝: ['litchis'], 龙眼: ['longans'], 柚子: ['grapefruit'], 李子: ['plum'], 杏: ['apricot'],
  // nuts, seeds, oils
  坚果: ['nuts'], 花生: ['peanuts'], 花生酱: ['peanut butter'], 杏仁: ['almonds'], 核桃: ['walnuts'], 腰果: ['cashew'], 榛子: ['hazelnuts'], 开心果: ['pistachio'],
  瓜子: ['sunflower seeds'], 芝麻: ['sesame'], 奇亚籽: ['chia seeds'], 亚麻籽: ['flaxseed'],
  油: ['oil'], 橄榄油: ['oil olive'], 花生油: ['oil peanut'], 菜籽油: ['oil canola'], 椰子油: ['oil coconut'], 芝麻油: ['oil sesame'], 猪油: ['lard'],
  // sweets, drinks
  糖: ['sugar'], 白糖: ['sugar'], 红糖: ['sugar brown'], 蜂蜜: ['honey'], 果酱: ['jam'], 巧克力: ['chocolate'], 可可: ['cocoa'], 蛋糕: ['cake'], 饼干: ['cookies'],
  冰淇淋: ['ice cream'], 薯片: ['potato chips'], 爆米花: ['popcorn'], 糖果: ['candy'],
  水: ['water'], 咖啡: ['coffee'], 茶: ['tea'], 绿茶: ['tea green'], 红茶: ['tea black'], 果汁: ['juice'], 橙汁: ['orange juice'], 苹果汁: ['apple juice'],
  啤酒: ['beer'], 葡萄酒: ['wine'], 红酒: ['wine red'], 可乐: ['soft drink cola', 'carbonated cola'], 汽水: ['soft drink'], 苏打水: ['water sparkling'], 运动饮料: ['sports drink'],
  // everyday dishes
  炒饭: ['rice fried'], 蛋炒饭: ['rice fried'], 炸鸡: ['chicken fried'], 汉堡: ['hamburger'], 披萨: ['pizza'], 薯条: ['french fries'], 沙拉: ['salad'],
  汤: ['soup'], 鸡汤: ['soup chicken'], 火锅: ['hotpot'], 麻辣烫: ['hotpot'], 煎饼: ['pancake'], 卤肉饭: ['rice pork'], 盖浇饭: ['rice'],
  寿司: ['sushi'], 三明治: ['sandwich'], 煎蛋: ['egg fried'], 荷包蛋: ['egg fried'], 水煮蛋: ['egg boiled'], 蒸蛋: ['egg steamed'],
  // preparation and diet words
  生: ['raw'], 熟: ['cooked'], 煮: ['boiled'], 炒: ['fried'], 烤: ['roasted', 'grilled'], 蒸: ['steamed'], 炸: ['fried'],
  新鲜: ['fresh'], 酱油: ['soy sauce'], 沙拉酱: ['salad dressing'], 醬油: ['soy sauce'], 生抽: ['soy sauce'], 老抽: ['soy sauce'], 冷冻: ['frozen'], 干: ['dried'], 脱脂: ['skim', 'nonfat'], 全脂: ['whole'], 低脂: ['low fat'], 无糖: ['unsweetened'], 加糖: ['sweetened'], 盐: ['salt'],
}

// Traditional (Taiwan) words; a word written the same in both scripts keeps the entry above
// what people type is looked up in these: without a prototype, "constructor" is a word like any other
for (const words of [DE, VI, ZH]) Object.setPrototypeOf(words, null)
for (const [k, v] of Object.entries(ZH_HANT)) if (!ZH[k]) ZH[k] = v

/** Longest Chinese word in ZH, in characters: the most a run is worth looking at in one step. */
const ZH_MAX = Object.keys(ZH).reduce((n, k) => Math.max(n, k.length), 2)
const HAN = /[々㐀-䶿一-鿿豈-﫿]/

/**
 * English alternatives for one run of Han characters, longest word first: "鸡胸肉丝" matches 鸡胸肉, then 丝
 * contributes nothing. No match at all returns nothing, and the search falls back to the run itself.
 */
export function chineseFor(run: string): string[] {
  const out = new Set<string>()
  for (let i = 0; i < run.length; ) {
    let word = ''
    for (let n = Math.min(ZH_MAX, run.length - i); n >= 2; n--) {
      const candidate = run.slice(i, i + n)
      if (ZH[candidate]) {
        word = candidate
        break
      }
    }
    if (!word) {
      // a single character is a word too ("鱼", "蛋", "米"), but only when nothing longer fits
      if (ZH[run[i]]) word = run[i] as string
      else {
        i += 1
        continue
      }
    }
    for (const en of ZH[word]) out.add(en)
    i += word.length
  }
  return [...out]
}

// British and Australian words for foods the records name in American English
const BRITISH: Record<string, string[]> = {
  lager: ['beer'], ale: ['beer'], stout: ['beer'], ipa: ['beer'], pilsner: ['beer'], flour: ['flour wheat all purpose'], cherry: ['cherries'], strawberry: ['strawberries'], raspberry: ['raspberries'], blueberry: ['blueberries'], blackberry: ['blackberries'], pbj: ['peanut butter and jelly'],
  prawn: ['shrimp'], prawns: ['shrimp'], mince: ['ground'], minced: ['ground'], rocket: ['arugula'], coriander: ['coriander', 'cilantro'], beetroot: ['beets'], porridge: ['oatmeal', 'oats'], swede: ['rutabaga'],
  sultanas: ['raisins'], crisps: ['potato chips'], gherkin: ['pickles'], gherkins: ['pickles'], capsicum: ['peppers sweet'], wholemeal: ['whole wheat'], eggs: ['egg'], sausages: ['sausage'], burritos: ['burrito'], thighs: ['thigh'], drinks: ['drink'], donut: ['doughnut'], donuts: ['doughnut'], skimmed: ['skim'], mayo: ['mayonnaise'], tinned: ['canned'], cornflour: ['cornstarch'],
  gammon: ['ham'], coke: ['soft drink cola'], pepsi: ['soft drink cola'], rhum: ['rum'], ron: ['rum'], most: ['apple juice'], yolks: ['yolk'], mangetout: ['peas edible-podded', 'snow peas'], houmous: ['hummus'], yoghurt: ['yogurt'], yoghurts: ['yogurt'], sweetcorn: ['corn sweet'], treacle: ['molasses'],
}
// the single words of these lists, by language, for a word that is one letter off (before they are merged below)
const singles = (words: string[]) => words.map((w) => w.replace(/_$/, '')).filter((w) => /^[a-z]{4,}$/.test(w))
const EN_WORDS = singles([...[DE, ROMANCE, BRITISH].flatMap((d) => Object.values(d).flatMap((v) => v.flatMap((x) => x.split(' ')))), ...Object.keys(BRITISH)])
const SPELL = { en: new Set(EN_WORDS), de: new Set([...singles(Object.keys(DE)), ...EN_WORDS]), romance: new Set(singles(Object.keys(ROMANCE))) }
// a diner or thunder is no kebab
SPELL.de.delete('doner')
SPELL.de.delete('krapfen')

for (const [k, v] of Object.entries(BRITISH)) DE[k] = [...new Set([...(DE[k] ?? []), ...v])]

// keys with a trailing _ repeat a word already listed for another language; the plain key is the one people type
for (const [k, v] of Object.entries(ROMANCE)) {
  const key = k.replace(/_$/, '').replace(/_/g, ' ')
  DE[key] = [...new Set([...(DE[key] ?? []), ...v])]
}

const ALIAS: Record<string, string> = { mais_: 'mais', apfel_: 'apfel' }
for (const [k, v] of Object.entries(ALIAS)) {
  DE[v] = [...new Set([...(DE[v] ?? []), ...DE[k]])]
  delete DE[k]
}

// English names of several words the records call something else
const ENGLISH: Record<string, string[]> = {
  // the records have one jam for all fruit
  ...Object.fromEntries(['strawberry', 'raspberry', 'blueberry', 'blackberry', 'cherry', 'plum', 'peach', 'fig'].map((f) => [`${f} jam`, ['jam']])),
  'spaghetti bolognese': ['spaghetti with meat sauce'], 'spag bol': ['spaghetti with meat sauce'],
  'coke zero': ['soft drink cola diet'], 'diet coke': ['soft drink cola diet'], 'coke light': ['soft drink cola diet'], 'diet pepsi': ['soft drink cola diet'], 'pepsi max': ['soft drink cola diet'], 'diet cola': ['soft drink cola diet'],
  'unsweetened coconut': ['coconut meat dried desiccated not sweetened'], 'desiccated coconut': ['coconut meat dried desiccated not sweetened'],
  'pepperoni pizza': ['pizza with pepperoni'],
  'pb&j': ['peanut butter and jelly'], 'pb j': ['peanut butter and jelly'], 'overnight oats': ['oatmeal'], 'cherry tomatoes': ['tomatoes red ripe raw'], 'cherry tomato': ['tomatoes red ripe raw'],
  'sparkling water': ['water carbonated'], 'fizzy water': ['water carbonated'], 'soda water': ['water carbonated', 'club soda'], 'gummy bears': ['candy gummy'], 'white toast': ['bread white toasted'], 'side salad': ['mixed salad greens', 'side salad'],
  'cooking spray': ['oil pam'], 'pasta sauce': ['sauce pasta spaghetti marinara'], 'tomato sauce': ['tomato sauce for use'], 'chili flakes': ['spices pepper red'], 'chicken broth': ['soup chicken broth ready'], 'chicken stock': ['soup chicken broth ready'], 'beef broth': ['soup beef broth ready'], 'beef stock': ['soup beef broth ready'], 'vegetable broth': ['soup vegetable broth ready'], 'vegetable stock': ['soup vegetable broth ready'], 'unsalted butter': ['butter without salt'], 'butter unsalted': ['butter without salt'], 'brown rice flour': ['flour rice brown'], 'rice flour': ['flour rice white'], 'semi skimmed milk': ['milk reduced fat'], 'nonfat milk': ['milk fat free skim'], 'skim milk': ['milk fat free skim'], 'skimmed milk': ['milk fat free skim'], 'raw sugar': ['sugar turbinado', 'sugar brown'], 'mint tea': ['tea herbal'], 'herbal tea': ['tea herbal'],
}
/** What a word means when it is all that was typed. It only decides what stands first, never what is found: a lemonade
 * someone drinks every day has to stay in the list. Keys are what was typed or its English word, values how the name of the food starts, without commas. */
const BEST: Record<string, string> = {
  // on a German menu it is the sweet one; syrup without a word more is none of the kinds
  ...Object.fromEntries(['eistee', 'the glace', 'te freddo', 'te helado', 'cha gelado'].map((k) => [k, 'tea iced instant black pre sweetened with sugar'])),
  syrup: 'syrup nfs', sirup: 'syrup nfs',
  rose: 'wine rose', beer: 'beer', lager: 'beer', ale: 'beer', 'ginger ale': 'beverages carbonated ginger ale', 'half and half': 'cream half and half', stout: 'beer', ipa: 'beer', berliner: 'doughnut jelly', krapfen: 'doughnut jelly', pizza: 'pizza cheese from restaurant or fast food ns', 'pizza cheese': 'pizza cheese from restaurant or fast food ns', flour: 'wheat flour white all purpose', 'bread flour': 'wheat flour white bread', 'french bread': 'bread french or vienna includes', 'pizza with pepperoni': 'pizza with pepperoni from restaurant or fast food ns', 'ham sandwich': 'ham sandwich on white',
  'spaghetti with meat sauce': 'restaurant italian spaghetti with meat sauce', 'pasta whole grain': 'pasta whole grain cooked', pasta: 'pasta cooked', noodles: 'noodles cooked', nudeln: 'pasta cooked', macaroni: 'pasta cooked', spaghetti: 'pasta cooked',
  cherry: 'cherries raw', strawberry: 'strawberries raw', raspberry: 'raspberries raw', blueberry: 'blueberries raw', blackberry: 'blackberries raw', cherries: 'cherries raw', kirsche: 'cherries raw', kirschen: 'cherries raw',
  lemonade: 'lemonade fruit juice drink', limonade: 'soft drink nfs', limonada: 'lemonade fruit juice drink', oil: 'vegetable oil nfs', butter: 'butter nfs', cookie: 'cookie nfs', cookies: 'cookie nfs', cake: 'cake or cupcake nfs', popcorn: 'popcorn nfs', pretzels: 'pretzels nfs', fries: 'potato french fries nfs', 'french fries': 'potato french fries nfs',
  oatmeal: 'oatmeal nfs', porridge: 'oatmeal nfs', pancake: 'pancakes nfs', pancakes: 'pancakes nfs', smoothie: 'fruit smoothie nfs', steak: 'beef steak nfs', 'beef steak': 'beef steak nfs', quesadilla: 'quesadilla nfs', sausage: 'sausage nfs', soup: 'soup nfs', wrap: 'sandwich wrap nfs', salad: 'mixed salad greens raw', ensalada: 'mixed salad greens raw',
  granola: 'cereal granola', muesli: 'cereal granola', musli: 'cereal granola', toast: 'bread white toasted', toastbrot: 'bread white toasted', lasagna: 'lasagna with meat', meatball: 'meatballs ns as to type of meat with sauce', meatballs: 'meatballs ns as to type of meat with sauce', mineralwasser: 'water carbonated plain', 'sparkling water': 'water carbonated plain',
  'boiled egg': 'egg whole cooked hard', 'boiled eggs': 'egg whole cooked hard', 'hard boiled egg': 'egg whole cooked hard', 'hard boiled eggs': 'egg whole cooked hard',
}
/** `key`: everything that was typed, `en`: its English. The last two letters of a word may still be missing ("lemonad"). */
export function bestFor(key: string, en: string, locale?: string): string | null {
  // in Italian it is milk
  if (key === 'latte') return !locale || locale === 'en' ? 'coffee latte' : null
  // 沙拉油 is more than a salad
  for (const k of HAN.test(key) && key.length > 2 ? [key] : [key, en]) if (Object.hasOwn(BEST, k)) return BEST[k]
  // the spirit is no cherry half typed, and the sweet no pasta
  if (key === 'kirsch' || key === 'macaron' || key === 'macarons') return null
  const begun = key.length >= 5 ? Object.keys(BEST).find((k) => k.startsWith(key) && k.length <= key.length + 2) : undefined
  return begun ? BEST[begun] : null
}
export const englishNames = (name: string): string[] => (Object.hasOwn(ENGLISH, name) ? ENGLISH[name] : [])

/** "kaese" -> "kase", "muesli" -> "musli": how people type umlauts without the keys. */
const plain = (w: string) => w.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')

// "thịt gà" is chicken, not "meat" and chicken: English records say "Chicken, breast", without the word meat
const VI_MEATS = new Set(['ga', 'heo', 'vit'])
/** Vietnamese search words, with "thịt" (meat) dropped before a meat it names. "thịt" alone stays a search. */
export function vietnameseTokens(tokens: string[]): string[] {
  return tokens.filter((t, i) => !(t === 'thit' && VI_MEATS.has(tokens[i + 1] ?? '')))
}

/** The other number of a word: the list has "champignons" and "mela", people also type "champignon" and "mele". */
function otherNumber(w: string): string[] {
  if (w.length < 4) return []
  const cut = (n: number) => w.slice(0, -n)
  const out = [w + 's', w + 'n', w + 'en', w + 'e']
  if (/s$/.test(w)) out.push(cut(1))
  if (/[en]$/.test(w)) out.push(cut(1))
  if (/(es|en)$/.test(w)) out.push(cut(2))
  if (/[oe]$/.test(w)) out.push(cut(1) + 'i')
  if (/a$/.test(w)) out.push(cut(1) + 'e', cut(1) + 'o')
  if (/as$/.test(w)) out.push(cut(2) + 'o')
  if (/m$/.test(w)) out.push(cut(1) + 'ns')
  if (/ns$/.test(w)) out.push(cut(2) + 'm')
  if (/i$/.test(w)) out.push(cut(1) + 'o', cut(1) + 'e')
  if (/e$/.test(w)) out.push(cut(1) + 'a')
  return out
}

// what German joins to the end of a food. "salat" on its own is the lettuce, behind a potato it is the dish
const TAILS: Record<string, string> = {
  suppe: 'soup', cremesuppe: 'soup', salat: 'salad', kuchen: 'cake', torte: 'cake', brust: 'breast', bruste: 'breast', brustchen: 'breast', schenkel: 'thigh', leber: 'liver', filet: 'fillet', steak: 'steak', hackfleisch: 'ground', gehacktes: 'ground', wurst: 'sausage', nuggets: 'nuggets', sauce: 'sauce', sosse: 'sauce',
  saft: 'juice', brot: 'bread', kase: 'cheese', joghurt: 'yogurt', mehl: 'flour', tee: 'tea', chips: 'chips', pizza: 'pizza', curry: 'curry', sandwich: 'sandwich', glace: 'ice cream', eis: 'ice cream', pudding: 'pudding', konfiture: 'jam', marmelade: 'jam', gratin: 'gratin', auflauf: 'casserole', eintopf: 'stew', guetzli: 'cookie', kekse: 'cookie', keks: 'cookie', sprossen: 'sprouts', flocken: 'flakes', kerne: 'seeds', samen: 'seeds',
}
/** "kartoffelsalat" is potato + salad, "huhnersuppe" chicken + soup: German joins words no list can hold all of. */
function compound(token: string): string[] {
  for (let i = 3; i <= token.length - 3; i++) {
    const tail = Object.hasOwn(TAILS, token.slice(i)) ? TAILS[token.slice(i)] : undefined
    if (!tail) continue
    const front = token.slice(0, i)
    const bare = ['s', 'n', 'e', 'en', 'er'].filter((x) => front.endsWith(x)).map((x) => front.slice(0, -x.length))
    const head = [front, ...bare, front + 'e', front + 'n', front + 'en'].find((w) => w.length > 2 && Object.hasOwn(DE, w))
    if (!head) continue
    // "Soup, tomato" and "Cake, chocolate" are named after one of them, and not after the raw or the sweet kind
    const one = DE[head].slice(0, 2).map((en) => en.replace(/ (?:raw|candy|nfs)\b/g, '').replace(/ies$/, 'y').replace(/oes$/, 'o').replace(/([^s])s$/, '$1'))
    const joined = (en: string) => {
      if (tail === 'fillet') return /^(?:beef|pork|veal|lamb)\b/.test(en) ? `${en.split(' ')[0]} tenderloin` : en
      return tail === 'ice cream' && en === 'cream' ? tail : `${en} ${tail}`
    }
    return [...new Set(one.map(joined))].flatMap((en) => (Object.hasOwn(ENGLISH, en) ? ENGLISH[en] : [en]))
  }
  return []
}
/** Is this word only known because it could be split? Then its two halves have to be words of the food's name, not parts of others. */
export function isCompound(token: string, locale?: string): boolean {
  return locale === 'de' && !DE[token] && !DE[plain(token)] && !otherNumber(token).some((w) => DE[w]) && compound(plain(token)).length > 0
}

/** The English alternatives for one search word, or none. `locale` 'vi' adds the Vietnamese words, a Chinese locale the Chinese ones. */
export function englishFor(token: string, locale?: string): string[] {
  if (locale === 'vi' && VI[token]) return VI[token]
  // French fries in German, apples in French
  if (locale === 'fr' && token === 'pommes') return ['apples']
  // the potato of Portugal and Brazil is the sweet one in Spanish
  if (locale === 'es' && (token === 'batata' || token === 'batatas')) return ['sweet potato']
  // a Chinese run is looked up whole: "鸡胸肉" finds 鸡胸肉, then 鸡胸
  if (locale && /^zh(-|$)/i.test(locale) && HAN.test(token)) return chineseFor(token)
  const known = DE[token] ?? DE[plain(token)]
  if (known || !locale || locale === 'en' || locale === 'vi') return known ?? []
  const other = otherNumber(token).find((w) => DE[w])
  if (other) return DE[other]
  return locale === 'de' ? compound(plain(token)) : []
}

/** 0 when `typed` lacks one letter of `word`, 1 two letters swapped, 2 one too many, 3 one wrong; null further off. */
function slip(typed: string, word: string): number | null {
  const d = word.length - typed.length
  if (Math.abs(d) > 1) return null
  let i = 0
  while (i < typed.length && typed[i] === word[i]) i++
  if (d === 1) return typed.slice(i) === word.slice(i + 1) ? 0 : null
  if (d === -1) return typed.slice(i + 1) === word.slice(i) ? 2 : null
  if (typed[i] === word[i + 1] && typed[i + 1] === word[i] && typed.slice(i + 2) === word.slice(i + 2)) return 1
  return typed.slice(i + 1) === word.slice(i + 1) ? 3 : null
}

/**
 * The food word someone meant who is one letter off: "aple" -> "apple", "tomto" -> "tomato". The first letter
 * has to be right. Null for a word that is known, too short, or near none. Whether the catalogue has the word
 * as it was typed is for the caller to ask first: a brand may well be called that.
 */
export function respell(token: string, locale = 'en'): string | null {
  if (!/^[a-z]{4,}$/.test(token) || locale === 'vi' || /^zh/.test(locale) || englishFor(token, locale).length) return null
  const words = locale === 'en' || locale === 'de' ? SPELL[locale] : SPELL.romance
  if (words.has(token)) return null
  let best: string | null = null
  let least = 4
  for (const w of words) {
    if (w[0] !== token[0]) continue
    const n = slip(token, w)
    if (n !== null && n < least) [best, least] = [w, n]
  }
  return best
}
