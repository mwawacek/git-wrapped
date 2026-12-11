/** Lockfiles that the patterns below do not catch. */
const LOCK_FILES = new Set(['npm-shrinkwrap.json', 'packages.lock.json', 'go.sum', 'bun.lockb']);
/** `*.lock` (yarn, Cargo, uv, Podfile, ...) and `*-lock.json/yaml/yml` (npm, pnpm, ...). */
const LOCK_PATTERN = /(\.lock|-lock\.json|-lock\.ya?ml)$/;

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'vendor',
  'out',
  'coverage',
  '.next',
  '__snapshots__',
  'target',
]);

const IGNORED_SUFFIXES = ['.min.js', '.min.css', '.map', '.snap'];

/** Whether a file counts towards line statistics (lockfiles, build output and snapshots do not). */
export function isCountedFile(path: string): boolean {
  const segments = path.replaceAll('\\', '/').split('/').filter(Boolean);
  const name = segments.pop() ?? '';
  if (LOCK_FILES.has(name) || LOCK_PATTERN.test(name)) return false;
  if (segments.some((segment) => IGNORED_DIRS.has(segment))) return false;
  return !IGNORED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}
