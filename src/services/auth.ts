import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { CITY_DEFAULT_COORDS, getDb } from '../db/database.js';
import { normalizeAllergens } from './guardrails.js';
import type { Diet, PublicUser, User } from '../types.js';

const JWT_SECRET = process.env.JWT_SECRET || 'twiggy-genie-dev-secret-change-in-prod';

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  budget: number;
  is_eval: number;
  created_at: string;
}

function rowToUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    password_hash: row.password_hash,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: JSON.parse(row.allergens_json || '[]'),
    budget: row.budget,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
  };
}

export function toPublicUser(user: User): PublicUser {
  const { password_hash: _, ...pub } = user;
  return pub;
}

export function signUserToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyUserToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { sub?: string };
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

export function getUserById(userId: string): User | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

export function signupUser(input: {
  email: string;
  password: string;
  name: string;
  city?: string;
  address?: string;
  diet?: Diet;
  allergens?: string[];
  budget?: number;
}): { user: PublicUser; token: string } {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(input.email.toLowerCase());
  if (existing) {
    throw new Error('EMAIL_EXISTS');
  }

  const city = input.city && CITY_DEFAULT_COORDS[input.city] ? input.city : 'Bengaluru';
  const coords = CITY_DEFAULT_COORDS[city];
  const id = 'user_' + crypto.randomBytes(8).toString('hex');
  const passwordHash = bcrypt.hashSync(input.password, 8);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, city, address, lat, lng, diet, allergens_json, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    input.email.toLowerCase().trim(),
    input.name.trim(),
    passwordHash,
    city,
    input.address?.trim() || coords.address,
    coords.lat,
    coords.lng,
    input.diet || 'veg',
    JSON.stringify(normalizeAllergens(input.allergens)),
    input.budget ?? 500,
    now
  );

  const user = getUserById(id)!;
  return { user: toPublicUser(user), token: signUserToken(id) };
}

export function loginUser(email: string, password: string): { user: PublicUser; token: string } {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim()) as
    | UserRow
    | undefined;
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    throw new Error('INVALID_CREDENTIALS');
  }
  const user = rowToUser(row);
  return { user: toPublicUser(user), token: signUserToken(user.id) };
}

export function createEvalUserAndToken(profile: {
  diet: Diet;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  lat?: number;
  lng?: number;
}): { user: PublicUser; token: string } {
  const db = getDb();
  const city = profile.city && CITY_DEFAULT_COORDS[profile.city] ? profile.city : 'Bengaluru';
  const coords = CITY_DEFAULT_COORDS[city];
  const id = 'eval_' + crypto.randomBytes(8).toString('hex');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, city, address, lat, lng, diet, allergens_json, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    `${id}@eval.twiggy.local`,
    `Eval User (${profile.diet})`,
    'eval-no-password',
    city,
    profile.address || coords.address,
    profile.lat ?? coords.lat,
    profile.lng ?? coords.lng,
    profile.diet,
    JSON.stringify(normalizeAllergens(profile.allergens)),
    profile.budget ?? 500,
    now
  );

  const user = getUserById(id)!;
  return { user: toPublicUser(user), token: signUserToken(id) };
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    city?: string;
    address?: string;
    diet?: Diet;
    allergens?: string[];
    budget?: number;
  }
): PublicUser {
  const db = getDb();
  const existing = getUserById(userId);
  if (!existing) throw new Error('USER_NOT_FOUND');

  const city = updates.city && CITY_DEFAULT_COORDS[updates.city] ? updates.city : existing.city;
  const coords = updates.city && CITY_DEFAULT_COORDS[updates.city]
    ? CITY_DEFAULT_COORDS[updates.city]
    : { lat: existing.lat, lng: existing.lng, address: existing.address };

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
    WHERE id = ?
  `).run(
    updates.name?.trim() || existing.name,
    city,
    updates.address?.trim() || (updates.city && updates.city !== existing.city ? coords.address : existing.address),
    coords.lat,
    coords.lng,
    updates.diet || existing.diet,
    JSON.stringify(
      updates.allergens !== undefined ? normalizeAllergens(updates.allergens) : existing.allergens
    ),
    updates.budget ?? existing.budget,
    userId
  );

  return toPublicUser(getUserById(userId)!);
}
