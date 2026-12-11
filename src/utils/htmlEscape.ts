const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Restrictive Content Security Policy applied via <meta http-equiv="Content-Security-Policy">
 * to isolated printable HTML documents (receipts and shift cash-up reports).
 */
export const PRINT_DOCUMENT_CSP =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'none'; object-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';";

/**
 * Null-safe HTML text escaping for dynamic values interpolated into printable
 * HTML templates. Always converts `null` and `undefined` to an empty string.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}
