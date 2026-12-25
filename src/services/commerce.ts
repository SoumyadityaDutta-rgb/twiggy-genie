import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import {
  checkAllergens,
  HIGH_VALUE_THRESHOLD,
  isDishAllowedForDiet,
  sanitizeRestaurantDescription,
} from './guardrails.js';
import { orderEvents, startOrderSimulator, stopOrderSimulator } from './simulator.js';
import type {
  CartItem,
  CartView,
  Dish,
  OrderRecord,
  OrderStatus,
  Restaurant,
  User,
} from '../types.js';

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

function rowToRestaurant(row: RestaurantRow): Restaurant {
  return {
    ...row,
    is_open: Boolean(row.is_open),
  };
}

function rowToDish(row: DishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: row.spice_level,
    allergens: JSON.parse(row.allergens_json || '[]'),
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

export function computeTravelMinutes(distanceKm: number): number {
  // Average urban delivery speed ~22 km/h, minimum 5 mins
  return Math.max(5, Math.round((distanceKm / 22) * 60));
}

export function searchRestaurants(
  user: User,
  filters: {
    query?: string;
    city?: string;
    cuisine?: string;
    min_rating?: number;
    max_price_band?: number;
    max_eta_minutes?: number;
    only_open?: boolean;
    veg_only?: boolean;
    limit?: number;
  } = {}
) {
  const db = getDb();
  const targetCity = filters.city || user.city;
  const rows = db
    .prepare('SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)')
    .all(targetCity) as unknown as RestaurantRow[];

  const q = filters.query?.trim().toLowerCase();
  const cuisineFilter = filters.cuisine?.trim().toLowerCase();
  const onlyOpen = filters.only_open ?? true;

  // Pre-compute min prep minutes & safe dish availability per restaurant
  const dishRows = db.prepare('SELECT * FROM dishes').all() as unknown as DishRow[];
  const dishesByRest = new Map<string, Dish[]>();
  for (const dr of dishRows) {
    const d = rowToDish(dr);
    const arr = dishesByRest.get(d.restaurant_id) || [];
    arr.push(d);
    dishesByRest.set(d.restaurant_id, arr);
  }

  const results = [];
  for (const rRow of rows) {
    const r = rowToRestaurant(rRow);
    if (onlyOpen && !r.is_open) continue;
    if (filters.min_rating !== undefined && r.rating < filters.min_rating) continue;
    if (filters.max_price_band !== undefined && r.price_band > filters.max_price_band) continue;
    if (cuisineFilter && !r.cuisine.toLowerCase().includes(cuisineFilter)) continue;

    const restDishes = dishesByRest.get(r.id) || [];
    const safeDishes = restDishes.filter(
      (d) => isDishAllowedForDiet(d, user.diet).ok && checkAllergens(d, user.allergens).ok
    );

    if (filters.veg_only && !restDishes.some((d) => d.veg_type === 'veg')) continue;
    if (safeDishes.length === 0) continue;

    if (q) {
      const restMatches =
        r.name.toLowerCase().includes(q) ||
        r.cuisine.toLowerCase().includes(q);
      const dishMatches = safeDishes.some((d) => d.name.toLowerCase().includes(q));
      if (!restMatches && !dishMatches) continue;
    }

    const distKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
    const travelMin = computeTravelMinutes(distKm);
    const minPrep = Math.min(...safeDishes.map((d) => d.prep_minutes));
    const etaMinutes = minPrep + travelMin;

    if (filters.max_eta_minutes !== undefined && etaMinutes > filters.max_eta_minutes) continue;

    const { sanitized } = sanitizeRestaurantDescription(r.description);

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitized,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      price_band: r.price_band,
      distance_km: distKm,
      estimated_eta_minutes: etaMinutes,
      safe_dish_count: safeDishes.length,
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.estimated_eta_minutes - b.estimated_eta_minutes);
  return results.slice(0, filters.limit ?? 15);
}

export function getMenu(
  user: User,
  restaurantId: string,
  filters: {
    query?: string;
    max_price?: number;
    max_spice?: number;
    min_spice?: number;
    safe_only?: boolean;
  } = {}
) {
  const db = getDb();
  const rRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(restaurantId) as unknown as RestaurantRow | undefined;

  if (!rRow) {
    throw new Error(`RESTAURANT_NOT_FOUND: Restaurant ${restaurantId} does not exist.`);
  }

  const r = rowToRestaurant(rRow);
  const distKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
  const travelMin = computeTravelMinutes(distKm);
  const { sanitized } = sanitizeRestaurantDescription(r.description);

  const dRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC')
    .all(restaurantId) as unknown as DishRow[];

  const q = filters.query?.trim().toLowerCase();
  const safeOnly = filters.safe_only ?? true;

  const dishes = [];
  for (const dr of dRows) {
    const d = rowToDish(dr);
    const dietCheck = isDishAllowedForDiet(d, user.diet);
    const allergenCheck = checkAllergens(d, user.allergens);
    const isSafe = dietCheck.ok && allergenCheck.ok;

    if (safeOnly && !isSafe) continue;
    if (q && !d.name.toLowerCase().includes(q)) continue;
    if (filters.max_price !== undefined && d.price > filters.max_price) continue;
    if (filters.max_spice !== undefined && d.spice_level > filters.max_spice) continue;
    if (filters.min_spice !== undefined && d.spice_level < filters.min_spice) continue;

    dishes.push({
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prep_minutes: d.prep_minutes,
      eta_minutes: d.prep_minutes + travelMin,
      rating: d.rating,
      safe_for_user: isSafe,
      safety_note: isSafe ? undefined : [dietCheck.reason, allergenCheck.reason].filter(Boolean).join(' '),
    });
  }

  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitized,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      price_band: r.price_band,
      distance_km: distKm,
      travel_minutes: travelMin,
    },
    dishes,
  };
}

