import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { getDb } from './db/database.js';
import { authRouter } from './routes/auth.js';
import { evalRouter } from './routes/eval.js';
import { commerceRouter } from './routes/commerce.js';
import { agentRouter } from './routes/agent.js';
import { groupRouter } from './routes/group.js';
import { handleMcpRequest } from './mcp/server.js';
import { detectLlmConfig } from './agent/llm.js';

export function createApp() {
  getDb();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const llm = detectLlmConfig();
    res.json({
      ok: true,
      service: 'twiggy-genie',
      llm_configured: Boolean(llm),
      llm_provider: llm?.provider ?? null,
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/eval', evalRouter);
  app.use('/api/commerce', commerceRouter);
  app.use('/api/agent', agentRouter);
  app.use('/api/group', groupRouter);

  // Streamable HTTP MCP Server endpoint
  app.all('/mcp', (req, res) => {
    handleMcpRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: (err as Error).message },
          id: null,
        });
      }
    });
  });

  // Serve built React frontend if present
  const webDist = path.resolve(process.cwd(), 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return app;
}

const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.listen(port, () => {
    console.log(`Twiggy Genie server running on http://localhost:${port}`);
    console.log(`MCP Streamable HTTP endpoint: http://localhost:${port}/mcp`);
  });
}
