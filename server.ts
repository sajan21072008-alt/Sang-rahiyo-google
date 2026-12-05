import 'dotenv/config';
import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { StreamClient } from '@stream-io/node-sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const MAX_PROMPT_LEN = 1000;
const MAX_REPLY_LEN = 1800;
const MAX_HISTORY_ITEMS = 8;

interface FirebaseConfigFile {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseConfig(): FirebaseConfigFile {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as FirebaseConfigFile;
  } catch {
    return {};
  }
}

const firebaseConfig = loadFirebaseConfig();

interface VerifiedIdentity {
  uid: string;
  email: string;
  displayName: string;
}

interface VerifiedTokenEntry extends VerifiedIdentity {
  expiresAt: number;
}

const tokenCache = new Map<string, VerifiedTokenEntry>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(uid: string): boolean {
  const now = Date.now();
  const existing = rateBuckets.get(uid);
  if (!existing || now > existing.resetAt) {
    if (rateBuckets.size > 1000) {
      rateBuckets.clear();
    }
    rateBuckets.set(uid, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (existing.count >= 30) {
    return false;
  }
  existing.count += 1;
  return true;
}

async function verifyFirebaseIdentity(idToken: string): Promise<VerifiedIdentity | null> {
  const cached = tokenCache.get(idToken);
  if (cached && Date.now() < cached.expiresAt) {
    return { uid: cached.uid, email: cached.email, displayName: cached.displayName };
  }

  const apiKey = firebaseConfig.apiKey;
  if (!apiKey) {
    return null;
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );

  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as {
    users?: Array<{
      localId?: string;
      email?: string;
      displayName?: string;
      disabled?: boolean;
    }>;
  };
  const user = data.users?.[0];
  if (!user?.localId || user.disabled) {
    return null;
  }

  const identity: VerifiedIdentity = {
    uid: user.localId,
    email: (user.email || '').trim(),
    displayName: (user.displayName || '').trim(),
  };

  if (tokenCache.size >= 500) {
    tokenCache.clear();
  }
  tokenCache.set(idToken, {
    ...identity,
    expiresAt: Date.now() + 120_000,
  });
  return identity;
}

interface HistoryEntry {
  senderName?: unknown;
  text?: unknown;
  isAi?: unknown;
}

function sanitizeShortText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isUsableSecret(value: string | undefined, placeholder: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed || trimmed === placeholder) return '';
  return trimmed;
}

function getFirecrawlApiKey(): string {
  return (
    isUsableSecret(process.env.FIRECRAWL_API_KEY, 'MY_FIRECRAWL_API_KEY') ||
    isUsableSecret(process.env.Firecrawl, 'MY_FIRECRAWL_API_KEY') ||
    isUsableSecret(process.env.firecrawl, 'MY_FIRECRAWL_API_KEY')
  );
}

function getTavilyApiKey(): string {
  return (
    isUsableSecret(process.env.TAVILY_API_KEY, 'MY_TAVILY_API_KEY') ||
    isUsableSecret(process.env.Tavily, 'MY_TAVILY_API_KEY') ||
    isUsableSecret(process.env.tavily, 'MY_TAVILY_API_KEY')
  );
}

function getStreamCredentials(): { apiKey: string; apiSecret: string } | null {
  const apiKey =
    isUsableSecret(process.env.STREAM_API_KEY, 'MY_STREAM_API_KEY') ||
    isUsableSecret(process.env.Stream_Api_Key, 'MY_STREAM_API_KEY') ||
    isUsableSecret(process.env.STREAM_KEY, 'MY_STREAM_API_KEY') ||
    isUsableSecret(process.env.Stream, 'MY_STREAM_API_KEY') ||
    isUsableSecret(process.env.stream, 'MY_STREAM_API_KEY') ||
    isUsableSecret(process.env.STEAM_API_KEY, 'MY_STREAM_API_KEY') ||
    isUsableSecret(process.env.Steam, 'MY_STREAM_API_KEY');

  const apiSecret =
    isUsableSecret(process.env.STREAM_API_SECRET, 'MY_STREAM_API_SECRET') ||
    isUsableSecret(process.env.STREAM_SECRET_KEY, 'MY_STREAM_API_SECRET') ||
    isUsableSecret(process.env.Stream_Secret_Key, 'MY_STREAM_API_SECRET') ||
    isUsableSecret(process.env.Stream_Secret, 'MY_STREAM_API_SECRET') ||
    isUsableSecret(process.env.STEAM_API_SECRET, 'MY_STREAM_API_SECRET') ||
    isUsableSecret(process.env.STEAM_SECRET_KEY, 'MY_STREAM_API_SECRET');

  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

let cachedStreamPair: { key: string; secret: string; client: StreamClient } | null = null;

function getStreamServerClient(): { client: StreamClient; apiKey: string } | null {
  const creds = getStreamCredentials();
  if (!creds) return null;
  if (
    cachedStreamPair &&
    cachedStreamPair.key === creds.apiKey &&
    cachedStreamPair.secret === creds.apiSecret
  ) {
    return { client: cachedStreamPair.client, apiKey: creds.apiKey };
  }
  const client = new StreamClient(creds.apiKey, creds.apiSecret, { timeout: 6000 });
  cachedStreamPair = { key: creds.apiKey, secret: creds.apiSecret, client };
  return { client, apiKey: creds.apiKey };
}

const VALID_STREAM_UID_REGEX = /^[a-zA-Z0-9_\-]{1,128}$/;

function sanitizeStreamImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 480) return undefined;
  if (trimmed.startsWith('https://')) return trimmed;
  return undefined;
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    const v4Mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped?.[1]) {
      return isPrivateOrReservedIp(v4Mapped[1]);
    }
    return false;
  }
  return true;
}

