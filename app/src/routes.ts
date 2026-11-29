export const NAV = [
  ['/labs/hooks', 'Hooks'],
  ['/labs/playground', 'Playground'],
  ['/labs/how', 'How it works'],
] as const

/** Old addresses that still land somewhere: the thin Details page became How it works. */
const ALIASES: Record<string, string> = { '/labs/details': '/labs/how' }

/** The page a hash names. How it works also takes a section after it (`#/labs/how/rules`). */
export function resolveRoute(hash: string): string {
  hash = hash.replace(/^#/, '')
  if (hash === '/labs/how' || hash.startsWith('/labs/how/')) return '/labs/how'
  if (ALIASES[hash]) return ALIASES[hash]
  return NAV.find(([path]) => path === hash)?.[0] ?? NAV[0][0]
}
