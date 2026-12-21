import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPrompt,
  claudeProvider,
  loadSdk,
  systemPrompt,
  leastThinking,
} from '../src/exchange/providers/claude';
import type { TranslateRequest } from '../src/exchange/translate';

const request: TranslateRequest = {
  sourceLocale: 'en',
  targetLocale: 'es',
  messages: { greet: 'Hello {name}', bye: 'Bye' },
};

const create = vi.fn();
const ctor = vi.fn();

function mockSdk(): void {
  vi.doMock('@anthropic-ai/sdk', () => ({
    default: class {
      beta = { messages: { create } };
      constructor(options: unknown) {
        ctor(options);
      }
    },
  }));
}

afterEach(() => {
  vi.doUnmock('@anthropic-ai/sdk');
  vi.resetModules();
  vi.clearAllMocks();
});

describe('claudeProvider', () => {
  it('calls the sdk with defaults and parses the text block', async () => {
    mockSdk();
    create.mockResolvedValue({
      content: [{ type: 'text', text: JSON.stringify({ greet: 'Hola {name}', bye: 'Chau' }) }],
    });
    const out = await claudeProvider()(request);
    expect(out).toEqual({ greet: 'Hola {name}', bye: 'Chau' });
    expect(ctor).toHaveBeenCalledWith({});
    const call = create.mock.calls[0]![0];
    expect(call.model).toBe('claude-sonnet-5-6');
    expect(call.max_tokens).toBe(16000);
    // the current Sonnet always thinks, and any setting that says otherwise is a 400
    expect(call).not.toHaveProperty('thinking');
    expect(call.output_config.effort).toBe('low');
    expect(call.fallbacks).toBe('default');
    expect(call.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(call.system).toContain('Verbaly');
    expect(call.messages).toEqual([{ role: 'user', content: expect.stringContaining('"en"') }]);
    expect(call.output_config.format.schema.required).toEqual(['greet', 'bye']);
  });

  it('honors model, apiKey and maxTokens options', async () => {
    mockSdk();
    create.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] });
    await claudeProvider({ model: 'claude-opus-4-8', apiKey: 'k', maxTokens: 500 })(request);
    expect(ctor).toHaveBeenCalledWith({ apiKey: 'k' });
    const call = create.mock.calls[0]![0];
    expect(call.model).toBe('claude-opus-4-8');
    expect(call.max_tokens).toBe(500);
    // it never thinks unasked and takes no fallbacks: both fields stay out of its request
    expect(call).not.toHaveProperty('thinking');
    expect(call).not.toHaveProperty('fallbacks');
    expect(call).not.toHaveProperty('betas');
    expect(call.output_config).not.toHaveProperty('effort');
  });

  it.each([
    'claude-sonnet-5-6',
    'claude-opus-5-6',
    'claude-sonnet-5-5',
    'claude-opus-5-5',
    'claude-opus-5',
    'claude-fable-5-1',
    'claude-fable-5-2',
  ])('asks for the server fallback on %s, which takes it', async (model) => {
    mockSdk();
    create.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] });
    await claudeProvider({ model })(request);
    const call = create.mock.calls[0]![0];
    expect(call.fallbacks).toBe('default');
    expect(call.betas).toEqual(['server-side-fallback-2026-07-01']);
  });

  it('leaves the fallback out for a model that refuses it', async () => {
    mockSdk();
    create.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] });
    await claudeProvider({ model: 'claude-haiku-5-5' })(request);
    expect(create.mock.calls[0]![0]).not.toHaveProperty('fallbacks');
  });

  // Proved able to fail with thinking disabled sent to every model, which the API answers with 400.
  it('asks each model for the least thinking it accepts', () => {
    expect(leastThinking('claude-sonnet-5-5')).toEqual({ thinking: { type: 'between_tools' } });
    for (const model of ['claude-sonnet-5', 'claude-opus-5', 'claude-haiku-5-5']) {
      expect(leastThinking(model)).toEqual({ thinking: { type: 'disabled' } });
    }
    // these cannot turn thinking off at all, so the request asks for little of it
    for (const model of ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-opus-5-5']) {
      expect(leastThinking(model)).toEqual({ effort: 'low' });
    }
    // and nothing is said to one that never thinks unasked, or that nobody here knows
    expect(leastThinking('claude-haiku-4-5')).toEqual({});
    expect(leastThinking('claude-sonnet-9')).toEqual({});
  });

  it('falls back to {} when no text block comes back', async () => {
    mockSdk();
    create.mockResolvedValue({ content: [{ type: 'thinking', thinking: '…' }] });
    await expect(claudeProvider()(request)).resolves.toEqual({});
  });
});

