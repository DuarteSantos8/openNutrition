import type { MessageKey, T } from '@/i18n'

/** The food groups (src/lib/foodGroups.ts, called by their USDA names) in every language */
export const CAT_KEY: Record<string, string> = {
  'Vegetables and Vegetable Products': 'veg',
  'Fruits and Fruit Juices': 'fruit',
  'Dairy and Egg Products': 'dairy',
  'Cereal Grains and Pasta': 'grains',
  'Legumes and Legume Products': 'legumes',
  'Finfish and Shellfish Products': 'fish',
  'Nut and Seed Products': 'nuts',
  'Beef Products': 'beef',
  'Poultry Products': 'poultry',
  'Fats and Oils': 'fats',
  'Pork Products': 'pork',
  'Sausages and Luncheon Meats': 'sausages',
  'Restaurant Foods': 'restaurant',
  'Beverages': 'beverages',
  'Soups, Sauces, and Gravies': 'soups',
  'Spices and Herbs': 'spices',
  'Lamb, Veal, and Game Products': 'game',
  'Sweets': 'sweets',
  'Baked Products': 'baked',
  'Breakfast Cereals': 'cereals',
  'Meals, Entrees, and Side Dishes': 'meals',
  'Snacks': 'snacks',
  'Baby Foods': 'baby',
  'American Indian/Alaska Native Foods': 'native',
}

/** A catalogue category in the reader's language; names we do not know (other sources) stay as they are. */
export const catLabel = (t: T, c: string) => (CAT_KEY[c] ? t(`foods.cat.${CAT_KEY[c]}` as MessageKey) : c)
