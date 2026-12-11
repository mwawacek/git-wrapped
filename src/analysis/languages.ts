/** Language names by file extension (lowercase, without the dot). Anything else counts as no language. */
const BY_EXTENSION: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', kts: 'Kotlin',
  swift: 'Swift', rb: 'Ruby', php: 'PHP', cs: 'C#', fs: 'F#',
  c: 'C', h: 'C', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++',
  m: 'Objective-C', mm: 'Objective-C', scala: 'Scala', dart: 'Dart',
  ex: 'Elixir', exs: 'Elixir', erl: 'Erlang', hs: 'Haskell', clj: 'Clojure', lua: 'Lua',
  r: 'R', jl: 'Julia', zig: 'Zig', nim: 'Nim', ml: 'OCaml', elm: 'Elm',
  sh: 'Shell', bash: 'Shell', zsh: 'Shell', fish: 'Shell', ps1: 'PowerShell',
  sql: 'SQL', html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'Sass', sass: 'Sass', less: 'Less',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro',
  md: 'Markdown', mdx: 'Markdown', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', xml: 'XML',
  tf: 'Terraform', graphql: 'GraphQL', gql: 'GraphQL', proto: 'Protocol Buffers',
};

const BY_NAME: Record<string, string> = {
  dockerfile: 'Dockerfile',
  makefile: 'Makefile',
};

/** The language of a file, from a fixed list; null for anything not on it. Never returns the path. */
export function languageOf(path: string): string | null {
  const base = (path.split('/').pop() ?? '').toLowerCase();
  if (BY_NAME[base]) return BY_NAME[base];
  if (base.startsWith('dockerfile.')) return 'Dockerfile';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  return BY_EXTENSION[base.slice(dot + 1)] ?? null;
}
