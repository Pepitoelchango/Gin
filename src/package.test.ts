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
};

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
});