describe('claudeProvider: an answer that is not one', () => {
  it('names the batch size when the model runs out of output room', async () => {
    mockSdk();
    create.mockResolvedValue({
      stop_reason: 'max_tokens',
      content: [{ type: 'text', text: '{"greet": "Hola' }],
    });
    await expect(claudeProvider()(request)).rejects.toThrow(/lower translate.batchSize/);
  });

  // Proved able to fail by dropping the refusal branch: it reads as {} and every key is "rejected".
  it('names a decline as a decline, and marks it as one a retry cannot change', async () => {
    mockSdk();
    create.mockResolvedValue({
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category: 'cyber', explanation: null },
      content: [],
    });
    const error = await claudeProvider()(request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('the model declined a batch of 2 messages (cyber)');
    expect((error as { status?: number }).status).toBe(400);
  });

  // Proved able to fail by reading it as an answer: the half of the texts it had was taken as all.
  it('drops an answer the API says did not fit the schema, and asks again', async () => {
    mockSdk();
    create.mockResolvedValue({
      stop_reason: 'schema_enforcement_failed',
      content: [{ type: 'text', text: '{"greet": "Hola {name}"}' }],
    });
    const error = await claudeProvider()(request).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain('did not answer with the JSON object');
    // with no status it reads as a fault that passes, which is what a second try is for
    expect((error as { status?: number }).status).toBeUndefined();
  });

  it('says the answer was not the json it asked for instead of throwing a parse error', async () => {
    mockSdk();
    create.mockResolvedValue({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Sure, here you go:' }],
    });
    await expect(claudeProvider()(request)).rejects.toThrow(/did not answer with the JSON object/);
  });

  it('builds the transport once and reuses it across batches', async () => {
    mockSdk();
    create.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] });
    const provider = claudeProvider();
    await provider(request);
    await provider(request);
    expect(ctor).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('claude prompt: instructions and glossary', () => {
  it('appends the project instructions to the system prompt', () => {
    expect(systemPrompt()).not.toContain('Project instructions');
    const withNotes = systemPrompt('Address the reader as tu.');
    expect(withNotes).toContain('Verbaly i18n library');
    expect(withNotes).toContain('Project instructions:');
    expect(withNotes).toContain('Address the reader as tu.');
  });

  it('states the glossary as a requirement and leaves it out when empty', () => {
    const bare = buildPrompt(request);
    expect(bare).not.toContain('Glossary');
    const glossed = buildPrompt({ ...request, glossary: { Verbaly: 'Verbaly', cart: 'carrito' } });
    expect(glossed).toContain('these renderings are required');
    expect(glossed).toContain('Verbaly -> Verbaly');
    expect(glossed).toContain('cart -> carrito');
  });
});

describe('loadSdk', () => {
  const notFound = () =>
    Promise.reject(
      Object.assign(new Error("Cannot find module '@anthropic-ai/sdk'"), {
        code: 'ERR_MODULE_NOT_FOUND',
      }),
    );

  it('explains how to install the sdk when it is missing', async () => {
    await expect(loadSdk(notFound)).rejects.toThrow(/pnpm add -D @anthropic-ai\/sdk/);
  });

  it('rethrows unrelated import errors untouched', async () => {
    await expect(loadSdk(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(
      loadSdk(() =>
        Promise.reject(Object.assign(new Error('other missing'), { code: 'ERR_MODULE_NOT_FOUND' })),
      ),
    ).rejects.toThrow('other missing');
  });
});
