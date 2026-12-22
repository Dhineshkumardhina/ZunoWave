import { z } from 'zod';
import { withTenantDb } from '../../db/prisma.ts';

export const brandContextInputSchema = z.object({
  brandName: z.string().trim().min(1).max(160).default('ZunoWave Studio'),
  brandVoice: z.string().trim().min(1).max(300).default('Authoritative, clear, and creator-friendly'),
  guidelines: z.string().trim().max(4000).default(''),
  targetAudience: z.string().trim().min(1).max(300).default('Marketing Leads & Creators'),
  preferredVocab: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  restrictedVocab: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  contentPrefs: z.record(z.string(), z.unknown()).default({}),
});

export type BrandContextData = z.infer<typeof brandContextInputSchema>;

export async function getWorkspaceBrandContext(workspaceId: string): Promise<BrandContextData> {
  const record = await withTenantDb(workspaceId, (tx) =>
    tx.brandContext.findUnique({ where: { workspaceId } })
  );

  if (!record) {
    return brandContextInputSchema.parse({});
  }

  return {
    brandName: record.brandName,
    brandVoice: record.brandVoice,
    guidelines: record.guidelines,
    targetAudience: record.targetAudience,
    preferredVocab: Array.isArray(record.preferredVocab)
      ? record.preferredVocab.map(String)
      : [],
    restrictedVocab: Array.isArray(record.restrictedVocab)
      ? record.restrictedVocab.map(String)
      : [],
    contentPrefs:
      record.contentPrefs && typeof record.contentPrefs === 'object'
        ? (record.contentPrefs as Record<string, unknown>)
        : {},
  };
}

export async function upsertWorkspaceBrandContext(
  workspaceId: string,
  input: BrandContextData
) {
  return withTenantDb(workspaceId, (tx) =>
    tx.brandContext.upsert({
      where: { workspaceId },
      update: {
        brandName: input.brandName,
        brandVoice: input.brandVoice,
        guidelines: input.guidelines,
        targetAudience: input.targetAudience,
        preferredVocab: input.preferredVocab,
        restrictedVocab: input.restrictedVocab,
        contentPrefs: input.contentPrefs as object,
      },
      create: {
        workspaceId,
        brandName: input.brandName,
        brandVoice: input.brandVoice,
        guidelines: input.guidelines,
        targetAudience: input.targetAudience,
        preferredVocab: input.preferredVocab,
        restrictedVocab: input.restrictedVocab,
        contentPrefs: input.contentPrefs as object,
      },
    })
  );
}

export function formatBrandContextForPrompt(brand: BrandContextData): string {
  return [
    `Brand Name: ${brand.brandName}`,
    `Brand Voice: ${brand.brandVoice}`,
    `Default Target Audience: ${brand.targetAudience}`,
    brand.guidelines ? `Guidelines: ${brand.guidelines}` : '',
    brand.preferredVocab.length > 0
      ? `Preferred Vocabulary: ${brand.preferredVocab.join(', ')}`
      : '',
    brand.restrictedVocab.length > 0
      ? `Restricted Vocabulary (NEVER USE): ${brand.restrictedVocab.join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function evaluateBrandCompliance(
  text: string,
  brand: BrandContextData
): { score: number; notes: string[] } {
  const lower = text.toLowerCase();
  const notes: string[] = [];
  let score = 95;

  const violations = brand.restrictedVocab.filter(
    (term) => term.trim() && lower.includes(term.toLowerCase())
  );
  if (violations.length > 0) {
    score -= Math.min(40, violations.length * 15);
    notes.push(`Restricted vocabulary detected: ${violations.join(', ')}`);
  } else {
    notes.push('No restricted vocabulary violations detected.');
  }

  if (brand.preferredVocab.length > 0) {
    const matched = brand.preferredVocab.filter(
      (term) => term.trim() && lower.includes(term.toLowerCase())
    );
    if (matched.length === 0) {
      score -= 5;
      notes.push('Consider incorporating preferred brand terms.');
    } else {
      notes.push(`Includes preferred brand vocabulary: ${matched.join(', ')}`);
    }
  }

  return { score: Math.max(0, Math.min(100, score)), notes };
}
