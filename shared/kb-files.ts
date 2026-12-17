export const KB_MAX_BYTES = 30 * 1024 * 1024;

export function isKbText(path: string): boolean {
  return /\.(?:md|markdown|txt|csv|tsv|json|yaml|yml|html?|xml|svg|log|rst|org|tex|jsonl|toml|js|ts|py|css)$/i.test(path);
}
