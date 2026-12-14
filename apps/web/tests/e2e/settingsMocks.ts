import type { Page, Route } from "@playwright/test";

// A mocked /api/settings/providers for the Settings page tests
// (specs/013-bedrock-models, T010). Nothing reaches a provider.

export const CATALOG = {
  chat: [
    {
      id: "openai",
      label: "OpenAI",
      models: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"].map((id) => ({ id, label: id, images: true })),
    },
    { id: "anthropic", label: "Anthropic", models: [{ id: "claude-sonnet-4-5", label: "claude-sonnet-4-5", images: true }] },
    {
      id: "openrouter",
      label: "OpenRouter",
      models: [
        { id: "openai/gpt-4o", label: "openai/gpt-4o", images: true },
        { id: "deepseek/deepseek-chat", label: "deepseek/deepseek-chat", images: false },
      ],
    },
    { id: "gemini", label: "Gemini", models: [{ id: "gemini-2.5-flash", label: "gemini-2.5-flash", images: true }] },
    {
      id: "sarvam",
      label: "Sarvam",
      models: [
        { id: "glm5.3-flash", label: "glm5.3-flash", images: true },
        { id: "glm5.3", label: "glm5.3", images: false },
      ],
    },
    { id: "bedrock", label: "Amazon Bedrock", models: [], live: true },
  ],
  embedding: [
    {
      id: "openai",
      label: "OpenAI",
      models: [
        { id: "text-embedding-3-large", label: "text-embedding-3-large" },
        { id: "text-embedding-3-small", label: "text-embedding-3-small" },
      ],
    },
    { id: "bedrock", label: "Amazon Bedrock", models: [], live: true },
  ],
};

export function embeddingIndex(overrides: Record<string, unknown> = {}) {
  return {
    id: "index-large",
    provider: "openai",
    model: "text-embedding-3-large",
    status: "ready",
    active: true,
    documents_total: 3,
    documents_done: 3,
    error: null,
    current: true,
    similarity_cutoff: 0.38,
    ...overrides,
  };
}

export function embeddingState(overrides: Record<string, unknown> = {}) {
  const active = embeddingIndex();
  return { active, building: null, indexes: [active], papers: 3, passages: 6, ...overrides };
}

function entry(id: string, name: string, provider: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name,
    provider,
    accepts_images: false,
    legacy: false,
    available: true,
    reason: null,
    model_id: id.replace(/^(global|apac|in|us|eu)\./, ""),
    note: null,
    ...extra,
  };
}

export const SUBSCRIBE_NOTE =
  "Not subscribed yet: the first call tries to subscribe this AWS account to the provider's terms through AWS Marketplace.";

export const BEDROCK_MODELS = {
  region: "ap-south-1",
  fetched_at: "2026-10-19T12:00:00Z",
  availability_checked: true,
  chat: [
    entry("apac.amazon.nova-micro-v1:0", "Nova Micro · APAC cross-region", "Amazon"),
    entry("apac.amazon.nova-pro-v1:0", "Nova Pro · APAC cross-region", "Amazon", { accepts_images: true }),
    entry("global.anthropic.claude-sonnet-5", "Claude Sonnet 5 · Global cross-region", "Anthropic", {
      accepts_images: true,
      note: SUBSCRIBE_NOTE,
    }),
    entry("deepseek.v3.2", "DeepSeek V3.2", "DeepSeek", {
      available: false,
      reason: "AWS couldn't subscribe this account to the provider's terms.",
    }),
  ],
  embedding: [entry("amazon.titan-embed-text-v2:0", "Titan Text Embeddings V2", "Amazon")],
};

const FOLLOW = { provider: "openai", model: "gpt-4.1", accepts_images: true, follows_default: true };

