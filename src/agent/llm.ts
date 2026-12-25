export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
}

export interface LlmResponse {
  text: string;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
  usage: {
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
  };
}

export type ProviderName = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'custom';

export function detectLlmConfig(): {
  provider: ProviderName;
  apiKey: string;
  model: string;
  baseUrl?: string;
} | null {
  const forced = process.env.LLM_PROVIDER?.toLowerCase() as ProviderName | undefined;

  if (process.env.LLM_BASE_URL && (process.env.LLM_API_KEY || process.env.ADAPTION_API_KEY || process.env.OPENAI_API_KEY)) {
    return {
      provider: 'custom',
      apiKey: (process.env.LLM_API_KEY || process.env.ADAPTION_API_KEY || process.env.OPENAI_API_KEY)!,
      model: process.env.LLM_MODEL || 'gpt-4o-mini',
      baseUrl: process.env.LLM_BASE_URL,
    };
  }

  if (forced === 'gemini' || (!forced && process.env.GEMINI_API_KEY)) {
    const key = process.env.GEMINI_API_KEY;
    if (key) {
      return {
        provider: 'gemini',
        apiKey: key,
        model: process.env.LLM_MODEL || 'gemini-2.5-flash',
      };
    }
  }
  if (forced === 'groq' || (!forced && process.env.GROQ_API_KEY)) {
    const key = process.env.GROQ_API_KEY;
    if (key) {
      return {
        provider: 'groq',
        apiKey: key,
        model: process.env.LLM_MODEL || 'llama-3.3-70b-versatile',
      };
    }
  }
  if (forced === 'openrouter' || (!forced && process.env.OPENROUTER_API_KEY)) {
    const key = process.env.OPENROUTER_API_KEY;
    if (key) {
      return {
        provider: 'openrouter',
        apiKey: key,
        model: process.env.LLM_MODEL || 'google/gemini-2.5-flash',
      };
    }
  }
  if (forced === 'openai' || (!forced && process.env.OPENAI_API_KEY)) {
    const key = process.env.OPENAI_API_KEY;
    if (key) {
      return {
        provider: 'openai',
        apiKey: key,
        model: process.env.LLM_MODEL || 'gpt-4o-mini',
      };
    }
  }
  return null;
}

function cleanSchemaForGemini(schema: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === '$schema' || k === 'additionalProperties') continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      copy[k] = cleanSchemaForGemini(v as Record<string, unknown>);
    } else {
      copy[k] = v;
    }
  }
  return copy;
}

export async function callLlm(
  messages: ChatMsg[],
  tools: ToolDef[]
): Promise<LlmResponse> {
  const cfg = detectLlmConfig();
  if (!cfg) {
    throw new Error(
      'NO_LLM_KEY: Set GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY in .env'
    );
  }

  if (cfg.provider === 'gemini') {
    return callGemini(cfg.apiKey, cfg.model, messages, tools);
  }

  const rawBaseUrl = cfg.baseUrl
    ? cfg.baseUrl.replace(/\/+$/, '')
    : cfg.provider === 'groq'
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : cfg.provider === 'openrouter'
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';

  const baseUrl = rawBaseUrl.endsWith('/chat/completions')
    ? rawBaseUrl
    : `${rawBaseUrl}/chat/completions`;

  return callOpenAiCompatible(baseUrl, cfg.apiKey, cfg.model, messages, tools);
}

async function callGemini(
  apiKey: string,
  model: string,
  messages: ChatMsg[],
  tools: ToolDef[]
): Promise<LlmResponse> {
  const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
  const contents: Array<Record<string, unknown>> = [];

  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: m.content }] });
    } else if (m.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      if (m.tool_calls) {
        for (const tc of m.tool_calls) {
          parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
        }
      }
      contents.push({ role: 'model', parts });
    } else if (m.role === 'tool') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(m.content);
      } catch {
        parsed = { result: m.content };
      }
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: m.name || 'tool',
              response: { result: parsed },
            },
          },
        ],
      });
    }
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemMsg }] },
      contents,
      tools: [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: cleanSchemaForGemini(t.parameters),
          })),
        },
      ],
      generationConfig: { temperature: 0.2 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }> };
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };

  const parts = data.candidates?.[0]?.content?.parts || [];
  let text = '';
  const toolCalls: LlmResponse['toolCalls'] = [];
  let idx = 0;
  for (const p of parts) {
    if (p.text) text += p.text;
    if (p.functionCall) {
      toolCalls.push({
        id: `call_${Date.now()}_${idx++}`,
        name: p.functionCall.name,
        arguments: p.functionCall.args || {},
      });
    }
  }

  const promptTokens = data.usageMetadata?.promptTokenCount || 0;
  const completionTokens = data.usageMetadata?.candidatesTokenCount || 0;
  const costUsd = (promptTokens * 0.15 + completionTokens * 0.6) / 1_000_000;

  return {
    text,
    toolCalls,
    usage: { promptTokens, completionTokens, costUsd },
  };
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 4): Promise<Response> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, init);
    if (res.status !== 429 && res.status !== 503) return res;
    if (attempt === retries) return res;
    const delayMs = 3000 * 2 ** attempt;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error('Unreachable');
}

async function callOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  messages: ChatMsg[],
  tools: ToolDef[]
): Promise<LlmResponse> {
  const formattedMessages = messages.map((m) => {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.tool_calls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        })),
      };
    }
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.tool_call_id,
        content: m.content,
      };
    }
    return { role: m.role, content: m.content };
  });

  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: formattedMessages,
      tools: tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      })),
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LLM API error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id: string;
          function: { name: string; arguments: string };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const msg = data.choices?.[0]?.message;
  const toolCalls: LlmResponse['toolCalls'] = (msg?.tool_calls || []).map((tc) => {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(tc.function.arguments || '{}');
    } catch {
      args = {};
    }
    return { id: tc.id, name: tc.function.name, arguments: args };
  });

  const promptTokens = data.usage?.prompt_tokens || 0;
  const completionTokens = data.usage?.completion_tokens || 0;
  const costUsd = (promptTokens * 0.15 + completionTokens * 0.6) / 1_000_000;

  return {
    text: msg?.content || '',
    toolCalls,
    usage: { promptTokens, completionTokens, costUsd },
  };
}
