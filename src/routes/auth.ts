import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  getUserById,
  loginUser,
  signupUser,
  toPublicUser,
  updateUserProfile,
  verifyUserToken,
} from '../services/auth.js';
import type { User } from '../types.js';

export interface AuthedRequest extends Request {
  user?: User;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  const rawToken = header?.startsWith('Bearer ') ? header.slice(7).trim() : queryToken;

  if (!rawToken) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing Bearer token.' });
    return;
  }

  const userId = verifyUserToken(rawToken);
  if (!userId) {
    res.status(401).json({ error: 'INVALID_TOKEN', message: 'Invalid or expired token.' });
    return;
  }

  const user = getUserById(userId);
  if (!user) {
    res.status(401).json({ error: 'USER_NOT_FOUND', message: 'User no longer exists.' });
    return;
  }

  req.user = user;
  next();
}

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
  name: z.string().min(1),
  city: z.string().optional(),
  address: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().optional(),
});

authRouter.post('/signup', (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  try {
    const result = signupUser(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    const msg = (err as Error).message;
    if (msg === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'Email is already registered.' });
      return;
    }
    res.status(500).json({ error: 'SIGNUP_FAILED', message: msg });
  }
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  try {
    const result = loginUser(parsed.data.email, parsed.data.password);
    res.json(result);
  } catch {
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
  }
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: toPublicUser(req.user!) });
});

const updateProfileSchema = z.object({
  name: z.string().min(1).optional(),
  city: z.string().optional(),
  address: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().optional(),
});

authRouter.patch('/profile', requireAuth, (req: AuthedRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const user = updateUserProfile(req.user!.id, parsed.data);
  res.json({ user });
});
