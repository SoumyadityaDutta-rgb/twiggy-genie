import { Router } from 'express';
import { z } from 'zod';
import { createEvalUserAndToken } from '../services/auth.js';

export const evalRouter = Router();

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().default(500),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

/**
 * Required automated test contract:
 * POST /api/eval/token -> creates a fresh user with the given profile and returns { token, user }
 */
evalRouter.post('/token', (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const { token, user } = createEvalUserAndToken(parsed.data);
  res.status(201).json({ token, user });
});
