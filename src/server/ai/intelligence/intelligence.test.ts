import { describe, expect, it } from 'vitest';
import {
  brandContextInputSchema,
  evaluateBrandCompliance,
  formatBrandContextForPrompt,
} from './brandContextService';
import { contentUnderstandingInputSchema } from './contentUnderstandingEngine';
import { researchEngineInputSchema } from './researchEngine';
import { repurposeInputSchema } from './repurposingEngine';
import { SCRIPT_FORMATS, scriptGenerationInputSchema } from './scriptEngine';
import { strategyEngineInputSchema } from './strategyEngine';

describe('Phase 3B Content Intelligence Unit Tests', () => {
  it('validates and formats workspace Brand Context', () => {
    const brand = brandContextInputSchema.parse({
      brandName: 'ZunoWave Studio',
      brandVoice: 'Crisp, tactical, and builder-focused',
      guidelines: 'Lead with measurable outcomes.',
      targetAudience: 'SaaS Marketing Leads',
      preferredVocab: ['workflow', 'velocity'],
      restrictedVocab: ['cheap', 'hacky'],
    });

    const formatted = formatBrandContextForPrompt(brand);
    expect(formatted).toContain('Brand Name: ZunoWave Studio');
    expect(formatted).toContain('Preferred Vocabulary: workflow, velocity');
    expect(formatted).toContain('Restricted Vocabulary (NEVER USE): cheap, hacky');
  });

  it('evaluates brand compliance and penalizes restricted vocabulary', () => {
    const brand = brandContextInputSchema.parse({
      preferredVocab: ['workflow', 'velocity'],
      restrictedVocab: ['cheap', 'hacky'],
    });

    const clean = evaluateBrandCompliance(
      'Improve your production workflow and creative velocity.',
      brand
    );
    expect(clean.score).toBe(95);
    expect(clean.notes.some((n) => n.includes('Includes preferred brand vocabulary'))).toBe(true);

    const violated = evaluateBrandCompliance('This is a cheap and hacky workaround.', brand);
    expect(violated.score).toBeLessThan(70);
    expect(violated.notes.some((n) => n.includes('Restricted vocabulary detected: cheap, hacky'))).toBe(
      true
    );
  });

  it('validates Content Understanding, Research, Strategy, Script, and Repurposing schemas', () => {
    const brief = contentUnderstandingInputSchema.parse({
      projectId: '11111111-1111-4111-8111-111111111111',
      instructions: 'Create a launch breakdown for our new AI studio pipeline.',
      objective: 'Drive qualified demos',
      targetAudience: 'Creative Directors',
      platform: 'YouTube',
      language: 'English',
      format: 'YouTube Script',
      duration: '3 minutes',
      tone: 'Executive & Clear',
    });
    expect(brief.platform).toBe('YouTube');

    const research = researchEngineInputSchema.parse({
      mode: 'discover',
      topic: 'AI video production workflows',
      allowFallback: true,
    });
    expect(research.mode).toBe('discover');

    const strategy = strategyEngineInputSchema.parse({
      objective: 'Grow organic B2B pipeline',
      targetAudience: 'Marketing Leads',
      platforms: ['YouTube', 'LinkedIn'],
      persistCalendarSlots: true,
    });
    expect(strategy.platforms).toEqual(['YouTube', 'LinkedIn']);

    for (const format of SCRIPT_FORMATS) {
      const parsed = scriptGenerationInputSchema.parse({
        projectId: '11111111-1111-4111-8111-111111111111',
        format,
        topic: 'Multi-tenant AI video workflow',
      });
      expect(parsed.format).toBe(format);
    }

    const repurpose = repurposeInputSchema.parse({
      sourceType: 'youtube_video',
      sourceTitle: 'Studio Launch Walkthrough',
      sourceContent: 'Full transcript explaining how teams ship 4K explainers in under an hour.',
      targetPlatform: 'Instagram Reel',
      targetFormat: '60s vertical reel',
    });
    expect(repurpose.sourceType).toBe('youtube_video');
  });
});
