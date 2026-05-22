/**
 * Document titles are plain text in every UI surface (sidebar, search results,
 * breadcrumbs, page titles). Stripping tags at the write boundary closes the
 * stored-XSS class (cat8 INPUT-001 / INPUT-004) without auditing every renderer.
 */
export function sanitizeTitle(input: string): string {
  if (typeof input !== 'string') return '';
  return input.replace(/<[^>]*>?/g, '').replace(/[<>]/g, '').trim();
}
