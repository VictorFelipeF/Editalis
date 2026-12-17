import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../..');
const BUILDER_CONFIG_PATH = join(REPO_ROOT, 'electron-builder.yml');
const WORKFLOW_PATH = join(REPO_ROOT, '.github/workflows/release.yml');
const README_PATH = join(REPO_ROOT, 'README.md');

function extractIndentedBlock(yaml: string, topLevelKey: string): string | null {
  const lines = yaml.split(/\r?\n/);
  const startIndex = lines.findIndex((line) => new RegExp(`^${topLevelKey}:\\s*(#.*)?$`).test(line));
  if (startIndex === -1) {
    return null;
  }

  const blockLines: string[] = [];
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) {
      blockLines.push(line);
      continue;
    }
    if (!/^\s+/.test(line)) {
      break;
    }
    blockLines.push(line);
  }

  return blockLines.join('\n');
}

function extractRunScriptBodies(workflowYaml: string): string[] {
  const lines = workflowYaml.split(/\r?\n/);
  const bodies: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const singleLineMatch = /^(\s*)(?:-\s*)?run:\s*(.+)$/.exec(line);
    if (!singleLineMatch) {
      continue;
    }

    const baseIndent = singleLineMatch[1].length + (line.trimStart().startsWith('-') ? 2 : 0);
    const rhs = singleLineMatch[2].trim();

    if (rhs === '|' || rhs === '|-' || rhs === '>' || rhs === '>-') {
      const blockLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextLine = lines[j];
        if (nextLine.trim() === '') {
          blockLines.push('');
          continue;
        }
        const indentMatch = /^(\s*)/.exec(nextLine);
        const indent = indentMatch ? indentMatch[1].length : 0;
        if (indent <= baseIndent) {
          break;
        }
        blockLines.push(nextLine);
        i = j;
      }
      bodies.push(blockLines.join('\n'));
    } else {
      bodies.push(rhs);
    }
  }

  return bodies;
}

