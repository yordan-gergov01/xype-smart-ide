/** One risk rule: any touched path matching a glob puts the change in at least `band`. */
export interface RiskRule {
  readonly name: string;
  readonly band: 'low' | 'medium' | 'high';
  readonly paths: readonly string[];
}

/** A word in any file or folder name, at any depth (`src/tokens/store.py`, `x/.secrets`). */
function anywhere(words: readonly string[]): string[] {
  return words.flatMap((word) => [`**/*${word}*`, `**/*${word}*/**`]);
}

/**
 * The pack's floor (brief §3.12, ADR-0044): auth and secrets, data and migrations, infra
 * and CI/CD, code that editors or git run, AI prompts and agent config, and the factory's
 * own overlay are high; dependency manifests are medium. Globs are matched in lowercase
 * on `/` paths, and `*` and `**` also match names that start with a dot. An overlay adds
 * rules; it never removes or lowers these.
 */
const DEFAULT_RISK_RULES: readonly RiskRule[] = [
  {
    name: 'auth-and-secrets',
    band: 'high',
    paths: [
      ...anywhere([
        'auth',
        'login',
        'session',
        'password',
        'token',
        'secret',
        'credential',
        'crypt',
        'cert',
        'permission',
      ]),
      ...['*.pem', '*.key', '*.crt', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*', '.env*'].map(
        (name) => `**/${name}`,
      ),
    ],
  },
  {
    name: 'data-and-migrations',
    band: 'high',
    paths: ['**/migrations/**', '**/*.sql', ...anywhere(['schema']), '**/alembic*'],
  },
  {
    name: 'infra-and-ci',
    band: 'high',
    paths: [
      '.github/**',
      '.gitlab/**',
      '.gitlab-ci*',
      '.circleci/**',
      '**/jenkinsfile*',
      '**/azure-pipelines*',
      '**/dockerfile*',
      '**/*.dockerfile',
      '**/containerfile*',
      '**/*compose*.y*ml',
      '.devcontainer/**',
      'deploy/**',
      'infra/**',
      '**/*.tf',
      '**/k8s/**',
      '**/helm/**',
    ],
  },
  {
    name: 'code-run-by-tools',
    band: 'high',
    paths: [
      '.pre-commit-config.yaml',
      '.husky/**',
      '.vscode/**',
      '**/.gitattributes',
      '.gitmodules',
      '**/.npmrc',
      '**/.yarnrc*',
      '**/pip.conf',
    ],
  },
  {
    name: 'ai-prompts-and-agents',
    band: 'high',
    paths: [
      '**/.claude/**',
      '**/claude.md',
      '**/agents.md',
      '**/contributing.md',
      '**/prompts/**',
      '**/*.prompt*',
      '**/.mcp.json',
    ],
  },
  { name: 'factory-overlay', band: 'high', paths: ['**/.factory/**'] },
  {
    name: 'dependencies',
    band: 'medium',
    paths: [
      '**/package.json',
      '**/package-lock.json',
      '**/pnpm-lock.yaml',
      '**/yarn.lock',
      '**/requirements*.txt',
      '**/requirements/**',
      '**/pyproject.toml',
      '**/setup.py',
      '**/pipfile*',
      '**/uv.lock',
      '**/poetry.lock',
      '**/go.mod',
      '**/go.sum',
      '**/cargo.toml',
      '**/cargo.lock',
      '**/gemfile*',
      '**/pom.xml',
      '**/build.gradle*',
    ],
  },
];

export function defaultRiskRules(): readonly RiskRule[] {
  return DEFAULT_RISK_RULES;
}
