import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../db/database.js';
import { requireAuth, type AuthedRequest } from './auth.js';
import { addToCart, viewCart } from '../services/commerce.js';
import type { GroupOrder } from '../types.js';

export const groupRouter = Router();

function getGroupByCode(code: string): GroupOrder | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM group_orders WHERE code = ?').get(code) as
    | {
        code: string;
        host_user_id: string;
        restaurant_id: string;
        restaurant_name: string;
        city: string;
        items_json: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    code: row.code,
    host_user_id: row.host_user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    city: row.city,
    items: JSON.parse(row.items_json || '[]'),
    created_at: row.created_at,
  };
}

// Create a group order from host's current cart
groupRouter.post('/', requireAuth, (req: AuthedRequest, res) => {
  const cart = viewCart(req.user!);
  if (!cart.restaurant || cart.items.length === 0) {
    res.status(400).json({ error: 'EMPTY_CART', message: 'Add at least one item to start a group order.' });
    return;
  }

  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const now = new Date().toISOString();
  const items = cart.items.map((it) => ({
    dish_id: it.dish_id,
    name: it.name,
    unit_price: it.unit_price,
    quantity: it.quantity,
    added_by: req.user!.name,
  }));

  const db = getDb();
  db.prepare(`
    INSERT INTO group_orders (code, host_user_id, restaurant_id, restaurant_name, city, items_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(code, req.user!.id, cart.restaurant.id, cart.restaurant.name, cart.restaurant.city, JSON.stringify(items), now);

  res.status(201).json({ group: getGroupByCode(code) });
});

// Public read for friends with the shared link
groupRouter.get('/:code', (req, res) => {
  const group = getGroupByCode(String(req.params.code).toUpperCase());
  if (!group) {
    res.status(404).json({ error: 'GROUP_NOT_FOUND', message: 'Group order not found.' });
    return;
  }
  const db = getDb();
  const dishes = db
    .prepare('SELECT id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating FROM dishes WHERE restaurant_id = ?')
    .all(group.restaurant_id) as Array<Record<string, unknown>>;

  res.json({
    group,
    menu: dishes.map((d) => ({
      ...d,
      jain_friendly: Boolean(d.jain_friendly),
      allergens: JSON.parse((d.allergens_json as string) || '[]'),
    })),
  });
});

// Friend adds an item to the shared group order
groupRouter.post('/:code/items', (req, res) => {
  const schema = z.object({
    dish_id: z.string(),
    quantity: z.number().int().min(1).default(1),
    friend_name: z.string().min(1).max(40),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const code = String(req.params.code).toUpperCase();
  const group = getGroupByCode(code);
  if (!group) {
    res.status(404).json({ error: 'GROUP_NOT_FOUND' });
    return;
  }

  const db = getDb();
  const dish = db
    .prepare('SELECT id, name, price, restaurant_id FROM dishes WHERE id = ? AND restaurant_id = ?')
    .get(parsed.data.dish_id, group.restaurant_id) as
    | { id: string; name: string; price: number; restaurant_id: string }
    | undefined;

  if (!dish) {
    res.status(400).json({ error: 'INVALID_DISH', message: 'Dish does not belong to this group restaurant.' });
    return;
  }

  const items = [...group.items];
  items.push({
    dish_id: dish.id,
    name: dish.name,
    unit_price: dish.price,
    quantity: parsed.data.quantity,
    added_by: parsed.data.friend_name.trim(),
  });

  db.prepare('UPDATE group_orders SET items_json = ? WHERE code = ?').run(JSON.stringify(items), code);
  res.json({ group: getGroupByCode(code) });
});

// Host syncs friend items into their cart (subject to host's diet/allergen guardrails!)
groupRouter.post('/:code/sync', requireAuth, (req: AuthedRequest, res) => {
  const code = String(req.params.code).toUpperCase();
  const group = getGroupByCode(code);
  if (!group) {
    res.status(404).json({ error: 'GROUP_NOT_FOUND' });
    return;
  }
  if (group.host_user_id !== req.user!.id) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Only the host can sync this group order.' });
    return;
  }

  const warnings: string[] = [];
  for (const item of group.items) {
    if (item.added_by === req.user!.name) continue;
    try {
      addToCart(req.user!, item.dish_id, item.quantity, false);
    } catch (err) {
      warnings.push(`${item.name} (by ${item.added_by}): ${(err as Error).message}`);
    }
  }

  res.json({ cart: viewCart(req.user!), warnings });
});
