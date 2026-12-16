/**
 * Maps VS Code language ids to Monaco language ids. Monaco bundles a fixed set
 * of tokenizers; unknown VS Code languages gracefully fall back to plaintext.
 */

const LANGUAGE_ALIASES: Record<string, string> = {
  javascriptreact: 'javascript',
  typescriptreact: 'typescript',
  jsonc: 'json',
  json5: 'json',
  shellscript: 'shell',
  c: 'cpp',
  h: 'cpp',
  'c++': 'cpp',
  'objective-c': 'objective-c',
  'objective-cpp': 'objective-c',
  csharp: 'csharp',
  vue: 'html',
  svelte: 'html',
  astro: 'html',
  toml: 'ini',
  properties: 'ini',
  dotenv: 'ini',
  env: 'ini',
  dockerfile: 'dockerfile',
  bat: 'bat',
  cmd: 'bat',
  ps: 'powershell',
  ps1: 'powershell',
  sh: 'shell',
  zsh: 'shell',
  bash: 'shell',
  console: 'shell',
  md: 'markdown',
  yml: 'yaml',
  xml: 'xml',
  html: 'html',
  cshtml: 'razor',
  handlebars: 'handlebars',
  hbs: 'handlebars',
  'plaintext': 'plaintext',
};

/** Language ids registered by `monaco-editor` (definitions + language features). */
export const KNOWN_MONACO_LANGUAGES: ReadonlySet<string> = new Set([
  'abap', 'apex', 'azcli', 'bat', 'bicep', 'cameligo', 'clojure', 'coffee', 'cpp', 'csharp', 'csp', 'css',
  'cypher', 'dart', 'dockerfile', 'ecl', 'elixir', 'flow9', 'freemarker2', 'fsharp', 'go', 'graphql',
  'handlebars', 'hcl', 'html', 'ini', 'java', 'javascript', 'json', 'julia', 'kotlin', 'less', 'lexon', 'liquid',
  'lua', 'm3', 'markdown', 'mdx', 'mips', 'msdax', 'mysql', 'objective-c', 'pascal', 'pascaligo', 'perl',
  'pgsql', 'php', 'pla', 'postiats', 'powerquery', 'powershell', 'protobuf', 'pug', 'python', 'qsharp', 'r',
  'razor', 'redis', 'redshift', 'restructuredtext', 'ruby', 'rust', 'sb', 'scala', 'scheme', 'scss', 'shell',
  'solidity', 'sophia', 'sparql', 'sql', 'st', 'swift', 'systemverilog', 'tcl', 'twig', 'typescript', 'typespec',
  'vb', 'wgsl', 'xml', 'yaml', 'plaintext',
]);

export function resolveMonacoLanguage(
  vscodeLanguageId: string,
  registered?: ReadonlySet<string>,
): string {
  const raw = (vscodeLanguageId || 'plaintext').trim().toLowerCase();
  const aliased = LANGUAGE_ALIASES[raw] ?? raw;
  const available = registered ?? KNOWN_MONACO_LANGUAGES;
  if (available.has(aliased)) return aliased;
  if (available.has(raw)) return raw;
  return 'plaintext';
}
