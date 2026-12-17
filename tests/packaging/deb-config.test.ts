import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../..');

interface PackageJson {
  name?: string;
  author?: string;
  homepage?: string;
  desktopName?: string;
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

describe('Ubuntu .deb packaging configuration', () => {
  it('configures package.json metadata, dist:deb script, and electron-builder dependency', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as PackageJson;

    expect(pkg.name).toBe('editalis');
    expect(pkg.author).toBeTruthy();
    expect(pkg.homepage).toMatch(/^https?:\/\//);
    expect(pkg.desktopName).toBe('editalis.desktop');
    expect(pkg.scripts?.['dist:deb']).toBe('electron-vite build && electron-builder --linux deb');
    expect(pkg.devDependencies?.['electron-builder']).toBeTruthy();
  });

  it('configures electron-builder.yml with space-free internal paths, desktop metadata, icon resources, and scoped files', () => {
    const configPath = join(REPO_ROOT, 'electron-builder.yml');
    expect(existsSync(configPath)).toBe(true);

    const yaml = readFileSync(configPath, 'utf8');

    expect(yaml).toMatch(/^appId:\s*com\.editalis\.app$/m);
    expect(yaml).toMatch(/^productName:\s*editalis$/m);
    expect(yaml).toMatch(/^executableName:\s*editalis$/m);
    expect(yaml).toMatch(/^\s*-\s*from:\s*build\/icons\/512x512\.png$/m);
    expect(yaml).toMatch(/^\s*to:\s*icon\.png$/m);
    expect(yaml).toMatch(/^\s*-\s*out\/\*\*\/\*$/m);
    expect(yaml).toMatch(/^\s*-\s*package\.json$/m);
    expect(yaml).toMatch(/^\s*-\s*"?!node_modules\/\*\*\/\*"?$/m);
    expect(yaml).toMatch(/^\s*-\s*target:\s*deb$/m);
    expect(yaml).toMatch(/^\s*-\s*x64$/m);
    expect(yaml).toMatch(/^\s*icon:\s*build\/icons$/m);
    expect(yaml).toMatch(/^\s*syncDesktopName:\s*true$/m);
    expect(yaml).toMatch(/^\s*synopsis:\s*.+$/m);
    expect(yaml).toMatch(/^\s*packageName:\s*editalis$/m);
    expect(yaml).toMatch(/^\s*packageCategory:\s*education$/m);
    expect(yaml).toMatch(/^\s*-\s*"?--replaces=monitor-de-estudos"?$/m);
    expect(yaml).toMatch(/^\s*-\s*"?--conflicts=monitor-de-estudos"?$/m);
    expect(yaml).toMatch(/^\s*Name:\s*Editalis$/m);
    expect(yaml).toMatch(/^\s*StartupWMClass:\s*editalis$/m);
    expect(yaml).not.toContain('tests/');
    expect(yaml).not.toContain('docs/');
    expect(yaml).not.toContain('--no-sandbox');
  });

  it('bundles main-process npm dependencies in electron.vite.config.ts so app.asar does not need node_modules', () => {
    const viteConfig = readFileSync(join(REPO_ROOT, 'electron.vite.config.ts'), 'utf8');
    const mainBlockMatch = viteConfig.match(/main:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*preload:/);

    expect(mainBlockMatch).not.toBeNull();
    expect(mainBlockMatch?.[1]).toMatch(/externalizeDeps:\s*false/);
  });
});