describe('release workflow and electron-builder publish configuration', () => {
  it('configures explicit GitHub publish settings in electron-builder.yml', () => {
    expect(existsSync(BUILDER_CONFIG_PATH)).toBe(true);
    const builderYaml = readFileSync(BUILDER_CONFIG_PATH, 'utf8');
    const publishBlock = extractIndentedBlock(builderYaml, 'publish');

    expect(publishBlock).not.toBeNull();
    expect(publishBlock).toMatch(/^\s+provider:\s*github$/m);
    expect(publishBlock).toMatch(/^\s+owner:\s*VictorFelipeF$/m);
    expect(publishBlock).toMatch(/^\s+repo:\s*Editalis$/m);
    expect(builderYaml).not.toMatch(/@gmail\.com/i);
  });

  it('defines .github/workflows/release.yml with safe triggers, Node 24, permissions, and concurrency', () => {
    expect(existsSync(WORKFLOW_PATH)).toBe(true);
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');

    const onBlock = extractIndentedBlock(workflow, 'on');
    expect(onBlock).not.toBeNull();
    expect(onBlock).toMatch(/^\s+workflow_dispatch:\s*$/m);
    expect(onBlock).toMatch(/^\s+bump:\s*$/m);
    expect(onBlock).toMatch(/^\s+type:\s*choice$/m);
    expect(onBlock).toMatch(/^\s+required:\s*true$/m);
    expect(onBlock).toMatch(/^\s+default:\s*patch$/m);
    expect(onBlock).toMatch(/^\s+-\s*patch$/m);
    expect(onBlock).toMatch(/^\s+-\s*minor$/m);
    expect(onBlock).toMatch(/^\s+-\s*major$/m);
    expect(onBlock).toMatch(/^\s+push:\s*$/m);
    expect(onBlock).toMatch(/^\s+tags:\s*$/m);
    expect(onBlock).toMatch(/^\s+-\s*['"]v\*\.\*\.\*['"]$/m);

    const permissionsBlock = extractIndentedBlock(workflow, 'permissions');
    expect(permissionsBlock).not.toBeNull();
    expect(permissionsBlock).toMatch(/^\s+contents:\s*write$/m);

    const concurrencyBlock = extractIndentedBlock(workflow, 'concurrency');
    expect(concurrencyBlock).not.toBeNull();
    expect(concurrencyBlock).toMatch(/^\s+group:\s*release$/m);
    expect(concurrencyBlock).toMatch(/^\s+cancel-in-progress:\s*false$/m);

    expect(workflow).toMatch(/^\s+runs-on:\s*ubuntu-latest$/m);
    expect(workflow).toContain('actions/checkout@v4');
    expect(workflow).toMatch(/^\s+fetch-depth:\s*0$/m);
    expect(workflow).toMatch(/^\s+token:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}$/m);
    expect(workflow).toContain('actions/setup-node@v4');
    expect(workflow).toMatch(/^\s+node-version:\s*24$/m);
    expect(workflow).toMatch(/^\s+cache:\s*npm$/m);
    expect(workflow).toMatch(/^\s+(?:run:\s*)?npm ci$/m);
  });

  it('guards branch/inputs safely without interpolating ${{ inputs.* }} directly in shell scripts', () => {
    expect(existsSync(WORKFLOW_PATH)).toBe(true);
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');

    expect(workflow).toMatch(/^\s+BUMP:\s*\$\{\{\s*inputs\.bump\s*\}\}$/m);

    const runBodies = extractRunScriptBodies(workflow);
    expect(runBodies.length).toBeGreaterThan(0);
    for (const body of runBodies) {
      expect(body).not.toMatch(/\$\{\{\s*inputs\./);
      expect(body).not.toMatch(/\$\{\{\s*github\.event\./);
    }

    expect(workflow).toContain('case "$BUMP" in');
    expect(workflow).toContain('patch|minor|major)');
    expect(workflow).toContain('GITHUB_REF_NAME');
    expect(workflow).toContain('"main"');
    expect(workflow).toContain("package.json");
  });

  it('enforces test/typecheck/build gates before bumping, uses noreply git identity, and publishes deb + latest-linux.yml', () => {
    expect(existsSync(WORKFLOW_PATH)).toBe(true);
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');

    const gateIndex = workflow.indexOf('npm test && npm run typecheck && npm run build');
    const bumpIndex = workflow.indexOf('npm version "$BUMP" --no-git-tag-version');
    const distIndex = workflow.indexOf('npm run dist:deb');
    const releaseCreateIndex = workflow.indexOf('gh release create');

    expect(gateIndex).toBeGreaterThan(-1);
    expect(bumpIndex).toBeGreaterThan(gateIndex);
    expect(distIndex).toBeGreaterThan(bumpIndex);
    expect(releaseCreateIndex).toBeGreaterThan(distIndex);

    expect(workflow).toContain('git config user.name "Victor Felipe"');
    expect(workflow).toContain('git config user.email "162606773+VictorFelipeF@users.noreply.github.com"');
    expect(workflow).toContain('chore(release): v${VERSION}');
    expect(workflow).toContain('git tag -a "v${VERSION}"');
    expect(workflow).toContain('git push origin HEAD:main --follow-tags');

    expect(workflow).toContain('npm run dist:deb -- --publish never');
    expect(workflow).toContain('dist/monitor-de-estudos_${VERSION}_amd64.deb');
    expect(workflow).toContain('dist/latest-linux.yml');
    expect(workflow).toContain('monitor-de-estudos_${VERSION}_amd64.deb');

    expect(workflow).toMatch(/^\s+GH_TOKEN:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}$/m);
    expect(workflow).toContain('gh release view');
    expect(workflow).toContain('--title "Editalis');
    expect(workflow).toContain('--generate-notes');
  });

  it('documents GitHub Releases installation and one-click auto-updates in README.md', () => {
    expect(existsSync(README_PATH)).toBe(true);
    const readme = readFileSync(README_PATH, 'utf8');

    expect(readme).toContain('https://github.com/VictorFelipeF/Editalis/releases/latest');
    expect(readme).toContain('Instalar e reiniciar');
    expect(readme).toContain('.deb');
  });

  it('keeps release artifacts free of personal emails and internal references', () => {
    const privateBackupRepo = ['Editalis', 'private'].join('-');
    const internalArtifactsDir = ['.', 'superpowers'].join('');

    for (const filePath of [BUILDER_CONFIG_PATH, WORKFLOW_PATH, README_PATH]) {
      expect(existsSync(filePath)).toBe(true);
      const content = readFileSync(filePath, 'utf8');
      expect(content).not.toMatch(/@gmail\.com/i);
      expect(content).not.toContain(privateBackupRepo);
      expect(content).not.toContain(internalArtifactsDir);
    }
  });
});
