import { Type, type Schema } from '@google/genai';
import { z } from 'zod';

export const modelTierSchema = z.enum(['fast', 'reasoning', 'long_form']);

export const aiResearchRequestSchema = z.object({
  mode: z.enum(['discover', 'chat']).default('chat'),
  prompt: z.string().trim().min(1, 'Please provide a research prompt.').max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'agent']).or(z.string()),
        text: z.string().max(600),
      })
    )
    .max(12)
    .default([]),
  modelTier: modelTierSchema.optional(),
  model: z.string().trim().max(64).optional(),
});

export const aiScriptRequestSchema = z.object({
  instruction: z.string().trim().min(1, 'Please enter a revision instruction.').max(1000),
  scenes: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        indexLabel: z.string().min(1).max(32),
        timeRange: z.string().min(1).max(32),
        title: z.string().max(200),
        visualDirection: z.string().max(1200),
        narration: z.string().max(2000),
      })
    )
    .min(1, 'At least one script scene is required.')
    .max(12),
  config: z.record(z.string(), z.unknown()).default({}),
  modelTier: modelTierSchema.optional(),
  model: z.string().trim().max(64).optional(),
});

export const researchFindingsResponseSchema = z.object({
  findings: z
    .array(
      z.object({
        topic: z.string().min(1).max(160),
        angle: z.string().min(1).max(300),
        trendScore: z.string().min(1).max(32),
        relevance: z.string().min(1).max(32),
        competition: z.enum(['Low', 'Medium', 'High']),
      })
    )
    .min(1)
    .max(5),
});

export const scriptRevisionResponseSchema = z.object({
  summary: z.string().min(1).max(300),
  updatedScenes: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        indexLabel: z.string().min(1).max(32),
        timeRange: z.string().min(1).max(32),
        title: z.string().min(1).max(200),
        visualDirection: z.string().min(1).max(1500),
        narration: z.string().min(1).max(2500),
      })
    )
    .min(1)
    .max(12),
});

/** Native Gemini SDK structured output schemas */
export const GEMINI_RESEARCH_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    findings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          angle: { type: Type.STRING },
          trendScore: { type: Type.STRING },
          relevance: { type: Type.STRING },
          competition: { type: Type.STRING, enum: ['Low', 'Medium', 'High'] },
        },
        required: ['topic', 'angle', 'trendScore', 'relevance', 'competition'],
      },
    },
  },
  required: ['findings'],
};

export const GEMINI_SCRIPT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    updatedScenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          indexLabel: { type: Type.STRING },
          timeRange: { type: Type.STRING },
          title: { type: Type.STRING },
          visualDirection: { type: Type.STRING },
          narration: { type: Type.STRING },
        },
        required: ['id', 'indexLabel', 'timeRange', 'title', 'visualDirection', 'narration'],
      },
    },
  },
  required: ['summary', 'updatedScenes'],
};