async function validateSafePublicWebUrl(rawUrl: string): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return null;
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) return null;
    return parsed.toString();
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isPrivateOrReservedIp(r.address))) {
      return null;
    }
  } catch {
    return null;
  }

  return parsed.toString();
}

interface FirecrawlPageResult {
  url: string;
  title: string;
  description: string;
  imageUrl: string;
  markdown: string;
}

async function scrapeUrlWithFirecrawl(
  apiKey: string,
  targetUrl: string,
): Promise<FirecrawlPageResult> {
  const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      url: targetUrl,
      formats: ['markdown'],
      onlyMainContent: true,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firecrawl scrape error (${res.status}): ${errText.slice(0, 160)}`);
  }

  const json = (await res.json()) as {
    success?: boolean;
    data?: {
      markdown?: string;
      metadata?: {
        title?: string;
        description?: string;
        ogImage?: string;
        sourceURL?: string;
      };
    };
  };

  const md = typeof json.data?.markdown === 'string' ? json.data.markdown.trim() : '';
  const meta = json.data?.metadata || {};
  const rawImg = typeof meta.ogImage === 'string' ? meta.ogImage.trim() : '';
  const safeImageUrl = rawImg.startsWith('https://') ? rawImg.slice(0, 500) : '';

  return {
    url: typeof meta.sourceURL === 'string' && meta.sourceURL.startsWith('http') ? meta.sourceURL : targetUrl,
    title: sanitizeShortText(meta.title, 180) || new URL(targetUrl).hostname,
    description: sanitizeShortText(meta.description, 320),
    imageUrl: safeImageUrl,
    markdown: md.slice(0, 3500),
  };
}

async function searchWebWithFirecrawl(
  apiKey: string,
  searchQuery: string,
): Promise<FirecrawlPageResult[]> {
  const res = await fetch('https://api.firecrawl.dev/v1/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      query: searchQuery.slice(0, 300),
      limit: 3,
      scrapeOptions: {
        formats: ['markdown'],
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firecrawl search error (${res.status}): ${errText.slice(0, 160)}`);
  }

  const json = (await res.json()) as {
    success?: boolean;
    data?: Array<{
      url?: string;
      title?: string;
      description?: string;
      markdown?: string;
    }>;
  };

  const items = Array.isArray(json.data) ? json.data : [];
  return items
    .filter((item) => typeof item.url === 'string' && item.url.startsWith('http'))
    .slice(0, 4)
    .map((item) => ({
      url: String(item.url),
      title: sanitizeShortText(item.title, 180) || String(item.url),
      description: sanitizeShortText(item.description, 300),
      imageUrl: '',
      markdown: typeof item.markdown === 'string' ? item.markdown.trim().slice(0, 1400) : '',
    }));
}