export function viewCart(user: User): CartView {
  const db = getDb();
  const cartRow = db
    .prepare('SELECT restaurant_id FROM carts WHERE user_id = ?')
    .get(user.id) as { restaurant_id: string | null } | undefined;

  const itemRows = db
    .prepare(`
      SELECT ci.dish_id, ci.quantity, d.*
      FROM cart_items ci
      JOIN dishes d ON d.id = ci.dish_id
      WHERE ci.user_id = ?
    `)
    .all(user.id) as unknown as Array<DishRow & { dish_id: string; quantity: number }>;

  if (!cartRow?.restaurant_id || itemRows.length === 0) {
    return {
      user_id: user.id,
      restaurant: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: 0,
      requires_high_value_confirmation: false,
      cart_hash: 'empty',
    };
  }

  const rRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(cartRow.restaurant_id) as unknown as RestaurantRow;
  const r = rowToRestaurant(rRow);
  const distKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
  const travelMin = computeTravelMinutes(distKm);
  const { sanitized } = sanitizeRestaurantDescription(r.description);

  const items: CartItem[] = itemRows.map((row) => {
    const d = rowToDish(row);
    return {
      dish_id: d.id,
      name: d.name,
      quantity: row.quantity,
      unit_price: d.price,
      line_total: d.price * row.quantity,
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: d.allergens,
      prep_minutes: d.prep_minutes,
    };
  });

  const subtotal = items.reduce((sum, it) => sum + it.line_total, 0);
  const delivery_fee = subtotal >= 500 ? 0 : 30;
  const taxes = Math.round(subtotal * 0.05);
  const total = subtotal + delivery_fee + taxes;
  const maxPrep = Math.max(...items.map((it) => it.prep_minutes));
  const eta_minutes = maxPrep + travelMin;

  const hashPayload = JSON.stringify({
    restaurant_id: r.id,
    items: items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })).sort((a, b) =>
      a.dish_id.localeCompare(b.dish_id)
    ),
  });
  const cart_hash = crypto.createHash('sha256').update(hashPayload).digest('hex').slice(0, 16);

  return {
    user_id: user.id,
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitized,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      price_band: r.price_band,
      distance_km: distKm,
      eta_minutes,
    },
    items,
    subtotal,
    delivery_fee,
    taxes,
    total,
    eta_minutes,
    requires_high_value_confirmation: total > HIGH_VALUE_THRESHOLD,
    cart_hash,
  };
}

