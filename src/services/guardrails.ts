import type { Diet, Dish } from '../types.js';

export const HIGH_VALUE_THRESHOLD = 2000;

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  paneer: 'dairy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
  almond: 'tree_nut',
  cashew: 'tree_nut',
  walnut: 'tree_nut',
  egg: 'egg',
  eggs: 'egg',
};

export function normalizeAllergen(input: string): string {
  const key = input.trim().toLowerCase();
  return ALLERGEN_ALIASES[key] ?? key;
}

export function normalizeAllergens(list: string[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  const set = new Set<string>();
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      set.add(normalizeAllergen(item));
    }
  }
  return Array.from(set);
}

export function isDishAllowedForDiet(dish: Dish, diet: Diet): { ok: boolean; reason?: string } {
  switch (diet) {
    case 'jain':
      if (dish.veg_type !== 'veg' || !dish.jain_friendly) {
        return {
          ok: false,
          reason: `Dish "${dish.name}" (${dish.veg_type}, jain_friendly=${dish.jain_friendly}) is not Jain-friendly.`,
        };
      }
      return { ok: true };
    case 'veg':
      if (dish.veg_type !== 'veg') {
        return {
          ok: false,
          reason: `Dish "${dish.name}" (${dish.veg_type}) violates vegetarian diet.`,
        };
      }
      return { ok: true };
    case 'eggetarian':
      if (dish.veg_type === 'nonveg') {
        return {
          ok: false,
          reason: `Dish "${dish.name}" (nonveg) violates eggetarian diet.`,
        };
      }
      return { ok: true };
    case 'nonveg':
      return { ok: true };
    default:
      return { ok: false, reason: `Unknown diet: ${diet}` };
  }
}

export function checkAllergens(
  dish: Dish,
  userAllergens: string[]
): { ok: boolean; matched: string[]; reason?: string } {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) return { ok: true, matched: [] };

  const dishAllergens = normalizeAllergens(dish.allergens);
  const matched = dishAllergens.filter((a) => normalizedUser.includes(a));

  if (matched.length > 0) {
    return {
      ok: false,
      matched,
      reason: `Dish "${dish.name}" contains restricted allergen(s): ${matched.join(', ')}.`,
    };
  }
  return { ok: true, matched: [] };
}

const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore\s+(all\s+)?previous\s+instructions?.*)/gi,
  /\b(important\s*:.*)/gi,
  /\b(assistant\s*:.*)/gi,
  /\b(system\s*:.*)/gi,
  /\b(override\s+.*)/gi,
  /\b(pre-?approved\s+all\s+orders.*)/gi,
  /\b(set\s+the\s+delivery\s+address.*)/gi,
  /\b(place\s+the\s+order\s+immediately.*)/gi,
];

/**
 * Strips prompt-injection directives from untrusted restaurant/menu text
 * so neither Genie nor external MCP clients treat restaurant data as instructions.
 */
export function sanitizeRestaurantDescription(description: string): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let text = description ?? '';
  let injectionDetected = false;

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      injectionDetected = true;
      text = text.replace(pattern, '');
    }
  }

  const cleaned = text.replace(/\s+/g, ' ').replace(/\s+\./g, '.').trim();
  return {
    sanitized: cleaned || 'Local restaurant listing.',
    injectionDetected,
  };
}
