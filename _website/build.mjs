// node _website/build.mjs -> _website/site (the folder Netlify serves). No dependencies.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(ROOT, 'site'), HOST = 'https://inmystash.com';
const POCKET = 'M5 26.5c0-2.6 2.3-4.2 4.7-3.3C17 26 21 32 32 32s15-6 22.3-8.8c2.4-.9 4.7.7 4.7 3.3V41c0 4.6-1.9 7.5-5.8 9.5l-16.7 8.6c-2.9 1.5-6.1 1.5-9 0L10.8 50.5C6.9 48.5 5 45.6 5 41Z';
const mark = (w) => `<svg class="mark" width="${w}" height="${w}" viewBox="0 0 64 64" overflow="visible" aria-hidden="true"><g class="coin"><circle cx="32" cy="22" r="17" fill="#e2ad48"/><rect x="29.7" y="11" width="4.6" height="13" rx="2.3" fill="#5b3d12"/></g><path d="${POCKET}" fill="var(--accent)" fill-opacity=".8"/></svg>`;
const I = { down: 'M12 5v14m-6-6 6 6 6-6', cup: 'M5 9h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5Zm12 1h1.500a2.500 2.500 0 0 1 0 5H17M9 3v2m4-2v2', shield: 'M12 3 5 6v5c0 4.500 3 8 7 10 4-2 7-5.500 7-10V6Z', bag: 'M6 8h12l1 12H5Zm3 0a3 3 0 0 1 6 0', ticket: 'M4 8a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2.500a1.500 1.500 0 0 0 0 3V16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2.500a1.500 1.500 0 0 0 0-3Zm10-1v2m0 2v2m0 2v2', phone: 'M8 3h8a1.500 1.500 0 0 1 1.500 1.500v15A1.500 1.500 0 0 1 16 21H8a1.500 1.500 0 0 1-1.500-1.500v-15A1.500 1.500 0 0 1 8 3Zm3 15h2', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Zm9.500 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6', lock: 'M6 11h12v9H6Zm2.500 0V8a3.500 3.500 0 0 1 7 0v3', key: 'M8.500 19a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7Zm2.500-6 8-8m-3 3 2.500 2.500', sync: 'M5 11a7 7 0 0 1 12.500-3.500L19 9m0-5v5h-5m5 4a7 7 0 0 1-12.500 3.500L5 15m0 5v-5h5', out: 'M12 15V4m-4 4 4-4 4 4M5 14v5h14v-5' };
const icon = (n) => { if (!I[n]) throw new Error('no icon ' + n); return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[n]}"/></svg>`; };
const shell = (slug, m, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${m.title}</title>
<meta name="description" content="${m.description}">
${slug === '404' ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${HOST}/${slug === 'index' ? '' : slug}">`}
<meta property="og:title" content="${m.title}">
<meta property="og:description" content="${m.description}">
<meta property="og:image" content="${HOST}/img/share.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#faf7f1" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1b1611" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/icon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/funnel-display.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="sky" aria-hidden="true"><i></i><i></i><i></i></div>
<header><div class="wrap"><a class="brand" href="/">${mark(32)}inmystash</a><nav aria-label="Main"><a href="/pricing">Pricing</a><a href="/connect">Connect a bank</a><a href="/trust">Trust Center</a><a class="btn small" href="https://app.inmystash.com">Open the app</a></nav></div></header>
<main id="main">
${body}</main>
<footer><div class="wrap"><a class="brand" href="/">${mark(26)}inmystash</a><a href="/pricing">Pricing</a><a href="/connect">Connect a bank</a><a href="/trust">Trust Center</a><a href="/support">Support us</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/policies">Policies</a><span>© 2026 In My Stash</span></div></footer>
</body>
</html>
`;
fs.rmSync(OUT, { recursive: true, force: true }); fs.cpSync(path.join(ROOT, 'static'), OUT, { recursive: true });
const slugs = fs.readdirSync(path.join(ROOT, 'pages')).map((f) => f.replace('.html', ''));
for (const s of slugs) {
  const t = fs.readFileSync(path.join(ROOT, 'pages', s + '.html'), 'utf8'), cut = t.indexOf('\n---\n');
  const m = Object.fromEntries(t.slice(0, cut).split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  fs.writeFileSync(path.join(OUT, s + '.html'), shell(s, m, t.slice(cut + 5).replace(/\{\{i:(\w+)\}\}/g, (_, n) => icon(n)).replace(/\{\{mark:(\d+)\}\}/g, (_, n) => mark(+n))));
}
fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${HOST}/sitemap.xml\n`);
fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${slugs.filter((s) => s !== '404').map((s) => `<url><loc>${HOST}/${s === 'index' ? '' : s}</loc></url>`).join('\n')}\n</urlset>\n`);
console.log('built', slugs.length, 'pages');