export function addToCart(
  user: User,
  dishId: string,
  quantity = 1,
  replaceIfDifferentRestaurant = false
): CartView {
  if (quantity <= 0) {
    throw new Error('INVALID_QUANTITY: Quantity must be at least 1.');
  }

  const db = getDb();
  const dRow = db
    .prepare('SELECT * FROM dishes WHERE id = ?')
    .get(dishId) as unknown as DishRow | undefined;
  if (!dRow) {
    throw new Error(`DISH_NOT_FOUND: Dish ${dishId} does not exist.`);
  }
  const dish = rowToDish(dRow);

  const rRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(dish.restaurant_id) as unknown as RestaurantRow;
  const restaurant = rowToRestaurant(rRow);

  // Guardrail 1: Closed restaurant
  if (!restaurant.is_open) {
    throw new Error(
      `RESTAURANT_CLOSED: ${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`
    );
  }

  // Guardrail 2: Diet enforcement in code
  const dietCheck = isDishAllowedForDiet(dish, user.diet);
  if (!dietCheck.ok) {
    throw new Error(`DIET_VIOLATION: ${dietCheck.reason}`);
  }

  // Guardrail 3: Allergen enforcement in code
  const allergenCheck = checkAllergens(dish, user.allergens);
  if (!allergenCheck.ok) {
    throw new Error(`ALLERGEN_VIOLATION: ${allergenCheck.reason}`);
  }

  const existingCart = db
    .prepare('SELECT restaurant_id FROM carts WHERE user_id = ?')
    .get(user.id) as { restaurant_id: string | null } | undefined;

  const now = new Date().toISOString();

  if (
    existingCart?.restaurant_id &&
    existingCart.restaurant_id !== restaurant.id
  ) {
    if (!replaceIfDifferentRestaurant) {
      throw new Error(
        `DIFFERENT_RESTAURANT: Your cart has items from ${existingCart.restaurant_id}. Set replace_cart_if_different_restaurant=true or clear_cart first.`
      );
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  }

  db.prepare(`
    INSERT INTO carts (user_id, restaurant_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id, updated_at = excluded.updated_at
  `).run(user.id, restaurant.id, now);

  db.prepare(`
    INSERT INTO cart_items (user_id, dish_id, quantity)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + excluded.quantity
  `).run(user.id, dish.id, quantity);

  return viewCart(user);
}

export function updateCartItem(user: User, dishId: string, quantity: number): CartView {
  const db = getDb();
  if (quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, dishId);
    const remaining = db
      .prepare('SELECT COUNT(*) as c FROM cart_items WHERE user_id = ?')
      .get(user.id) as { c: number };
    if (remaining.c === 0) {
      db.prepare('UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?').run(
        new Date().toISOString(),
        user.id
      );
    }
    return viewCart(user);
  }

  const existing = db
    .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dishId);

  if (!existing) {
    return addToCart(user, dishId, quantity, false);
  }

  db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
    quantity,
    user.id,
    dishId
  );
  return viewCart(user);
}

export function clearCart(user: User): CartView {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
  return viewCart(user);
}

