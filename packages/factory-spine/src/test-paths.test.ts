import { expect, it } from 'vitest';

import { isTestPath } from '#spine/test-paths.ts';

it.each([
  'src/a.test.ts',
  'src/a.property.test.ts',
  'tests/support/runs.py',
  'server/tests/unit/test_a.py',
  'server/conftest.py',
  'src/testing/fake-runner.ts',
  'src/__snapshots__/a.test.ts.snap',
  'pkg/thing_test.go',
  'pkg/testdata/in.json',
  'app/src/ThingTest.java',
  'lib/thing_spec.rb',
  'spec/models/user.rb',
  'src/app.config.spec.ts',
  'src/jest.test.ts',
  'tests/test_dockerfile.py',
  'tests/fixtures/app/package.json',
  'pkg/testdata/go.mod',
  'MyApp.Tests/ThingTests.cs',
])('lets the test writer write %s', (path) => {
  expect(isTestPath(path)).toBe(true);
});

it.each([
  'src/a.ts',
  'src/contest.ts',
  'src/latest/a.ts',
  'README.md',
  'package.json',
  'tests/package.json',
  'tests/vitest.config.ts',
  'e2e/tsconfig.json',
  'tests/pytest.ini',
  'tests/jest.config.json',
  'tests/vitest.workspace.ts',
  'tests/karma.conf.js',
  'tests/Makefile',
  'tests/requirements.txt',
  'tests/pnpm-lock.yaml',
  'tests/go.mod',
  'docker-compose.test.yml',
  'deploy/values-test.yaml',
  'api/openapi-spec.json',
  'spec/openapi.yaml',
  '.github/tests/a.test.ts',
  'tests/.npmrc',
  'tests/.factory/checks.sh',
])('keeps the test writer away from %s', (path) => {
  expect(isTestPath(path)).toBe(false);
});
