// Browser-origin allowlist for the WebSocket upgrade (AHOY_ALLOWED_ORIGINS, comma separated).
// An entry is either an exact origin ("https://ahoy.example.com") or has "*" in the host to stand for ONE
// DNS label of letters, digits and hyphens, so "https://ahoy-*-team.vercel.app" admits every preview deployment
// of that project while "https://*.vercel.app/..." style tricks (extra dots, slashes, ports, userinfo) never match.
export type OriginRule = { exact: string } | { pattern: RegExp };

export function parseOriginRules(list: string | undefined): OriginRule[] {
  return (list ?? '').split(',').map(s => s.trim()).filter(Boolean).map((entry): OriginRule => {
    if (!entry.includes('*')) return { exact: entry };
    const src = entry.split('*').map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[a-z0-9-]+');
    return { pattern: new RegExp(`^${src}$`, 'i') };
  });
}

export function originAllowed(origin: string | undefined, rules: OriginRule[]): boolean {
  if (!origin) return false;
  return rules.some(r => ('exact' in r ? r.exact === origin : r.pattern.test(origin)));
}
