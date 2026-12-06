import { z } from 'zod';

export const OUTPUT_FORMATS = ['png', 'webp', 'pdf'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

const dimension = z.number().int().positive();

/** How to render: shared by sync and (later) async requests. */
export const renderOptionsSchema = z.object({
  format: z.enum(OUTPUT_FORMATS).default('png'),
  /**
   * Size in CSS pixels. Neither: the image is cropped to the template's
   * content. Width only: that width, the content's full height. Both: exactly
   * that size.
   */
  width: dimension.optional(),
  height: dimension.optional(),
  /** Device pixel ratio for PNG and WebP: 2 gives a retina-sharp image. */
  scale: z.number().min(0.5).max(4).default(1),
  /** WebP quality. */
  quality: z.number().int().min(1).max(100).default(90),
  /** PNG/WebP without the white page background. */
  transparent: z.boolean().default(false),
  /** PDF only: a paper size instead of the content's size. */
  pageSize: z.enum(['A3', 'A4', 'A5', 'Letter', 'Legal']).optional(),
  landscape: z.boolean().default(false),
});
export type RenderOptions = z.infer<typeof renderOptionsSchema>;

export const renderRequestSchema = renderOptionsSchema.extend({
  templateId: z.uuid(),
  /** Values for the template's `{{expressions}}`. */
  data: z.record(z.string(), z.unknown()).default({}),
  /** Download name, without extension. Defaults to the template's name. */
  filename: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[\w.-]+$/, 'letters, digits, dots, dashes and underscores')
    .optional(),
});
export type RenderRequest = z.infer<typeof renderRequestSchema>;
