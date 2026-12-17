import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../..');

describe('public repository hygiene and open-source metadata', () => {
  it('provides an MIT LICENSE attributed to Victor Felipe without personal email', () => {
    const licensePath = join(REPO_ROOT, 'LICENSE');
    expect(existsSync(licensePath)).toBe(true);

    const license = readFileSync(licensePath, 'utf8');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 Victor Felipe');
    expect(license).not.toMatch(/@gmail\.com/i);
  });

  it('configures package.json, package-lock.json, and electron-builder.yml with GitHub noreply email, MIT license, and clean dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      private?: boolean;
      license?: string;
      author?: string;
      repository?: { type?: string; url?: string };
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    expect(pkg.private).toBe(true);
    expect(pkg.license).toBe('MIT');
    expect(pkg.author).toBe('Victor Felipe <162606773+VictorFelipeF@users.noreply.github.com>');
    expect(pkg.author).not.toMatch(/@gmail\.com/i);
    expect(pkg.repository).toEqual({
      type: 'git',
      url: 'https://github.com/VictorFelipeF/Editalis.git'
    });
    expect(Object.keys(pkg.scripts ?? {}).sort()).toEqual([
      'build',
      'dev',
      'dist:deb',
      'preview',
      'test',
      'typecheck'
    ]);
    expect(Object.keys(pkg.devDependencies ?? {}).sort()).toEqual([
      '@tailwindcss/vite',
      '@types/node',
      '@types/react',
      '@types/react-dom',
      '@vitejs/plugin-react',
      'electron',
      'electron-builder',
      'electron-vite',
      'tailwindcss',
      'typescript',
      'vite',
      'vitest'
    ]);

    const builderYaml = readFileSync(join(REPO_ROOT, 'electron-builder.yml'), 'utf8');
    expect(builderYaml).toContain(
      'maintainer: Victor Felipe <162606773+VictorFelipeF@users.noreply.github.com>'
    );
    expect(builderYaml).not.toMatch(/@gmail\.com/i);

    const lockfile = JSON.parse(readFileSync(join(REPO_ROOT, 'package-lock.json'), 'utf8')) as {
      packages?: Record<string, { devDependencies?: Record<string, string> }>;
    };
    expect(Object.keys(lockfile.packages?.['']?.devDependencies ?? {}).sort()).toEqual(
      Object.keys(pkg.devDependencies ?? {}).sort()
    );
  });

  it('keeps .gitignore focused on standard build, dependency, env, and local database artifacts', () => {
    const gitignore = readFileSync(join(REPO_ROOT, '.gitignore'), 'utf8');
    const lines = gitignore
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    expect(lines).toEqual([
      'node_modules/',
      'out/',
      'dist/',
      '*.db',
      '*.db-wal',
      '*.db-shm',
      '.env',
      '.env.*',
      '.vite/',
      'coverage/'
    ]);
  });

  it('provides a Portuguese README.md with app icon, setup instructions, and MIT license without personal email', () => {
    const readmePath = join(REPO_ROOT, 'README.md');
    expect(existsSync(readmePath)).toBe(true);

    const readme = readFileSync(readmePath, 'utf8');
    expect(readme).toContain('# Editalis');
    expect(readme).toContain('build/icons/128x128.png');
    expect(readme).toContain('npm run dev');
    expect(readme).toContain('npm run dist:deb');
    expect(readme).toContain('MIT');
    expect(readme).not.toMatch(/@gmail\.com/i);
  });
});
