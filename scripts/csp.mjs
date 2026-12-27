import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = 'dist/index.html';
if (!existsSync(file)) {
  console.error('csp: dist/index.html not found - run vite build first.');
  process.exit(1);
}
const html = readFileSync(file, 'utf8');
if (!html.includes('</head>')) {
  console.error('csp: dist/index.html has no </head>');
  process.exit(1);
}
if (html.includes('http-equiv="Content-Security-Policy"')) {
  console.log('csp: meta tag already present');
  process.exit(0);
}
// frame-ancestors is ignored in a <meta> CSP; it stays in public/_headers only.
// https://static.cloudflareinsights.com + connect-src 'self' allow Cloudflare's edge-injected
// anonymous Web Analytics beacon (script + same-origin /cdn-cgi/rum). The app itself still has no network code.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');
const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP}">`;
const charset = '<meta charset="utf-8">';
if (!html.includes(charset)) {
  console.error('csp: dist/index.html has no charset meta');
  process.exit(1);
}
// Directly after <meta charset> so it precedes every script and stylesheet.
const out = html.replace(charset, `${charset}\n  ${meta}`);
const m = out.indexOf('http-equiv="Content-Security-Policy"');
if (m === -1 || (out.includes('<script') && m > out.indexOf('<script'))) {
  console.error('csp: meta must be placed before any script');
  process.exit(1);
}
writeFileSync(file, out, 'utf8');
console.log('csp: meta injected after <meta charset> in dist/index.html');