interface TavilyResearchResult {
  answer: string;
  results: Array<{
    title: string;
    url: string;
    content: string;
  }>;
}

async function searchWebWithTavily(
  apiKey: string,
  searchQuery: string,
): Promise<TavilyResearchResult> {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      query: searchQuery.slice(0, 350),
      search_depth: 'advanced',
      max_results: 5,
      include_answer: true,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Tavily research error (${res.status}): ${errText.slice(0, 160)}`);
  }

  const json = (await res.json()) as {
    answer?: string;
    results?: Array<{
      title?: string;
      url?: string;
      content?: string;
    }>;
  };

  const results = Array.isArray(json.results)
    ? json.results
        .filter((r) => typeof r.url === 'string' && r.url.startsWith('http'))
        .slice(0, 5)
        .map((r) => ({
          title: sanitizeShortText(r.title, 180) || String(r.url),
          url: String(r.url),
          content: sanitizeShortText(r.content, 650),
        }))
    : [];

  return {
    answer: typeof json.answer === 'string' ? sanitizeShortText(json.answer, 900) : '',
    results,
  };
}

function isGeminiLimitOrQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error || '').toLowerCase();
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : NaN;
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  );
}

async function callGemini(
  apiKey: string,
  systemInstruction: string,
  contents: string,
): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents,
    config: {
      systemInstruction,
    },
  });

  const reply = (response.text || '').trim();
  if (!reply) {
    throw new Error('Empty response from Gemini.');
  }
  return reply.slice(0, MAX_REPLY_LEN);
}

async function callOpenRouter(
  apiKey: string,
  systemInstruction: string,
  contents: string,
): Promise<string> {
  const referer = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL
    : 'http://localhost:3000';

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': referer,
      'X-Title': 'Sang Rahiyo',
    },
    body: JSON.stringify({
      model: 'openrouter/auto',
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: contents },
      ],
      max_tokens: 600,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`OpenRouter request failed (${res.status}): ${errBody.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };

  const rawContent = data.choices?.[0]?.message?.content;
  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Empty response from OpenRouter.');
  }
  return trimmed.slice(0, MAX_REPLY_LEN);
}

