import { z } from 'zod';

const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(
    /^[a-z0-9][a-z0-9._-]*$/,
    'lowercase letters, digits, dots, dashes and underscores',
  );

/** The template's HTML, with Handlebars expressions (`{{name}}`). */
const html = z.string().min(1);

export const createTemplateSchema = z.object({ name, html });
export type CreateTemplate = z.infer<typeof createTemplateSchema>;

export const updateTemplateSchema = z
  .object({ name, html })
  .partial()
  .refine((body) => body.name !== undefined || body.html !== undefined, {
    message: 'give name, html or both',
  });
export type UpdateTemplate = z.infer<typeof updateTemplateSchema>;

export const templateIdSchema = z.uuid();

/** Fills unsaved HTML with data, for a live preview while editing. */
export const previewSchema = z.object({
  html,
  data: z.record(z.string(), z.unknown()).default({}),
});
export type Preview = z.infer<typeof previewSchema>;