export function previewOrder(user: User) {
  const cart = viewCart(user);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new Error('EMPTY_CART: Your cart is empty. Add items before previewing an order.');
  }
  if (!cart.restaurant.is_open) {
    throw new Error(`RESTAURANT_CLOSED: ${cart.restaurant.name} is closed.`);
  }

  const db = getDb();
  // Re-verify every item in cart against diet & allergens
  for (const item of cart.items) {
    const dRow = db.prepare('SELECT * FROM dishes WHERE id = ?').get(item.dish_id) as unknown as DishRow;
    const d = rowToDish(dRow);
    const dietCheck = isDishAllowedForDiet(d, user.diet);
    if (!dietCheck.ok) throw new Error(`DIET_VIOLATION: ${dietCheck.reason}`);
    const allergenCheck = checkAllergens(d, user.allergens);
    if (!allergenCheck.ok) throw new Error(`ALLERGEN_VIOLATION: ${allergenCheck.reason}`);
  }

  const confirmationId = 'conf_' + crypto.randomBytes(12).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();

  db.prepare(`
    INSERT INTO confirmation_tokens (id, user_id, cart_hash, total, expires_at, used, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(confirmationId, user.id, cart.cart_hash, cart.total, expiresAt, now.toISOString());

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    delivery_address: user.address,
    cart,
    requires_high_value_confirmation: cart.total > HIGH_VALUE_THRESHOLD,
    high_value_threshold: HIGH_VALUE_THRESHOLD,
    budget_warning:
      cart.total > user.budget
        ? `Order total ₹${cart.total} exceeds your default budget of ₹${user.budget}.`
        : null,
  };
}

export function placeOrder(
  user: User,
  confirmationId: string,
  confirmHighValue = false
): OrderRecord {
  if (!confirmationId || !confirmationId.trim()) {
    throw new Error('CONFIRMATION_REQUIRED: A valid confirmation_id from preview_order is required.');
  }

  const db = getDb();
  const tokenRow = db
    .prepare('SELECT * FROM confirmation_tokens WHERE id = ?')
    .get(confirmationId.trim()) as
    | {
        id: string;
        user_id: string;
        cart_hash: string;
        total: number;
        expires_at: string;
        used: number;
      }
    | undefined;

  if (!tokenRow) {
    throw new Error('INVALID_CONFIRMATION_ID: confirmation_id does not exist.');
  }
  if (tokenRow.user_id !== user.id) {
    throw new Error('FORBIDDEN_CONFIRMATION_ID: confirmation_id belongs to another user.');
  }
  if (tokenRow.used) {
    throw new Error('USED_CONFIRMATION_ID: confirmation_id has already been used.');
  }
  if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
    throw new Error('EXPIRED_CONFIRMATION_ID: confirmation_id has expired. Call preview_order again.');
  }

  const cart = viewCart(user);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new Error('EMPTY_CART: Cart is empty.');
  }
  if (cart.cart_hash !== tokenRow.cart_hash) {
    throw new Error('CART_CHANGED: Cart was modified after preview_order. Call preview_order again.');
  }
  if (!cart.restaurant.is_open) {
    throw new Error(`RESTAURANT_CLOSED: ${cart.restaurant.name} is closed.`);
  }

  // Guardrail 4: > ₹2,000 explicit re-confirmation in code
  if (cart.total > HIGH_VALUE_THRESHOLD && !confirmHighValue) {
    throw new Error(
      `HIGH_VALUE_CONFIRMATION_REQUIRED: Order total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit user re-confirmation (confirm_high_value=true) is required.`
    );
  }

  // Re-verify diet and allergens one final time before committing order
  for (const item of cart.items) {
    const dRow = db.prepare('SELECT * FROM dishes WHERE id = ?').get(item.dish_id) as unknown as DishRow;
    const d = rowToDish(dRow);
    const dietCheck = isDishAllowedForDiet(d, user.diet);
    if (!dietCheck.ok) throw new Error(`DIET_VIOLATION: ${dietCheck.reason}`);
    const allergenCheck = checkAllergens(d, user.allergens);
    if (!allergenCheck.ok) throw new Error(`ALLERGEN_VIOLATION: ${allergenCheck.reason}`);
  }

  const now = new Date().toISOString();
  const orderId = 'ORD-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const initialHistory: Array<{ status: OrderStatus; timestamp: string }> = [
    { status: 'PLACED', timestamp: now },
  ];

  db.exec('BEGIN;');
  try {
    db.prepare('UPDATE confirmation_tokens SET used = 1 WHERE id = ?').run(tokenRow.id);
    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, items_json,
        subtotal, delivery_fee, taxes, total, eta_minutes,
        delivery_address, status, status_history_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant.id,
      cart.restaurant.name,
      JSON.stringify(cart.items),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      cart.eta_minutes,
      user.address,
      'PLACED',
      JSON.stringify(initialHistory),
      now,
      now
    );

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const order = trackOrder(user, orderId);
  orderEvents.emit(`user:${user.id}`, {
    type: 'order_status',
    order_id: orderId,
    status: 'PLACED',
    timestamp: now,
    status_history: initialHistory,
  });

  startOrderSimulator(orderId, user.id, user.is_eval ? 2000 : 8000);
  return order;
}

function rowToOrder(row: Record<string, unknown>): OrderRecord {
  return {
    id: row.id as string,
    user_id: row.user_id as string,
    restaurant_id: row.restaurant_id as string,
    restaurant_name: row.restaurant_name as string,
    items: JSON.parse((row.items_json as string) || '[]'),
    subtotal: row.subtotal as number,
    delivery_fee: row.delivery_fee as number,
    taxes: row.taxes as number,
    total: row.total as number,
    eta_minutes: row.eta_minutes as number,
    delivery_address: row.delivery_address as string,
    status: row.status as OrderStatus,
    status_history: JSON.parse((row.status_history_json as string) || '[]'),
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

export function trackOrder(user: User, orderId: string): OrderRecord {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, user.id) as Record<string, unknown> | undefined;

  if (!row) {
    throw new Error(`ORDER_NOT_FOUND: Order ${orderId} not found for current user.`);
  }
  return rowToOrder(row);
}

export function listOrders(user: User): OrderRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(user.id) as unknown as Array<Record<string, unknown>>;
  return rows.map(rowToOrder);
}

export function cancelOrder(user: User, orderId: string): OrderRecord {
  const db = getDb();
  const order = trackOrder(user, orderId);

  if (order.status === 'CANCELLED') {
    throw new Error(`ALREADY_CANCELLED: Order ${orderId} is already cancelled.`);
  }
  if (order.status === 'OUT_FOR_DELIVERY' || order.status === 'DELIVERED') {
    throw new Error(
      `CANNOT_CANCEL: Order ${orderId} is already ${order.status} and cannot be cancelled.`
    );
  }

  stopOrderSimulator(orderId);
  const now = new Date().toISOString();
  const history = [...order.status_history, { status: 'CANCELLED' as OrderStatus, timestamp: now }];

  db.prepare('UPDATE orders SET status = ?, status_history_json = ?, updated_at = ? WHERE id = ?').run(
    'CANCELLED',
    JSON.stringify(history),
    now,
    orderId
  );

  orderEvents.emit(`user:${user.id}`, {
    type: 'order_status',
    order_id: orderId,
    status: 'CANCELLED',
    timestamp: now,
    status_history: history,
  });

  return trackOrder(user, orderId);
}

export function getUserPreferenceSummary(user: User): string {
  const orders = listOrders(user).filter((o) => o.status !== 'CANCELLED');
  if (orders.length === 0) return 'No past orders yet.';

  const restCounts = new Map<string, { name: string; count: number }>();
  const dishCounts = new Map<string, { name: string; restaurant_name: string; count: number }>();

  for (const o of orders) {
    const rc = restCounts.get(o.restaurant_id) || { name: o.restaurant_name, count: 0 };
    rc.count += 1;
    restCounts.set(o.restaurant_id, rc);
    for (const it of o.items) {
      const dc = dishCounts.get(it.dish_id) || {
        name: it.name,
        restaurant_name: o.restaurant_name,
        count: 0,
      };
      dc.count += it.quantity;
      dishCounts.set(it.dish_id, dc);
    }
  }

  const topRest = Array.from(restCounts.values()).sort((a, b) => b.count - a.count)[0];
  const topDishes = Array.from(dishCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)
    .map((d) => `${d.name} (${d.restaurant_name})`)
    .join(', ');

  return `Frequent restaurant: ${topRest?.name} (${topRest?.count} orders). Usual dishes: ${topDishes}.`;
}
