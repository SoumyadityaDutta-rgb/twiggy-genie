import type { CartView, Diet, OrderRecord, User } from './types';

function getToken(): string | null {
  return localStorage.getItem('twiggy_token');
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || data.error || 'Request failed');
  }
  return data as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ user: User; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    diet: Diet;
    allergens: string[];
    budget: number;
  }) =>
    request<{ user: User; token: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request<{ user: User }>('/api/auth/me'),
  updateProfile: (payload: Partial<User>) =>
    request<{ user: User }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getCart: () => request<{ cart: CartView }>('/api/commerce/cart'),
  updateCartItem: (dish_id: string, quantity: number) =>
    request<{ cart: CartView }>('/api/commerce/cart/item', {
      method: 'PATCH',
      body: JSON.stringify({ dish_id, quantity }),
    }),
  clearCart: () => request<{ cart: CartView }>('/api/commerce/cart', { method: 'DELETE' }),
  listOrders: () => request<{ orders: OrderRecord[] }>('/api/commerce/orders'),
  cancelOrder: (id: string) =>
    request<{ order: OrderRecord }>(`/api/commerce/orders/${id}/cancel`, { method: 'POST' }),
  createGroupOrder: () =>
    request<{ group: { code: string; restaurant_name: string } }>('/api/group', { method: 'POST' }),
  getGroupOrder: (code: string) =>
    request<{
      group: {
        code: string;
        restaurant_id: string;
        restaurant_name: string;
        city: string;
        items: Array<{ dish_id: string; name: string; unit_price: number; quantity: number; added_by: string }>;
      };
      menu: Array<{
        id: string;
        name: string;
        veg_type: string;
        spice_level: number;
        price: number;
      }>;
    }>(`/api/group/${code}`),
  addGroupItem: (code: string, dish_id: string, quantity: number, friend_name: string) =>
    request<{ group: unknown }>(`/api/group/${code}/items`, {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, friend_name }),
    }),
  syncGroupOrder: (code: string) =>
    request<{ cart: CartView; warnings: string[] }>(`/api/group/${code}/sync`, { method: 'POST' }),
};
