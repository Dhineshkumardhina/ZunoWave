import { describe, expect, it } from 'vitest';
import { getModelCatalog, resolveModelProfile } from './models/modelRegistry';
import { AiServiceError, classifyGeminiError, sanitizeAiTextInput } from './safety/inputGuard';

describe('Phase 3A Model Registry & AI Safety Guard', () => {
  it('provides centralized configuration for fast, reasoning, and long_form tiers', () => {
    const catalog = getModelCatalog({});
    expect(catalog.fast.modelId).toBe('gemini-2.5-flash');
    expect(catalog.reasoning.modelId).toBe('gemini-2.5-pro');
    expect(catalog.long_form.modelId).toBe('gemini-2.5-pro');
    expect(catalog.fast.capabilities.streaming).toBe(true);
    expect(catalog.reasoning.capabilities.structuredOutput).toBe(true);
  });

  it('ignores legacy/unsupported env aliases like gemini-helium and rejects unsupported overrides', () => {
    const catalog = getModelCatalog({ GEMINI_MODEL_FAST: 'gemini-helium' });
    expect(catalog.fast.modelId).toBe('gemini-2.5-flash');

    const lite = resolveModelProfile('fast', 'gemini-2.5-flash-lite', {});
    expect(lite.modelId).toBe('gemini-2.5-flash-lite');
    expect(lite.capabilities.thinking).toBe(false);

    expect(() => resolveModelProfile('fast', 'gemini-helium', {})).toThrow(/Unsupported model/i);
  });

  it('sanitizes control characters and enforces max input length', () => {
    const dirty = '  Hello\u0000\u0007 World  ';
    expect(sanitizeAiTextInput(dirty, 5)).toBe('Hello');
  });

  it('classifies upstream errors safely without leaking secrets', () => {
    const timeoutErr = classifyGeminiError(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
    expect(timeoutErr).toBeInstanceOf(AiServiceError);
    expect(timeoutErr.status).toBe(504);
    expect(timeoutErr.category).toBe('TIMEOUT');
    expect(timeoutErr.retryable).toBe(true);

    const rateErr = classifyGeminiError(Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 }));
    expect(rateErr.status).toBe(429);
    expect(rateErr.category).toBe('RATE_LIMITED');
    expect(rateErr.retryable).toBe(true);

    const authErr = classifyGeminiError(
      Object.assign(new Error('API key AIzaSySecret123 is invalid'), { status: 403 })
    );
    expect(authErr.status).toBe(503);
    expect(authErr.category).toBe('UNCONFIGURED');
    expect(authErr.message).not.toContain('AIzaSySecret123');

    const safetyErr = classifyGeminiError(new Error('Response blocked due to safety policy'));
    expect(safetyErr.status).toBe(422);
    expect(safetyErr.category).toBe('SAFETY_BLOCKED');
    expect(safetyErr.retryable).toBe(false);
  });
});
