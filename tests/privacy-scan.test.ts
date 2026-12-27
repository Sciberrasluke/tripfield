import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) out.push(...sourceFiles(file));
    else if (/\.ts$/.test(name)) out.push(file);
  }
  return out;
}

const source = sourceFiles('src');

describe('privacy source scan', () => {
  it('has no network, storage, cookie or dynamic-code APIs in src/', () => {
    const forbidden = /(?:\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\s*\(|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie|\bserviceWorker\b|\bcaches\.|\bnew Function\b|\beval\s*\(|\bconsole\.)/;
    const hits: string[] = [];
    for (const file of source) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (forbidden.test(line)) hits.push(`${relative('.', file)}:${index + 1}: ${line.trim()}`);
      });
    }
    expect(hits, 'src/ must not contain app network, storage, cookie or dynamic-code APIs').toEqual([]);
  });

  it('keeps the production CSP strict and same-origin apart from the Cloudflare analytics beacon', () => {
    const headers = readFileSync('public/_headers', 'utf8');
    for (const directive of [
      "default-src 'self'",
      "script-src 'self' https://static.cloudflareinsights.com",
      "style-src 'self'",
      "font-src 'self'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "worker-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
    ]) {
      expect(headers, directive).toContain(directive);
    }
    expect(headers).not.toMatch(/connect-src \*/);
    expect(headers).not.toMatch(/script-src [^;]*\*/);
  });

  it('ships no real export filename or credentials in the public tree', () => {
    // Guard the files that most often carry accidental operational detail.
    const publicTextFiles = [
      'README.md',
      'SECURITY.md',
      'public/privacy.html',
      'public/llms.txt',
      'public/how-it-works.html',
      'public/uber-trip-art.html',
      'public/bolt-trip-art.html',
      'index.html',
      'package.json',
      'docs/ARCHITECTURE.md',
      'docs/deploy.md',
      'docs/seo.md',
    ];
    const secret = /(?:BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|5CADF085)/;
    for (const file of publicTextFiles) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(secret);
    }
  });
});
