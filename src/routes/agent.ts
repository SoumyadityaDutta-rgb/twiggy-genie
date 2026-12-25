import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthedRequest } from './auth.js';
import { runGenieTurn } from '../agent/genie.js';

export const agentRouter = Router();
agentRouter.use(requireAuth);

const chatSchema = z.object({
  message: z.string().min(1),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      })
    )
    .default([]),
});

// Streaming SSE chat endpoint for Genie Web UI
agentRouter.post('/chat', async (req: AuthedRequest, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runGenieTurn(req.user!, parsed.data.history, parsed.data.message, (ev) => {
      sendEvent(ev.type, ev.data);
    });
  } catch (err) {
    sendEvent('error', { message: (err as Error).message });
  } finally {
    res.end();
  }
});
