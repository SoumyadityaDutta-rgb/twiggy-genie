# Twiggy Genie — AI Food Ordering over MCP

Order food from any AI assistant (Claude Desktop, Cursor, MCP Inspector) or Twiggy's own **Genie** web agent over **Streamable HTTP MCP**.

## Features Implemented

### Core (M1–M6)
- **M1 Auth & Profile:** Signup/login (`POST /api/auth/signup`, `POST /api/auth/login`), profile editor (city, address, diet: `veg | jain | eggetarian | nonveg`, allergens, default budget), strict per-user isolation.
- **M2 Commerce API:** Seeded with all **120 restaurants** and **3,000 dishes** (`R001`–`R120`, `D0001`–`D3000`), filter search, ETA (`prep_minutes + travel_minutes`), closed-restaurant blocking, and simulated order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **M3 Streamable HTTP MCP Server (`/mcp`):** Exposes `search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, `clear_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `get_order_history` with Zod schemas and per-user bearer auth.
- **M4 Genie Web Agent:** Streaming chat over the exact same MCP tools, multi-turn cart edits, clarifying questions on ambiguous requests, always previews and waits for `"yes"` before placing an order.
- **M5 Code-Level Guardrails:** Deterministic diet & allergen blocking, closed-restaurant blocking, `> ₹2,000` explicit re-confirmation, single-use cart-bound `confirmation_id`, and prompt-injection sanitization on restaurant descriptions.
- **M6 Evals:** Reproducible end-to-end eval harness (`evals/run_evals.ts`) covering all 40 sample intents.

### Good-to-Have & Bonus (G1–G3 + Live Bonus)
- **G1:** Streaming replies with collapsible MCP tool-call trace.
- **G2:** Past-order preference memory (`get_order_history`).
- **G3:** Live order status updates pushed into chat via SSE (`/api/commerce/events`).
- **Bonus (Live):** Hinglish support, Voice Input & Read-Aloud (Web Speech API), Time-of-day & weather-aware suggestions, and Shareable Group Orders (`?group=CODE`).

---

## Quick Start

```bash
# 1. Install dependencies
npm install
npm --prefix web install

# 2. Configure environment (add at least one LLM key for Genie chat & M6 evals)
cp .env.example .env

# 3. Build backend + frontend
npm run build

# 4. Start server (API + /mcp + Web UI on http://localhost:3000)
npm start
```

Demo account pre-seeded for instant web login: `demo@twiggy.in` / `twiggy123`.

---

## Automated Test & MCP Contract

### 1. Getting a Test Bearer Token
```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token": "<jwt>", "user": {...}}`. Use `Authorization: Bearer <token>` on `/mcp`.

### 2. Connecting from an MCP Client
- **Transport:** Streamable HTTP
- **URL:** `http://localhost:3000/mcp`
- **Header:** `Authorization: Bearer <token>`

### 3. Running Unit & Integration Tests
```bash
npm test
```

### 4. Running M6 End-to-End Evals
Set `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `LLM_BASE_URL` + `LLM_API_KEY` + `LLM_MODEL` in `.env`, then run:
```bash
npm run eval
```
*(Optional: set `EVAL_LIMIT=25` to run a 25-intent subset.)*

### Latest M6 Eval Results (`qwen3.5-397b` via Adaption Labs, `EVAL_LIMIT=25`)
| Metric | Value |
| --- | --- |
| Total Intents | 25 |
| Task Success | 25 / 25 (100.0%) |
| Constraint Violations | 0 |
| Avg Tool Calls | 2.96 |
| Avg Latency | 9,968 ms |
| Total Est. Cost | \$0.06058 |

> **Iteration Note:** Our initial 40-intent run passed 16/16 intents before hitting an upstream `429 Rate limit exceeded` error on intent #17. Adding exponential-backoff retries on HTTP 429/503 in `src/agent/llm.ts` and a 1.5s inter-case delay in `evals/run_evals.ts` resolved the rate-limit failure and achieved 25/25 (100.0%) with 0 constraint violations.
