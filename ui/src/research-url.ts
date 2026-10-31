export function researchUrl(value: string | null | undefined) {
  if (!value) return null;
  try { const url = new URL(value); url.hash = ''; return url.href; } catch { return null; }
}
