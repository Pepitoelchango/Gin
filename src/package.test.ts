import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name?: string;
  version?: string;
  private?: boolean;
  publishConfig?: { access?: string };
  repository?: { type?: string; url?: string };
  homepage?: string;
  bugs?: string;
  scripts?: Record<string, string>;
  files?: string[];
};
const publishWorkflow = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8');

describe('npm package publication metadata', () => {
  it('prepares the scoped public package without enabling publication implicitly', () => {
    expect(packageJson.name).toBe('@pepitoelchango/gin');
    expect(packageJson.version).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    expect(packageJson.private).toBeUndefined();
    expect(packageJson.publishConfig?.access).toBe('public');
    expect(packageJson.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/Pepitoelchango/Gin.git'
    });
    expect(packageJson.homepage).toBe('https://github.com/Pepitoelchango/Gin#readme');
    expect(packageJson.bugs).toBe('https://github.com/Pepitoelchango/Gin/issues');
    expect(packageJson.scripts?.prepack).toBe('npm run build');
  });

  it('packs the exact WASM source and build correspondence inputs', () => {
    expect(packageJson.files).toEqual(
      expect.arrayContaining([
        './docs/INTEGRATION.md',
        './engine/README.md',
        './engine/versions.json',
        './engine/wasm-vips-trim.patch',
        './scripts/build-engine.sh'
      ])
    );
  });
});

describe('manual staged publish workflow contract', () => {
  it('stays manual, immutable and main-only', () => {
    expect(publishWorkflow).toContain('workflow_dispatch:');
    expect(publishWorkflow).not.toMatch(/^\s+(push|pull_request|release|create):/m);
    expect(publishWorkflow).toContain('test "$GITHUB_REF" = \'refs/heads/main\'');
    expect(publishWorkflow).toContain("if: github.ref == 'refs/heads/main'");
    expect(publishWorkflow).toContain('ubuntu-24.04');
    expect(publishWorkflow).toContain("node-version: '24.22.3'");
    expect(publishWorkflow).toContain('npm@12.2.3');
  });

  it('pins every GitHub action by full commit SHA', () => {
    const uses = publishWorkflow
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('- uses: '));
    expect(uses).toHaveLength(5);
    for (const use of uses) {
      expect(use).toMatch(/^- uses: actions\/[a-z-]+@[0-9a-f]{40}( # v6)?$/);
    }
    expect(publishWorkflow).toContain('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803');
    expect(publishWorkflow).toContain('actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38');
    expect(publishWorkflow).toContain('actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f');
    expect(publishWorkflow).toContain('actions/download-artifact@018cc2cf5baa6db3ef3c5f8a56943fffe632ef53');
  });

  it('keeps OIDC and staging minimal and separate from validation', () => {
    const validateStart = publishWorkflow.indexOf('  validate:');
    const stageStart = publishWorkflow.indexOf('  stage:');
    expect(validateStart).toBeGreaterThanOrEqual(0);
    expect(stageStart).toBeGreaterThan(validateStart);
    const validateJob = publishWorkflow.slice(validateStart, stageStart);
    const stageJob = publishWorkflow.slice(stageStart);
    const workflowDefaults = publishWorkflow.slice(0, publishWorkflow.indexOf('jobs:'));

    expect(workflowDefaults).not.toContain('id-token: write');
    expect(validateJob).toContain('permissions:');
    expect(validateJob).toContain('contents: read');
    expect(validateJob).not.toContain('id-token: write');
    expect(validateJob).toContain('tarball_sha256');
    expect(validateJob).toContain('actions/upload-artifact@');
    expect(stageJob).toContain('needs: validate');
    expect(stageJob).toContain('environment: npm-release');
    expect(stageJob).toContain('id-token: write');
    expect(stageJob).toContain('actions/download-artifact@');
    expect(stageJob).toContain('EXPECTED_SHA256');
    expect(stageJob).toContain('npm stage publish "./');
    expect(stageJob).toContain('needs.validate.outputs.tarball_name');
    expect(stageJob).not.toContain('actions/checkout@');
    expect(stageJob).not.toContain('npm test');
    expect(stageJob).not.toContain('npm ci');
  });

  it('does not publish directly, approve stages or use persistent npm credentials', () => {
    expect(publishWorkflow).not.toContain('npm publish');
    expect(publishWorkflow).not.toContain('npm stage approve');
    expect(publishWorkflow).not.toContain('NODE_AUTH_TOKEN');
    expect(publishWorkflow).not.toContain('secrets.');
    expect(publishWorkflow).toContain('npm stage publish');
  });
});
