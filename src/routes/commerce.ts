import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthedRequest } from './auth.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  listOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from '../services/commerce.js';
import { orderEvents } from '../services/simulator.js';

export const commerceRouter = Router();

commerceRouter.use(requireAuth);

commerceRouter.get('/restaurants', (req: AuthedRequest, res) => {
  const q = req.query;
  const results = searchRestaurants(req.user!, {
    query: typeof q.query === 'string' ? q.query : undefined,
    city: typeof q.city === 'string' ? q.city : undefined,
    cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
    min_rating: q.min_rating ? Number(q.min_rating) : undefined,
    max_price_band: q.max_price_band ? Number(q.max_price_band) : undefined,
    max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
    only_open: q.only_open !== undefined ? q.only_open === 'true' : true,
    veg_only: q.veg_only === 'true',
    limit: q.limit ? Number(q.limit) : 20,
  });
  res.json({ restaurants: results });
});

commerceRouter.get('/restaurants/:id/menu', (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const menu = getMenu(req.user!, String(req.params.id), {
      query: typeof q.query === 'string' ? q.query : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      safe_only: q.safe_only !== undefined ? q.safe_only === 'true' : true,
    });
    res.json(menu);
  } catch (err) {
    res.status(404).json({ error: 'NOT_FOUND', message: (err as Error).message });
  }
});

commerceRouter.get('/cart', (req: AuthedRequest, res) => {
  res.json({ cart: viewCart(req.user!) });
});

const addCartSchema = z.object({
  dish_id: z.string(),
  quantity: z.number().int().min(1).default(1),
  replace_cart_if_different_restaurant: z.boolean().optional(),
});

commerceRouter.post('/cart/add', (req: AuthedRequest, res) => {
  const parsed = addCartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  try {
    const cart = addToCart(
      req.user!,
      parsed.data.dish_id,
      parsed.data.quantity,
      parsed.data.replace_cart_if_different_restaurant
    );
    res.json({ cart });
  } catch (err) {
    res.status(400).json({ error: 'CART_ERROR', message: (err as Error).message });
  }
});

commerceRouter.patch('/cart/item', (req: AuthedRequest, res) => {
  const schema = z.object({ dish_id: z.string(), quantity: z.number().int().min(0) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  try {
    const cart = updateCartItem(req.user!, parsed.data.dish_id, parsed.data.quantity);
    res.json({ cart });
  } catch (err) {
    res.status(400).json({ error: 'CART_ERROR', message: (err as Error).message });
  }
});

commerceRouter.delete('/cart', (req: AuthedRequest, res) => {
  res.json({ cart: clearCart(req.user!) });
});

commerceRouter.post('/orders/preview', (req: AuthedRequest, res) => {
  try {
    const preview = previewOrder(req.user!);
    res.json(preview);
  } catch (err) {
    res.status(400).json({ error: 'PREVIEW_ERROR', message: (err as Error).message });
  }
});

commerceRouter.post('/orders', (req: AuthedRequest, res) => {
  const schema = z.object({
    confirmation_id: z.string(),
    confirm_high_value: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  try {
    const order = placeOrder(req.user!, parsed.data.confirmation_id, parsed.data.confirm_high_value);
    res.status(201).json({ order });
  } catch (err) {
    res.status(400).json({ error: 'ORDER_ERROR', message: (err as Error).message });
  }
});

commerceRouter.get('/orders', (req: AuthedRequest, res) => {
  res.json({ orders: listOrders(req.user!) });
});

commerceRouter.get('/orders/:id', (req: AuthedRequest, res) => {
  try {
    res.json({ order: trackOrder(req.user!, String(req.params.id)) });
  } catch (err) {
    res.status(404).json({ error: 'ORDER_NOT_FOUND', message: (err as Error).message });
  }
});

commerceRouter.post('/orders/:id/cancel', (req: AuthedRequest, res) => {
  try {
    res.json({ order: cancelOrder(req.user!, String(req.params.id)) });
  } catch (err) {
    res.status(400).json({ error: 'CANCEL_ERROR', message: (err as Error).message });
  }
});

// G3: Live order tracking via SSE
commerceRouter.get('/events', (req: AuthedRequest, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const channel = `user:${req.user!.id}`;
  const listener = (payload: unknown) => {
    res.write(`event: order_status\ndata: ${JSON.stringify(payload)}\n\n`);
  };
  orderEvents.on(channel, listener);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    orderEvents.off(channel, listener);
  });
});