async function authenticateApiRequest(
  req: Request,
  res: Response,
): Promise<VerifiedIdentity | null> {
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    res.status(401).json({ error: 'Please sign in first.' });
    return null;
  }

  const identity = await verifyFirebaseIdentity(idToken);
  if (!identity) {
    res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    return null;
  }

  if (!checkRateLimit(identity.uid)) {
    res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
    return null;
  }

  return identity;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/chat-ai', async (req: Request, res: Response) => {
    try {
      const identity = await authenticateApiRequest(req, res);
      if (!identity) return;

      const body = (req.body || {}) as {
        prompt?: unknown;
        currentUserName?: unknown;
        otherUserName?: unknown;
        history?: unknown;
        mode?: unknown;
        useWebSearch?: unknown;
      };

      const prompt = sanitizeShortText(body.prompt, MAX_PROMPT_LEN);
      if (!prompt) {
        res.status(400).json({ error: 'Please write a question or prompt for AI.' });
        return;
      }

      const rawMode = typeof body.mode === 'string' ? body.mode.trim() : '';
      const mode: 'ai' | 'web_research' | 'online_research' =
        rawMode === 'web_research'
          ? 'web_research'
          : rawMode === 'online_research'
            ? 'online_research'
            : body.useWebSearch === true
              ? 'web_research'
              : 'ai';

      const currentUserName = sanitizeShortText(body.currentUserName, 60) || 'User';
      const otherUserName = sanitizeShortText(body.otherUserName, 60) || 'Friend';

      const rawHistory = Array.isArray(body.history) ? (body.history as HistoryEntry[]) : [];
      const historyLines = rawHistory
        .slice(-MAX_HISTORY_ITEMS)
        .map((item) => {
          const sender = item.isAi
            ? 'AI'
            : sanitizeShortText(item.senderName, 50) || 'Member';
          const text = sanitizeShortText(item.text, 400);
          return text ? `${sender}: ${text}` : '';
        })
        .filter(Boolean);

      const firecrawlKey = getFirecrawlApiKey();
      const tavilyKey = getTavilyApiKey();
      let webContextBlock = '';
      let webUsed = false;
      let directResearchFallback = '';

      if (mode === 'web_research') {
        if (!firecrawlKey) {
          res.status(503).json({
            error: 'Web research (Firecrawl) is not configured yet. Add FIRECRAWL_API_KEY in Settings > Secrets.',
          });
          return;
        }
        const urlMatch = prompt.match(/https?:\/\/[^\s<>()]+/i);
        if (urlMatch?.[0]) {
          const safeUrl = await validateSafePublicWebUrl(urlMatch[0]);
          if (!safeUrl) {
            res.status(400).json({ error: 'Please provide a valid public http(s) URL for web research.' });
            return;
          }
          const scraped = await scrapeUrlWithFirecrawl(firecrawlKey, safeUrl);
          webUsed = true;
          webContextBlock =
            `Firecrawl webpage research for ${scraped.url}:\n` +
            `Title: ${scraped.title}\n` +
            (scraped.description ? `Description: ${scraped.description}\n` : '') +
            (scraped.markdown ? `Content:\n${scraped.markdown.slice(0, 3000)}` : '');
          directResearchFallback = `${scraped.title} (${scraped.url})\n${scraped.description || scraped.markdown.slice(0, 700)}`;
        } else {
          const results = await searchWebWithFirecrawl(firecrawlKey, prompt);
          if (results.length > 0) {
            webUsed = true;
            webContextBlock =
              'Web research results fetched via Firecrawl:\n' +
              results
                .map(
                  (r, idx) =>
                    `[${idx + 1}] ${r.title} (${r.url})\n${r.description || r.markdown.slice(0, 700)}`,
                )
                .join('\n\n');
            directResearchFallback = results
              .map((r, idx) => `${idx + 1}. ${r.title} — ${r.description || r.markdown.slice(0, 200)} (${r.url})`)
              .join('\n');
          }
        }
      } else if (mode === 'online_research') {
        if (!tavilyKey) {
          res.status(503).json({
            error: 'Online research (Tavily) is not configured yet. Add TAVILY_API_KEY in Settings > Secrets.',
          });
          return;
        }
        const tavilyData = await searchWebWithTavily(tavilyKey, prompt);
        if (tavilyData.answer || tavilyData.results.length > 0) {
          webUsed = true;
          webContextBlock =
            'Online research results fetched via Tavily:\n' +
            (tavilyData.answer ? `Direct summary: ${tavilyData.answer}\n\n` : '') +
            tavilyData.results
              .map((r, idx) => `[${idx + 1}] ${r.title} (${r.url})\n${r.content}`)
              .join('\n\n');
          const sourcesList = tavilyData.results
            .slice(0, 3)
            .map((r, idx) => `${idx + 1}. ${r.title} (${r.url})`)
            .join('\n');
          directResearchFallback = tavilyData.answer
            ? `${tavilyData.answer}${sourcesList ? `\n\nSources:\n${sourcesList}` : ''}`
            : sourcesList;
        }
      } else if (firecrawlKey) {
        const urlMatch = prompt.match(/https?:\/\/[^\s<>()]+/i);
        if (urlMatch?.[0]) {
          const safeUrl = await validateSafePublicWebUrl(urlMatch[0]);
          if (safeUrl) {
            try {
              const scraped = await scrapeUrlWithFirecrawl(firecrawlKey, safeUrl);
              if (scraped.markdown || scraped.description) {
                webUsed = true;
                webContextBlock =
                  `Webpage context fetched via Firecrawl for ${scraped.url}:\n` +
                  `Title: ${scraped.title}\n` +
                  (scraped.description ? `Description: ${scraped.description}\n` : '') +
                  (scraped.markdown ? `Content:\n${scraped.markdown.slice(0, 2600)}` : '');
              }
            } catch (fcErr) {
              console.warn(
                'Firecrawl URL scrape in /api/chat-ai failed:',
                fcErr instanceof Error ? fcErr.message.slice(0, 140) : String(fcErr),
              );
            }
          }
        }
      }

      const modeRoleHint =
        mode === 'web_research'
          ? ' You are running in Firecrawl Web Research mode—synthesize accurate findings from the scraped/searched sources and cite URLs cleanly.'
          : mode === 'online_research'
            ? ' You are running in Tavily Online Research mode—synthesize up-to-date answers from Tavily search results and cite source URLs clearly.'
            : webUsed
              ? ' Webpage context was fetched via Firecrawl—answer accurately using that context.'
              : '';

      const systemInstruction =
        `Your name is Sang Rahiyo. Whenever asked who you are or when greeting, introduce and refer to yourself simply as "Sang Rahiyo" (never say "AI Assistant" or "Sang Rahiyo AI"). You are a warm, friendly, concise companion inside a private 1-on-1 chat between ${currentUserName} and ${otherUserName}. ` +
        'Reply naturally and helpfully in this chat. Keep replies clear and conversational (under 1000 characters unless detail is requested) in plain text without markdown headings or excessive formatting.' +
        modeRoleHint;

      const sections: string[] = [];
      if (historyLines.length > 0) {
        sections.push(`Recent messages in this chat:\n${historyLines.join('\n')}`);
      }
      if (webContextBlock) {
        sections.push(webContextBlock);
      }
      sections.push(`Latest request from ${currentUserName}:\n${prompt}`);
      const contents = sections.join('\n\n');

      const geminiKey = isUsableSecret(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY');
      const openRouterKey = isUsableSecret(process.env.OPENROUTER_API_KEY, 'MY_OPENROUTER_API_KEY');

      if (!geminiKey && !openRouterKey) {
        if (directResearchFallback) {
          res.json({
            reply: directResearchFallback.slice(0, MAX_REPLY_LEN),
            provider: mode === 'online_research' ? 'tavily' : 'firecrawl',
            mode,
            webUsed: true,
          });
          return;
        }
        res.status(503).json({
          error: 'AI keys are not set yet. Add GEMINI_API_KEY and OPENROUTER_API_KEY in Settings > Secrets.',
        });
        return;
      }

      if (geminiKey) {
        try {
          const reply = await callGemini(geminiKey, systemInstruction, contents);
          res.json({ reply, provider: 'gemini', mode, webUsed });
          return;
        } catch (geminiErr) {
          const hitLimit = isGeminiLimitOrQuotaError(geminiErr);
          const errMsg = geminiErr instanceof Error ? geminiErr.message : 'Gemini request failed';
          console.warn(
            `Gemini AI call failed (${hitLimit ? 'limit/quota' : 'upstream error'}): ${errMsg.slice(0, 160)}`,
          );

          if (!openRouterKey) {
            if (directResearchFallback) {
              res.json({
                reply: directResearchFallback.slice(0, MAX_REPLY_LEN),
                provider: mode === 'online_research' ? 'tavily' : 'firecrawl',
                mode,
                webUsed: true,
              });
              return;
            }
            res.status(hitLimit ? 429 : 502).json({
              error: hitLimit
                ? 'Gemini rate limit reached and OPENROUTER_API_KEY is not configured in Secrets.'
                : 'Gemini could not respond right now. Add OPENROUTER_API_KEY in Secrets for automatic fallback.',
            });
            return;
          }
        }
      }

      if (openRouterKey) {
        try {
          const reply = await callOpenRouter(openRouterKey, systemInstruction, contents);
          res.json({ reply, provider: 'openrouter', fallbackUsed: Boolean(geminiKey), mode, webUsed });
          return;
        } catch (orErr) {
          const errMsg = orErr instanceof Error ? orErr.message : 'OpenRouter request failed';
          console.warn(`OpenRouter fallback failed: ${errMsg.slice(0, 160)}`);
          if (directResearchFallback) {
            res.json({
              reply: directResearchFallback.slice(0, MAX_REPLY_LEN),
              provider: mode === 'online_research' ? 'tavily' : 'firecrawl',
              mode,
              webUsed: true,
            });
            return;
          }
          res.status(502).json({
            error: 'Both Gemini and OpenRouter could not generate a reply right now. Please check your API keys in Secrets.',
          });
          return;
        }
      }
    } catch (err) {
      console.error('Unexpected /api/chat-ai error:', err instanceof Error ? err.message : String(err));
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to reach chat AI right now.',
      });
    }
  });

  app.post('/api/firecrawl/scrape', async (req: Request, res: Response) => {
    try {
      const identity = await authenticateApiRequest(req, res);
      if (!identity) return;

      const firecrawlKey = getFirecrawlApiKey();
      if (!firecrawlKey) {
        res.status(503).json({
          error: 'Firecrawl is not configured yet. Add FIRECRAWL_API_KEY in Settings > Secrets.',
        });
        return;
      }

      const body = (req.body || {}) as { url?: unknown };
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const safeUrl = rawUrl ? await validateSafePublicWebUrl(rawUrl) : null;
      if (!safeUrl) {
        res.status(400).json({ error: 'Please provide a valid public http(s) URL.' });
        return;
      }

      const page = await scrapeUrlWithFirecrawl(firecrawlKey, safeUrl);
      let summary = page.description || page.markdown.replace(/[#*_`>\[\]]/g, '').slice(0, 260);

      const geminiKey = isUsableSecret(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY');
      const openRouterKey = isUsableSecret(process.env.OPENROUTER_API_KEY, 'MY_OPENROUTER_API_KEY');

      if (page.markdown && (geminiKey || openRouterKey)) {
        const sumSystem =
          'Summarize the provided webpage concisely in 2 plain-text sentences (max 320 characters). No markdown or bullet points.';
        const sumPrompt = `Title: ${page.title}\nURL: ${page.url}\n\nContent:\n${page.markdown.slice(0, 2400)}`;
        if (geminiKey) {
          try {
            summary = await callGemini(geminiKey, sumSystem, sumPrompt);
          } catch {
            if (openRouterKey) {
              try {
                summary = await callOpenRouter(openRouterKey, sumSystem, sumPrompt);
              } catch {
                // Keep Firecrawl description/excerpt fallback
              }
            }
          }
        } else if (openRouterKey) {
          try {
            summary = await callOpenRouter(openRouterKey, sumSystem, sumPrompt);
          } catch {
            // Keep Firecrawl description/excerpt fallback
          }
        }
      }

      res.json({
        url: page.url,
        title: page.title,
        description: page.description,
        imageUrl: page.imageUrl,
        summary: sanitizeShortText(summary, 360),
      });
    } catch (err) {
      console.error('Firecrawl /api/firecrawl/scrape error:', err instanceof Error ? err.message : String(err));
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not summarize this link right now.',
      });
    }
  });

  app.post('/api/stream/session', async (req: Request, res: Response) => {
    try {
      const identity = await authenticateApiRequest(req, res);
      if (!identity) return;

      const streamCtx = getStreamServerClient();
      if (!streamCtx) {
        res.json({ configured: false });
        return;
      }

      const body = (req.body || {}) as {
        displayName?: unknown;
        username?: unknown;
        avatarUrl?: unknown;
      };

      const name =
        sanitizeShortText(body.displayName, 60) ||
        identity.displayName ||
        'Sang Rahiyo Member';
      const username = sanitizeShortText(body.username, 40);
      const image = sanitizeStreamImageUrl(body.avatarUrl);

      try {
        await streamCtx.client.upsertUsers([
          {
            id: identity.uid,
            name,
            role: 'user',
            ...(image ? { image } : {}),
            ...(username ? { custom: { username } } : {}),
          },
        ]);
      } catch (upsertErr) {
        console.warn(
          'Stream upsertUsers in /api/stream/session warning:',
          upsertErr instanceof Error ? upsertErr.message.slice(0, 160) : String(upsertErr),
        );
      }

      const token = streamCtx.client.generateUserToken({
        user_id: identity.uid,
        validity_in_seconds: 60 * 60,
      });

      res.json({
        configured: true,
        apiKey: streamCtx.apiKey,
        token,
        userId: identity.uid,
      });
    } catch (err) {
      console.error('Stream /api/stream/session error:', err instanceof Error ? err.message : String(err));
      res.status(502).json({
        error: 'Unable to initialize real-time Stream session right now.',
      });
    }
  });

  app.post('/api/stream/channel', async (req: Request, res: Response) => {
    try {
      const identity = await authenticateApiRequest(req, res);
      if (!identity) return;

      const streamCtx = getStreamServerClient();
      if (!streamCtx) {
        res.json({ configured: false });
        return;
      }

      const body = (req.body || {}) as {
        otherUid?: unknown;
        otherDisplayName?: unknown;
        otherUsername?: unknown;
        otherAvatarUrl?: unknown;
        selfDisplayName?: unknown;
        selfUsername?: unknown;
        selfAvatarUrl?: unknown;
      };

      const otherUid = typeof body.otherUid === 'string' ? body.otherUid.trim() : '';
      if (!VALID_STREAM_UID_REGEX.test(otherUid) || otherUid === identity.uid) {
        res.status(400).json({ error: 'Valid recipient user ID is required.' });
        return;
      }

      const channelId = [identity.uid, otherUid].sort().join('_');

      const selfName =
        sanitizeShortText(body.selfDisplayName, 60) ||
        identity.displayName ||
        'Sang Rahiyo Member';
      const selfUsername = sanitizeShortText(body.selfUsername, 40);
      const selfImage = sanitizeStreamImageUrl(body.selfAvatarUrl);

      const otherName = sanitizeShortText(body.otherDisplayName, 60) || 'Member';
      const otherUsername = sanitizeShortText(body.otherUsername, 40);
      const otherImage = sanitizeStreamImageUrl(body.otherAvatarUrl);

      await streamCtx.client.upsertUsers([
        {
          id: identity.uid,
          name: selfName,
          role: 'user',
          ...(selfImage ? { image: selfImage } : {}),
          ...(selfUsername ? { custom: { username: selfUsername } } : {}),
        },
        {
          id: otherUid,
          name: otherName,
          role: 'user',
          ...(otherImage ? { image: otherImage } : {}),
          ...(otherUsername ? { custom: { username: otherUsername } } : {}),
        },
      ]);

      await streamCtx.client.chat.getOrCreateChannel({
        type: 'messaging',
        id: channelId,
        data: {
          created_by_id: identity.uid,
          members: [{ user_id: identity.uid }, { user_id: otherUid }],
        },
      });

      res.json({
        configured: true,
        channelType: 'messaging',
        channelId,
        cid: `messaging:${channelId}`,
      });
    } catch (err) {
      console.error('Stream /api/stream/channel error:', err instanceof Error ? err.message : String(err));
      res.status(502).json({
        error: 'Unable to prepare real-time Stream channel right now.',
      });
    }
  });

  app.post('/api/stream/presence-sync', async (req: Request, res: Response) => {
    try {
      const identity = await authenticateApiRequest(req, res);
      if (!identity) return;

      const streamCtx = getStreamServerClient();
      if (!streamCtx) {
        res.json({ configured: false });
        return;
      }

      const body = (req.body || {}) as {
        users?: Array<{ uid?: unknown; displayName?: unknown; username?: unknown; avatarUrl?: unknown }>;
      };

      const rawUsers = Array.isArray(body.users) ? body.users.slice(0, 30) : [];
      const sanitizedUsers = rawUsers
        .map((u) => {
          const uid = typeof u?.uid === 'string' ? u.uid.trim() : '';
          if (!VALID_STREAM_UID_REGEX.test(uid)) return null;
          const name = sanitizeShortText(u.displayName, 60) || 'Member';
          const username = sanitizeShortText(u.username, 40);
          const image = sanitizeStreamImageUrl(u.avatarUrl);
          return {
            id: uid,
            name,
            role: 'user',
            ...(image ? { image } : {}),
            ...(username ? { custom: { username } } : {}),
          };
        })
        .filter((u): u is NonNullable<typeof u> => u !== null);

      if (sanitizedUsers.length > 0) {
        await streamCtx.client.upsertUsers(sanitizedUsers);
      }

      res.json({ configured: true, syncedCount: sanitizedUsers.length });
    } catch (err) {
      console.warn(
        'Stream /api/stream/presence-sync warning:',
        err instanceof Error ? err.message.slice(0, 140) : String(err),
      );
      res.json({ configured: true, syncedCount: 0 });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server middleware error:', err instanceof Error ? err.message : String(err));
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sang Rahiyo server running on http://localhost:${PORT}`);
  });
}

void startServer();
