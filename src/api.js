// ─── Sentinel API Layer — Multi-Provider ─────────────────────────────────────
// Supports: Anthropic, Ollama (local), Groq, Gemini, OpenRouter
// Change VITE_AI_PROVIDER in .env to switch

export function s(v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export function safeJSON(raw) {
  if (!raw) return null
  const stripped = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
  const attempts = [
    () => JSON.parse(stripped),
    () => { const m = stripped.match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null },
    () => { const m = stripped.match(/\[[\s\S]*\]/); return m ? JSON.parse(m[0]) : null },
  ]
  for (const fn of attempts) {
    try { const r = fn(); if (r) return r } catch {}
  }
  return null
}

const PROVIDER = import.meta.env.VITE_AI_PROVIDER || 'anthropic'

const PROVIDERS = {
  // ── Anthropic (best quality, paid) ──────────────────────────────────────────
  anthropic: {
    label: 'Claude (Anthropic)',
    model: import.meta.env.VITE_MODEL || 'claude-sonnet-4-20250514',
    apiKey: () => import.meta.env.VITE_ANTHROPIC_API_KEY,
    keyHint: 'https://console.anthropic.com/',
    call: async (messages, system, max_tokens, apiKey) => {
      const res = await fetch('/api/claude/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: PROVIDERS.anthropic.model,
          max_tokens: max_tokens || 8000,
          system: system || '',
          messages,
        }),
      })
      const d = await res.json()
      if (d.error) throw new Error(d.error.message)
      return (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
    },
  },

  // ── Ollama (local, 100% free, no key needed) ─────────────────────────────────
  // 1. Install: https://ollama.com
  // 2. Run: ollama pull qwen2.5-coder:7b
  // 3. Run: ollama serve
  ollama: {
    label: 'Ollama (Local)',
    model: import.meta.env.VITE_MODEL || 'qwen2.5-coder:7b',
    apiKey: () => 'no-key-needed',
    keyHint: null,
    call: async (messages, system, max_tokens) => {
      const ollamaMessages = system
        ? [{ role: 'system', content: system }, ...messages]
        : messages
      const res = await fetch('http://localhost:11434/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: PROVIDERS.ollama.model,
          messages: ollamaMessages,
          stream: false,
          options: { num_predict: max_tokens || 4000 },
        }),
      })
      if (!res.ok) throw new Error('Ollama not running. Start it with: ollama serve')
      const d = await res.json()
      return d.message?.content || ''
    },
  },

  // ── Groq (free tier, very fast) ──────────────────────────────────────────────
  // Sign up free (no credit card): https://console.groq.com
  // Free limits: 30 req/min, 6000 tokens/min
  groq: {
    label: 'Groq (Free)',
    model: import.meta.env.VITE_MODEL || 'llama-3.1-70b-versatile',
    apiKey: () => import.meta.env.VITE_GROQ_API_KEY,
    keyHint: 'https://console.groq.com/',
    call: async (messages, system, max_tokens, apiKey) => {
      const groqMessages = system
        ? [{ role: 'system', content: system }, ...messages]
        : messages
      const res = await fetch('/api/groq/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: PROVIDERS.groq.model,
          messages: groqMessages,
          max_tokens: Math.min(max_tokens || 8000, 8000),
          temperature: 0.1,
        }),
      })
      const d = await res.json()
      if (d.error) throw new Error(d.error.message)
      return d.choices?.[0]?.message?.content || ''
    },
  },

  // ── Google Gemini (free tier) ──────────────────────────────────────────────
  // Sign up free: https://aistudio.google.com → Get API Key
  // Free: 15 req/min, gemini-1.5-flash is very capable
  gemini: {
    label: 'Gemini (Google)',
    model: import.meta.env.VITE_MODEL || 'gemini-1.5-flash',
    apiKey: () => import.meta.env.VITE_GEMINI_API_KEY,
    keyHint: 'https://aistudio.google.com/',
    call: async (messages, system, max_tokens, apiKey) => {
      const geminiMessages = messages.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }))
      const body = {
        contents: geminiMessages,
        generationConfig: { maxOutputTokens: max_tokens || 8000, temperature: 0.1 },
      }
      if (system) body.system_instruction = { parts: [{ text: system }] }
      const res = await fetch(
        `/api/gemini/v1beta/models/${PROVIDERS.gemini.model}:generateContent?key=${apiKey}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      )
      const d = await res.json()
      if (d.error) throw new Error(d.error.message)
      return d.candidates?.[0]?.content?.parts?.[0]?.text || ''
    },
  },

  // ── OpenRouter (has free models) ──────────────────────────────────────────────
  // Sign up free: https://openrouter.ai
  // Free models end with :free  e.g. meta-llama/llama-3.1-8b-instruct:free
  openrouter: {
    label: 'OpenRouter',
    model: import.meta.env.VITE_MODEL || 'meta-llama/llama-3.1-8b-instruct:free',
    apiKey: () => import.meta.env.VITE_OPENROUTER_API_KEY,
    keyHint: 'https://openrouter.ai/',
    call: async (messages, system, max_tokens, apiKey) => {
      const orMessages = system
        ? [{ role: 'system', content: system }, ...messages]
        : messages
      const res = await fetch('/api/openrouter/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'http://localhost:3000',
        },
        body: JSON.stringify({
          model: PROVIDERS.openrouter.model,
          messages: orMessages,
          max_tokens: max_tokens || 8000,
        }),
      })
      const d = await res.json()
      if (d.error) throw new Error(d.error.message)
      return d.choices?.[0]?.message?.content || ''
    },
  },
}

// ─── Main export ──────────────────────────────────────────────────────────────
export async function callClaude(messages, system, max_tokens) {
  const provider = PROVIDERS[PROVIDER]
  if (!provider) {
    throw new Error(`Unknown provider: "${PROVIDER}"\nValid options: anthropic | ollama | groq | gemini | openrouter`)
  }

  const apiKey = provider.apiKey()
  if (PROVIDER !== 'ollama' && (!apiKey || apiKey.includes('your-'))) {
    const keyName = { anthropic: 'VITE_ANTHROPIC_API_KEY', groq: 'VITE_GROQ_API_KEY', gemini: 'VITE_GEMINI_API_KEY', openrouter: 'VITE_OPENROUTER_API_KEY' }[PROVIDER] || 'VITE_API_KEY'
    throw new Error(`API key missing!\n\nAdd to .env:\n${keyName}=your-key\n\nGet free key: ${provider.keyHint}`)
  }

  return provider.call(messages, system, max_tokens, apiKey)
}

export const getProviderLabel = () => PROVIDERS[PROVIDER]?.label || PROVIDER
export const getProviderModel = () => PROVIDERS[PROVIDER]?.model || '?'
