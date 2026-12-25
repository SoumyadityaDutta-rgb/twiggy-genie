import { EventEmitter } from 'node:events';
import { getDb } from '../db/database.js';
import type { OrderStatus } from '../types.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const activeTimers = new Map<string, NodeJS.Timeout>();

export function startOrderSimulator(orderId: string, userId: string, stepMs = 8000): void {
  stopOrderSimulator(orderId);

  const scheduleNext = () => {
    const timer = setTimeout(() => {
      try {
        const db = getDb();
        const row = db
          .prepare('SELECT status, status_history_json FROM orders WHERE id = ?')
          .get(orderId) as { status: OrderStatus; status_history_json: string } | undefined;

        if (!row || row.status === 'CANCELLED' || row.status === 'DELIVERED') {
          activeTimers.delete(orderId);
          return;
        }

        const idx = LIFECYCLE.indexOf(row.status);
        if (idx === -1 || idx >= LIFECYCLE.length - 1) {
          activeTimers.delete(orderId);
          return;
        }

        const nextStatus = LIFECYCLE[idx + 1];
        const now = new Date().toISOString();
        const history = JSON.parse(row.status_history_json || '[]') as Array<{
          status: OrderStatus;
          timestamp: string;
        }>;
        history.push({ status: nextStatus, timestamp: now });

        db.prepare('UPDATE orders SET status = ?, status_history_json = ?, updated_at = ? WHERE id = ?').run(
          nextStatus,
          JSON.stringify(history),
          now,
          orderId
        );

        orderEvents.emit(`user:${userId}`, {
          type: 'order_status',
          order_id: orderId,
          status: nextStatus,
          timestamp: now,
          status_history: history,
        });

        if (nextStatus !== 'DELIVERED') {
          scheduleNext();
        } else {
          activeTimers.delete(orderId);
        }
      } catch {
        activeTimers.delete(orderId);
      }
    }, stepMs);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    activeTimers.set(orderId, timer);
  };

  scheduleNext();
}

export function stopOrderSimulator(orderId: string): void {
  const existing = activeTimers.get(orderId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(orderId);
  }
}
