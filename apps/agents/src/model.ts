/**
 * One structured model call, for the triage agent and the arbiter's assistant: streamed, adaptive thinking, the answer
 * parsed against a schema. If the first model declines, the documented fallback model is asked with the same request;
 * a request is never reworded to get past a safeguard.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { say } from './common.js';

export const PRIMARY_MODEL = process.env.SWORN_TRIAGE_MODEL ?? 'claude-opus-5-5';
export const FALLBACK_MODEL = 'claude-opus-4-8';

export async function structured<S extends z.ZodTypeAny>(role: string, system: string, content: string, schema: S): Promise<{ model: string; value: z.infer<S> }> {
  const client = new Anthropic();
  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 16000,
      system,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: betaZodOutputFormat(schema) },
      messages: [{ role: 'user', content }],
    } as any);
    const res = await stream.finalMessage();
    if (res.stop_reason === 'refusal') {
      say(role, `${model} declined; asking the documented fallback ${FALLBACK_MODEL} with the same request`);
      continue;
    }
    const text = (res.content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('');
    return { model, value: schema.parse(JSON.parse(text)) };
  }
  throw new Error('both models declined');
}
