import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function getMarkdownFiles() {
  const docsDir = path.join(ROOT, 'docs');
  const docsFiles = fs.existsSync(docsDir)
    ? fs
        .readdirSync(docsDir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => path.join(docsDir, f))
    : [];
  return [path.join(ROOT, 'README.md'), ...docsFiles];
}

test('config/services.example.json is valid JSON with hosts object', () => {
  const filePath = path.join(ROOT, 'config', 'services.example.json');
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  assert.ok(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
  assert.ok(parsed.hosts && typeof parsed.hosts === 'object' && !Array.isArray(parsed.hosts));
  assert.ok(Object.keys(parsed.hosts).length > 0);
});

test('all relative Markdown links in README.md and docs/*.md resolve to existing files', () => {
  const files = getMarkdownFiles();
  const linkRegex = /\[[^\]]+\]\(([^)]+)\)/g;
  const broken = [];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const dir = path.dirname(file);
    for (const match of content.matchAll(linkRegex)) {
      const raw = match[1].trim();
      if (/^(https?:|mailto:|#)/i.test(raw)) continue;
      const [targetPath] = raw.split('#');
      if (!targetPath) continue;
      const resolved = path.resolve(dir, targetPath);
      if (!fs.existsSync(resolved)) {
        broken.push(`${path.relative(ROOT, file)} -> ${raw}`);
      }
    }
  }

  assert.deepEqual(broken, [], `Broken relative Markdown links: ${broken.join(', ')}`);
});

test('Mermaid blocks in README.md and docs/*.md avoid GitHub parse pitfalls', () => {
  const files = getMarkdownFiles();
  const issues = [];
  let blockCount = 0;

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const blocks = [...content.matchAll(/```mermaid\r?\n([\s\S]*?)```/g)];
    for (const [idx, match] of blocks.entries()) {
      blockCount += 1;
      const body = match[1];
      const rel = `${path.relative(ROOT, file)}#${idx + 1}`;
      if (/<br\s*\/?>/i.test(body)) {
        issues.push(`${rel}: contains <br/> HTML tag`);
      }
      if (/\|[^"|\r\n]*[()[\]{}:][^"|\r\n]*\|/.test(body)) {
        issues.push(`${rel}: contains unquoted special characters in edge label`);
      }
      if (/^\s*sequenceDiagram/m.test(body) && /"/.test(body)) {
        issues.push(`${rel}: contains literal quotes in sequenceDiagram`);
      }
    }
  }

  assert.ok(blockCount > 0, 'Expected at least one Mermaid diagram');
  assert.deepEqual(issues, [], `Mermaid issues found: ${issues.join('; ')}`);
});
