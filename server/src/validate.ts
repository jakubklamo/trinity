import { z } from 'zod';
import { fail } from './util.ts';
export { z };
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) fail(400, r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'INVALID');
  return (r as { data: z.infer<T> }).data;
}