export function settings(overrides: Record<string, unknown> = {}) {
  return {
    chat_provider: "openai",
    chat_model_name: "gpt-4.1",
    embedding_provider: "openai",
    embedding_model_name: "text-embedding-3-large",
    openai_api_key_set: true,
    openai_api_key_masked: "sk-e…aaaa",
    anthropic_api_key_set: false,
    anthropic_api_key_masked: null,
    openrouter_api_key_set: true,
    openrouter_api_key_masked: "sk-o…bbbb",
    gemini_api_key_set: false,
    gemini_api_key_masked: null,
    sarvam_api_key_set: false,
    sarvam_api_key_masked: null as string | null,
    bedrock_api_key_set: true,
    bedrock_api_key_masked: "ABSK…cccc",
    bedrock_region: "ap-south-1",
    bedrock_regions: ["ap-south-1", "eu-central-1", "us-east-1"],
    providers_ready: { openai: true, anthropic: false, openrouter: true, gemini: false, sarvam: false, voyage: false, bedrock: true } as Record<string, boolean>,
    default_accepts_images: true,
    tasks: { chat: FOLLOW, writing: FOLLOW, evaluate: FOLLOW, extend: FOLLOW },
    has_user_overrides: true,
    sources: {
      chat_provider: "user",
      chat_model_name: "user",
      embedding_provider: "env",
      embedding_model_name: "env",
      openai_api_key: "env",
      anthropic_api_key: null,
      openrouter_api_key: "env",
      gemini_api_key: null,
      sarvam_api_key: null as string | null,
      bedrock_api_key: "env",
      bedrock_region: "env",
    },
    catalog: CATALOG,
    ...overrides,
  };
}

export interface Sent {
  puts: Record<string, unknown>[];
  tests: Record<string, unknown>[];
  listings: string[];
  switches: Record<string, unknown>[];
  resumes: Record<string, unknown>[];
}

type Reply = { status: number; json: unknown };

/** Routes the Settings API. `onPut` returns the settings after a save. */
export async function mockSettings(
  page: Page,
  {
    initial = settings(),
    onPut = (_body: Record<string, unknown>, current: ReturnType<typeof settings>) => current,
    models = (_url: string) => ({ status: 200, json: BEDROCK_MODELS as unknown }),
    test = (_body: Record<string, unknown>) => ({
      ok: true,
      provider: "bedrock",
      model: "x",
      latency_ms: 840,
      message: null as string | null,
    }),
    embeddings = embeddingState(),
    onSwitch = () => ({ status: 200, json: embeddingState() }),
    onResume = () => ({ status: 202, json: embeddingState() }),
  }: {
    initial?: ReturnType<typeof settings>;
    onPut?: (body: Record<string, unknown>, current: ReturnType<typeof settings>) => ReturnType<typeof settings>;
    models?: (url: string) => { status: number; json: unknown };
    test?: (body: Record<string, unknown>) => Record<string, unknown>;
    /** What GET /settings/embeddings answers, now. */
    embeddings?: unknown | (() => unknown);
    onSwitch?: (body: Record<string, unknown>) => Reply;
    onResume?: (body: Record<string, unknown>) => Reply;
  } = {},
): Promise<Sent> {
  const sent: Sent = { puts: [], tests: [], listings: [], switches: [], resumes: [] };
  let current = initial;
  await page.route("**/api/settings/providers/bedrock/models*", async (route: Route) => {
    sent.listings.push(route.request().url());
    const { status, json } = models(route.request().url());
    await route.fulfill({ status, json });
  });
  await page.route("**/api/settings/providers/test", async (route: Route) => {
    const body = route.request().postDataJSON();
    sent.tests.push(body);
    await route.fulfill({ json: test(body) });
  });
  await page.route("**/api/settings/embeddings", async (route: Route) => {
    await route.fulfill({ json: typeof embeddings === "function" ? embeddings() : embeddings });
  });
  await page.route("**/api/settings/embeddings/switch", async (route: Route) => {
    const body = route.request().postDataJSON();
    sent.switches.push(body);
    const { status, json } = onSwitch(body);
    await route.fulfill({ status, json });
  });
  await page.route("**/api/settings/embeddings/resume", async (route: Route) => {
    const body = route.request().postDataJSON();
    sent.resumes.push(body);
    const { status, json } = onResume(body);
    await route.fulfill({ status, json });
  });
  await page.route("**/api/settings/providers", async (route: Route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      sent.puts.push(body);
      try {
        current = onPut(body, current);
      } catch (error) {
        const { status, json } = error as { status: number; json: unknown };
        await route.fulfill({ status, json });
        return;
      }
    }
    await route.fulfill({ json: current });
  });
  return sent;
}
