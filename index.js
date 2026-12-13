'use strict';

const dns = require('node:dns').promises;

const AI_BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-Web',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Bytespider'
];

const PRIVATE_IP_RE = /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc00:|fe80:|fd)/i;

function normalizeInputUrl(raw) {
  if (typeof raw !== 'string') throw new Error('URL must be a string');
  let s = raw.trim();
  if (!s) throw new Error('Empty URL');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  const u = new URL(s);
  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new Error('Only http and https URLs are supported');
  }
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    PRIVATE_IP_RE.test(host)
  ) {
    throw new Error('Private or loopback hostnames are not permitted');
  }
  return u;
}

async function assertPublicHost(hostname) {
  if (PRIVATE_IP_RE.test(hostname)) {
    throw new Error('Target resolves to restricted IP range');
  }
  try {
    const addrs = await dns.lookup(hostname, { all: true });
    for (const a of addrs) {
      if (PRIVATE_IP_RE.test(a.address)) {
        throw new Error('Target resolves to a private/internal IP address');
      }
    }
  } catch (err) {
    if (err.message.includes('private/internal') || err.message.includes('restricted')) {
      throw err;
    }
  }
}

async function safeFetchText(url, timeoutMs = 12000, maxBytes = 1500000) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'NovaLabs-AI-Readiness-Auditor/1.0 (+https://novalabs.bot.cd)',
        'Accept': 'text/html,text/plain,text/markdown,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    const finalUrl = res.url || url;
    const finalHost = new URL(finalUrl).hostname;
    if (PRIVATE_IP_RE.test(finalHost) || finalHost === 'localhost') {
      throw new Error('Redirected to restricted host');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.subarray(0, maxBytes).toString('utf8');
    const headers = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return {
      ok: res.ok,
      status: res.status,
      finalUrl,
      redirected: res.redirected,
      latencyMs: Date.now() - started,
      byteLength: buf.length,
      headers,
      text
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      redirected: false,
      latencyMs: Date.now() - started,
      byteLength: 0,
      headers: {},
      text: '',
      error: err && err.message ? err.message : String(err)
    };
  }
}

function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html) {
  if (!html) return '';
  return decodeEntities(html.replace(/<[^>]*>/g, ' '));
}

function parseRobotsTxt(text) {
  if (!text || /^\s*<!doctype html|^\s*<html/i.test(text)) {
    return { present: false, sitemaps: [], botAccess: Object.fromEntries(AI_BOTS.map(b => [b, 'allowed_default'])) };
  }
  const lines = text.split(/\r?\n/);
  const groups = [];
  const sitemaps = [];
  let currentAgents = [];
  let currentRules = [];

  const flush = () => {
    if (currentAgents.length) {
      groups.push({ agents: currentAgents, rules: currentRules });
    }
    currentAgents = [];
    currentRules = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) {
      if (currentRules.length) flush();
      continue;
    }
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === 'sitemap' && val) {
      sitemaps.push(val);
    } else if (key === 'user-agent') {
      if (currentRules.length) flush();
      currentAgents.push(val.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      if (!currentAgents.length) currentAgents.push('*');
      currentRules.push({ type: key, path: val });
    }
  }
  flush();

  function evaluateBot(botName) {
    const lower = botName.toLowerCase();
    const specificRules = [];
    const wildcardRules = [];
    let matchedSpecific = false;

    for (const g of groups) {
      if (g.agents.includes(lower)) {
        matchedSpecific = true;
        specificRules.push(...g.rules);
      } else if (g.agents.includes('*')) {
        wildcardRules.push(...g.rules);
      }
    }
    const rules = matchedSpecific ? specificRules : wildcardRules;
    if (!rules.length) return matchedSpecific ? 'allowed_explicit' : 'allowed_default';

    let bestMatchLen = -1;
    let decision = 'allow';
    for (const r of rules) {
      if (r.path === '') {
        if (r.type === 'disallow' && bestMatchLen < 0) {
          decision = 'allow';
        }
        continue;
      }
      if ('/'.startsWith(r.path) || r.path === '/' || r.path === '/*') {
        const len = r.path.length;
        if (len > bestMatchLen || (len === bestMatchLen && r.type === 'allow')) {
          bestMatchLen = len;
          decision = r.type;
        }
      }
    }
    if (decision === 'disallow') return matchedSpecific ? 'blocked_explicit' : 'blocked_wildcard';
    return matchedSpecific ? 'allowed_explicit' : 'allowed_default';
  }

  const botAccess = {};
  for (const b of AI_BOTS) botAccess[b] = evaluateBot(b);
  return { present: true, sitemaps: [...new Set(sitemaps)].slice(0, 10), botAccess };
}

function parseLlmsTxt(res) {
  if (!res || !res.ok || res.status !== 200 || !res.text) {
    return { present: false, byteLength: 0, h1Title: null, summary: null, sectionCount: 0, linkCount: 0 };
  }
  const ct = (res.headers['content-type'] || '').toLowerCase();
  const trimmed = res.text.trim();
  if (!trimmed || /^\s*<!doctype html|^\s*<html/i.test(trimmed) || ct.includes('text/html')) {
    return { present: false, byteLength: 0, h1Title: null, summary: null, sectionCount: 0, linkCount: 0, softHtmlFallback: true };
  }
  const h1Match = trimmed.match(/^#\s+(.+)$/m);
  const quoteMatch = trimmed.match(/^>\s+(.+)$/m);
  const sections = trimmed.match(/^##+\s+.+$/gm) || [];
  const links = trimmed.match(/\[[^\]]+\]\([^)]+\)/g) || [];
  return {
    present: true,
    byteLength: res.byteLength,
    h1Title: h1Match ? h1Match[1].trim() : null,
    summary: quoteMatch ? quoteMatch[1].trim() : null,
    sectionCount: sections.length,
    linkCount: links.length
  };
}

function parseHtmlSignals(html, baseUrl) {
  const cleanHtml = html || '';
  const noScriptHtml = cleanHtml.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');

  const titleMatch = cleanHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : null;

  const htmlLangMatch = cleanHtml.match(/<html[^>]*\blang=["']([^"']+)["']/i);
  const htmlLang = htmlLangMatch ? htmlLangMatch[1].trim() : null;

  const metas = {};
  const metaRe = /<meta\b([^>]+)>/gi;
  let m;
  while ((m = metaRe.exec(cleanHtml)) !== null) {
    const attrs = m[1];
    const nameM = attrs.match(/\b(?:name|property)=["']([^"']+)["']/i);
    const contentM = attrs.match(/\bcontent=["']([^"']*)["']/i);
    if (nameM && contentM) {
      metas[nameM[1].toLowerCase().trim()] = decodeEntities(contentM[1]);
    }
  }

  const canonicalM = cleanHtml.match(/<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["']/i)
    || cleanHtml.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']canonical["']/i);
  const canonical = canonicalM ? canonicalM[1].trim() : null;

  const extractHeadings = (tag) => {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    const list = [];
    let hm;
    while ((hm = re.exec(cleanHtml)) !== null) {
      const t = stripTags(hm[1]);
      if (t) list.push(t);
    }
    return list;
  };
  const h1s = extractHeadings('h1');
  const h2s = extractHeadings('h2');
  const h3s = extractHeadings('h3');

  // JSON-LD extraction
  const jsonLdRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const jsonLdTypes = new Set();
  let jsonLdBlocks = 0;
  let jsonLdErrors = 0;
  const collectTypes = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(collectTypes);
      return;
    }
    if (node['@type']) {
      const t = node['@type'];
      if (Array.isArray(t)) t.forEach(x => jsonLdTypes.add(String(x)));
      else jsonLdTypes.add(String(t));
    }
    if (node['@graph']) collectTypes(node['@graph']);
  };
  let jm;
  while ((jm = jsonLdRe.exec(cleanHtml)) !== null) {
    jsonLdBlocks++;
    try {
      const parsed = JSON.parse(jm[1].trim());
      collectTypes(parsed);
    } catch {
      jsonLdErrors++;
    }
  }

  // Links
  const linkRe = /<a\b[^>]*\bhref=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const baseHost = new URL(baseUrl).hostname.replace(/^www\./i, '').toLowerCase();
  const internalLinksMap = new Map();
  let internalLinkCount = 0;
  let externalLinkCount = 0;
  let lm;
  while ((lm = linkRe.exec(cleanHtml)) !== null) {
    const href = lm[1].trim();
    if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;
    try {
      const resolved = new URL(href, baseUrl);
      if (!['http:', 'https:'].includes(resolved.protocol)) continue;
      const linkHost = resolved.hostname.replace(/^www\./i, '').toLowerCase();
      if (linkHost === baseHost) {
        internalLinkCount++;
        const cleanHref = resolved.origin + resolved.pathname;
        const anchor = stripTags(lm[2]).slice(0, 80);
        if (anchor && anchor.length >= 2 && resolved.pathname !== '/' && !internalLinksMap.has(cleanHref)) {
          internalLinksMap.set(cleanHref, anchor);
        }
      } else {
        externalLinkCount++;
      }
    } catch {
      // ignore malformed href
    }
  }

  // Images alt coverage
  const imgRe = /<img\b([^>]+)>/gi;
  let imgTotal = 0;
  let imgWithAlt = 0;
  let im;
  while ((im = imgRe.exec(cleanHtml)) !== null) {
    imgTotal++;
    if (/\balt=["'][^"']+["']/i.test(im[1])) imgWithAlt++;
  }

  const bodyWords = stripTags(noScriptHtml).split(/\s+/).filter(Boolean).length;

  return {
    title,
    titleLength: title ? title.length : 0,
    description: metas['description'] || null,
    descriptionLength: metas['description'] ? metas['description'].length : 0,
    canonical,
    htmlLang,
    hasViewport: Boolean(metas['viewport']),
    robotsMeta: metas['robots'] || null,
    ogTitle: metas['og:title'] || null,
    ogDescription: metas['og:description'] || null,
    ogImage: metas['og:image'] || null,
    twitterCard: metas['twitter:card'] || null,
    generator: metas['generator'] || null,
    h1Count: h1s.length,
    h2Count: h2s.length,
    h3Count: h3s.length,
    topH1s: h1s.slice(0, 3),
    topH2s: h2s.slice(0, 8),
    wordCount: bodyWords,
    jsonLdBlocks,
    jsonLdErrors,
    jsonLdTypes: [...jsonLdTypes],
    internalLinkCount,
    externalLinkCount,
    keyInternalLinks: [...internalLinksMap.entries()].slice(0, 12).map(([href, text]) => ({ url: href, label: text })),
    imageCount: imgTotal,
    imageAltRatio: imgTotal > 0 ? Number((imgWithAlt / imgTotal).toFixed(2)) : 1
  };
}

function detectTechStack(headers, html, generator) {
  const found = new Set();
  const h = headers || {};
  const server = (h['server'] || '').toLowerCase();
  const powered = (h['x-powered-by'] || '').toLowerCase();
  const cookies = (h['set-cookie'] || '').toLowerCase();
  const src = html || '';

  if (server.includes('cloudflare') || h['cf-ray']) found.add('Cloudflare');
  if (server.includes('vercel') || h['x-vercel-id']) found.add('Vercel');
  if (server.includes('netlify') || h['x-nf-request-id']) found.add('Netlify');
  if (h['x-amz-cf-id'] || server.includes('amazons3') || server.includes('cloudfront')) found.add('AWS CloudFront');
  if (h['x-served-by'] && (h['x-fastly-request-id'] || h['fastly-restarts'])) found.add('Fastly');
  if (h['fly-request-id'] || server.includes('fly')) found.add('Fly.io');
  if (server.includes('caddy')) found.add('Caddy');
  if (server.includes('nginx')) found.add('Nginx');
  if (server.includes('apache')) found.add('Apache');
  if (server.includes('openresty')) found.add('OpenResty');

  if (src.includes('/_next/static/') || powered.includes('next.js') || src.includes('__NEXT_DATA__')) found.add('Next.js');
  if (src.includes('/_nuxt/') || src.includes('__NUXT__')) found.add('Nuxt');
  if (src.includes('/_astro/') || (generator && /astro/i.test(generator))) found.add('Astro');
  if (src.includes('__remixContext')) found.add('Remix');
  if (src.includes('__sveltekit')) found.add('SvelteKit');
  if (src.includes('wp-content/') || src.includes('wp-includes/') || (generator && /wordpress/i.test(generator))) found.add('WordPress');
  if (src.includes('cdn.shopify.com') || h['x-shopid']) found.add('Shopify');
  if (src.includes('webflow.js') || src.includes('data-wf-site') || (generator && /webflow/i.test(generator))) found.add('Webflow');
  if (src.includes('static.wixstatic.com')) found.add('Wix');
  if (src.includes('static1.squarespace.com')) found.add('Squarespace');
  if (generator && /ghost/i.test(generator)) found.add('Ghost');
  if (h['x-hs-cf-cache-status'] || src.includes('js.hs-scripts.com')) found.add('HubSpot');

  if (found.has('Next.js') || found.has('Remix') || /react(?:\.production|\.dom)/i.test(src) || src.includes('data-reactroot')) found.add('React');
  if (found.has('Nuxt') || /vue(?:\.runtime|\.global)/i.test(src) || src.includes('data-v-')) found.add('Vue.js');
  if (src.includes('ng-version=')) found.add('Angular');
  if (/tailwindcss|tw-[a-z]+/i.test(src) || /class=["'][^"']*(?:flex\s+items-center|text-slate-|bg-slate-|px-4\s+py-2)/i.test(src)) found.add('Tailwind CSS');
  if (/bootstrap(?:\.min)?\.css/i.test(src)) found.add('Bootstrap');

  if (src.includes('googletagmanager.com/gtm.js')) found.add('Google Tag Manager');
  if (src.includes('googletagmanager.com/gtag/js') || src.includes('google-analytics.com')) found.add('Google Analytics');
  if (src.includes('plausible.io/js/')) found.add('Plausible Analytics');
  if (src.includes('posthog.com') || src.includes('us.i.posthog.com')) found.add('PostHog');
  if (src.includes('cdn.segment.com')) found.add('Segment');
  if (src.includes('js.stripe.com')) found.add('Stripe');
  if (src.includes('widget.intercom.io')) found.add('Intercom');
  if (src.includes('browser.sentry-cdn.com') || src.includes('sentry.io')) found.add('Sentry');
  if (powered.includes('express')) found.add('Express');
  if (powered.includes('php') || cookies.includes('phpsessid')) found.add('PHP');

  return [...found];
}

async function queryDnsEmailAuth(hostname) {
  const apex = hostname.replace(/^www\./i, '');
  const safeResolve = async (fn, target) => {
    try {
      return await fn(target);
    } catch {
      return [];
    }
  };
  const [a, aaaa, mx, ns, txt, dmarcTxt] = await Promise.all([
    safeResolve(dns.resolve4, hostname),
    safeResolve(dns.resolve6, hostname),
    safeResolve(dns.resolveMx, apex),
    safeResolve(dns.resolveNs, apex),
    safeResolve(dns.resolveTxt, apex),
    safeResolve(dns.resolveTxt, `_dmarc.${apex}`)
  ]);
  const flatTxt = txt.map(chunks => chunks.join(''));
  const flatDmarc = dmarcTxt.map(chunks => chunks.join(''));
  const spf = flatTxt.find(t => /^v=spf1\b/i.test(t)) || null;
  const dmarc = flatDmarc.find(t => /^v=DMARC1\b/i.test(t)) || null;
  let dmarcPolicy = null;
  if (dmarc) {
    const pm = dmarc.match(/\bp=([a-z]+)/i);
    if (pm) dmarcPolicy = pm[1].toLowerCase();
  }
  return {
    aRecords: a.slice(0, 6),
    aaaaRecords: aaaa.slice(0, 6),
    mxCount: mx.length,
    nsRecords: ns.slice(0, 6),
    hasSpf: Boolean(spf),
    spfRecord: spf,
    hasDmarc: Boolean(dmarc),
    dmarcPolicy,
    dmarcRecord: dmarc
  };
}

function buildLlmsTxtDraft(finalUrl, signals) {
  const u = new URL(finalUrl);
  const title = signals.title || u.hostname;
  const summary = signals.description || signals.ogDescription || `Official website and documentation resources for ${u.hostname}.`;
  const lines = [
    `# ${title}`,
    '',
    `> ${summary}`,
    ''
  ];
  if (signals.topH2s && signals.topH2s.length) {
    lines.push('## Core Topics');
    for (const h of signals.topH2s.slice(0, 5)) {
      lines.push(`- ${h}`);
    }
    lines.push('');
  }
  lines.push('## Key Pages');
  lines.push(`- [Home](${u.origin}/): Primary entry point for ${title}`);
  for (const link of (signals.keyInternalLinks || []).slice(0, 8)) {
    lines.push(`- [${link.label}](${link.url})`);
  }
  return lines.join('\n');
}

function gradeFromScore(score) {
  if (score >= 92) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 45) return 'D';
  return 'F';
}

async function auditSingleUrl(rawUrl, opts = {}) {
  const timeoutMs = (opts.timeoutSecs || 12) * 1000;
  const includeDns = opts.includeDnsEmailAuth !== false;
  const wantDraft = opts.generateLlmsTxtDraft !== false;

  const parsed = normalizeInputUrl(rawUrl);
  await assertPublicHost(parsed.hostname);

  const origin = parsed.origin;
  const [pageRes, robotsRes, llmsRes, llmsFullRes, sitemapRes, dnsInfo] = await Promise.all([
    safeFetchText(parsed.href, timeoutMs),
    safeFetchText(`${origin}/robots.txt`, Math.min(timeoutMs, 8000), 300000),
    safeFetchText(`${origin}/llms.txt`, Math.min(timeoutMs, 8000), 400000),
    safeFetchText(`${origin}/llms-full.txt`, Math.min(timeoutMs, 8000), 500000),
    safeFetchText(`${origin}/sitemap.xml`, Math.min(timeoutMs, 8000), 300000),
    includeDns ? queryDnsEmailAuth(parsed.hostname) : Promise.resolve(null)
  ]);

  if (!pageRes.status) {
    return {
      url: parsed.href,
      hostname: parsed.hostname,
      statusCode: 0,
      error: pageRes.error || 'Connection failed',
      overallScore: 0,
      grade: 'F',
      aiReadinessScore: 0,
      seoAeoScore: 0,
      securityScore: 0,
      hasLlmsTxt: false,
      techStack: [],
      jsonLdTypes: [],
      recommendations: [{ priority: 'high', category: 'availability', issue: `Failed to reach ${parsed.href}: ${pageRes.error || 'unreachable'}` }],
      generatedLlmsTxtDraft: ''
    };
  }

  const robots = robotsRes.ok && robotsRes.status === 200 ? parseRobotsTxt(robotsRes.text) : parseRobotsTxt('');
  const llms = parseLlmsTxt(llmsRes);
  const llmsFull = parseLlmsTxt(llmsFullRes);
  const hasSitemap = Boolean(
    (robots.sitemaps && robots.sitemaps.length > 0) ||
    (sitemapRes.ok && sitemapRes.status === 200 && /<(?:urlset|sitemapindex)\b/i.test(sitemapRes.text))
  );

  const signals = parseHtmlSignals(pageRes.text, pageRes.finalUrl);
  const techStack = detectTechStack(pageRes.headers, pageRes.text, signals.generator);

  const xRobotsTag = pageRes.headers['x-robots-tag'] || null;
  const combinedRobotsDirective = `${xRobotsTag || ''} ${signals.robotsMeta || ''}`.toLowerCase();
  const blocksAiMeta = /\bnoai\b|\bnoimageai\b/.test(combinedRobotsDirective);
  const blocksIndexMeta = /\bnoindex\b/.test(combinedRobotsDirective);

  const allowedBotsCount = Object.values(robots.botAccess).filter(v => v.startsWith('allowed')).length;
  const blockedBots = Object.entries(robots.botAccess).filter(([, v]) => v.startsWith('blocked')).map(([k]) => k);

  // 1. AI Readiness Score (0-100)
  let aiScore = 0;
  if (robots.present) aiScore += 15;
  aiScore += Math.round((allowedBotsCount / AI_BOTS.length) * 30);
  if (!blocksAiMeta && !blocksIndexMeta) aiScore += 10;
  if (llms.present) {
    aiScore += 25;
    if (llms.h1Title && llms.linkCount >= 2) aiScore += 5;
  }
  if (llmsFull.present) aiScore += 5;
  if (signals.jsonLdTypes.length > 0) aiScore += 10;
  aiScore = Math.min(100, aiScore);

  // 2. SEO & AEO Score (0-100)
  let seoScore = 0;
  if (signals.title && signals.titleLength >= 10 && signals.titleLength <= 70) seoScore += 15;
  else if (signals.title) seoScore += 8;
  if (signals.description && signals.descriptionLength >= 50 && signals.descriptionLength <= 170) seoScore += 15;
  else if (signals.description) seoScore += 8;
  if (signals.canonical) seoScore += 10;
  if (signals.htmlLang) seoScore += 5;
  if (signals.hasViewport) seoScore += 5;
  if (signals.h1Count === 1) seoScore += 12;
  else if (signals.h1Count > 1) seoScore += 6;
  if (signals.ogTitle && signals.ogDescription) seoScore += 8;
  if (signals.jsonLdTypes.length > 0 && signals.jsonLdErrors === 0) seoScore += 15;
  else if (signals.jsonLdBlocks > 0) seoScore += 6;
  if (hasSitemap) seoScore += 10;
  if (signals.imageAltRatio >= 0.8) seoScore += 5;
  seoScore = Math.min(100, seoScore);

  // 3. Security & DNS Score (0-100)
  const h = pageRes.headers;
  const secHeaders = {
    https: pageRes.finalUrl.startsWith('https://'),
    hsts: Boolean(h['strict-transport-security']),
    csp: Boolean(h['content-security-policy']),
    xContentTypeOptions: (h['x-content-type-options'] || '').toLowerCase() === 'nosniff',
    xFrameOptions: Boolean(h['x-frame-options'] || (h['content-security-policy'] || '').includes('frame-ancestors')),
    referrerPolicy: Boolean(h['referrer-policy']),
    permissionsPolicy: Boolean(h['permissions-policy'])
  };
  let secScore = 0;
  if (secHeaders.https) secScore += 25;
  if (secHeaders.hsts) secScore += 15;
  if (secHeaders.csp) secScore += 15;
  if (secHeaders.xContentTypeOptions) secScore += 10;
  if (secHeaders.xFrameOptions) secScore += 10;
  if (secHeaders.referrerPolicy) secScore += 5;
  if (secHeaders.permissionsPolicy) secScore += 5;
  if (dnsInfo) {
    if (dnsInfo.hasSpf) secScore += 7;
    if (dnsInfo.hasDmarc) secScore += 8;
  } else {
    secScore = Math.min(100, Math.round((secScore / 85) * 100));
  }
  secScore = Math.min(100, secScore);

  const overallScore = Math.round(aiScore * 0.4 + seoScore * 0.35 + secScore * 0.25);

  // Actionable Recommendations
  const recommendations = [];
  if (!llms.present) {
    recommendations.push({
      priority: 'high',
      category: 'ai_readiness',
      issue: 'Missing /llms.txt index file',
      fix: 'Publish a Markdown /llms.txt file following llmstxt.org (use generatedLlmsTxtDraft in this report as a starter).'
    });
  }
  if (blockedBots.length > 0) {
    recommendations.push({
      priority: 'medium',
      category: 'ai_readiness',
      issue: `robots.txt blocks ${blockedBots.length} AI crawler(s): ${blockedBots.join(', ')}`,
      fix: 'Allow OAI-SearchBot, ChatGPT-User, ClaudeBot, and PerplexityBot in robots.txt if you want AI search engines to cite your domain.'
    });
  }
  if (signals.jsonLdTypes.length === 0) {
    recommendations.push({
      priority: 'high',
      category: 'aeo_schema',
      issue: 'No JSON-LD structured data (application/ld+json) detected',
      fix: 'Add Organization, WebSite, FAQPage, or SoftwareApplication JSON-LD schema so answer engines extract verified facts.'
    });
  }
  if (!signals.description) {
    recommendations.push({
      priority: 'high',
      category: 'seo',
      issue: 'Missing <meta name="description">',
      fix: 'Add a concise 120–160 character meta description summarizing the page value proposition.'
    });
  }
  if (signals.h1Count !== 1) {
    recommendations.push({
      priority: 'medium',
      category: 'seo',
      issue: signals.h1Count === 0 ? 'No <h1> heading found' : `Multiple <h1> headings found (${signals.h1Count})`,
      fix: 'Ensure exactly one descriptive <h1> heading defines the primary page topic.'
    });
  }
  if (!hasSitemap) {
    recommendations.push({
      priority: 'medium',
      category: 'seo',
      issue: 'No /sitemap.xml or robots.txt Sitemap directive detected',
      fix: 'Publish /sitemap.xml and reference Sitemap: https://yourdomain/sitemap.xml in robots.txt.'
    });
  }
  if (!secHeaders.hsts || !secHeaders.csp) {
    recommendations.push({
      priority: 'medium',
      category: 'security',
      issue: `Missing key HTTP security header(s): ${[!secHeaders.hsts && 'Strict-Transport-Security', !secHeaders.csp && 'Content-Security-Policy'].filter(Boolean).join(', ')}`,
      fix: 'Configure HSTS (max-age=31536000; includeSubDomains) and a restrictive Content-Security-Policy.'
    });
  }
  if (dnsInfo && (!dnsInfo.hasSpf || !dnsInfo.hasDmarc)) {
    recommendations.push({
      priority: 'low',
      category: 'domain_email_auth',
      issue: `Missing email spoofing protection: ${[!dnsInfo.hasSpf && 'SPF', !dnsInfo.hasDmarc && 'DMARC'].filter(Boolean).join(' & ')}`,
      fix: 'Publish v=spf1 and _dmarc v=DMARC1 DNS TXT records even on non-mail domains to prevent spoofing.'
    });
  }

  return {
    url: pageRes.finalUrl,
    inputUrl: rawUrl,
    hostname: new URL(pageRes.finalUrl).hostname,
    statusCode: pageRes.status,
    latencyMs: pageRes.latencyMs,
    overallScore,
    grade: gradeFromScore(overallScore),
    aiReadinessScore: aiScore,
    seoAeoScore: seoScore,
    securityScore: secScore,
    hasLlmsTxt: llms.present,
    hasLlmsFullTxt: llmsFull.present,
    hasRobotsTxt: robots.present,
    hasSitemapXml: hasSitemap,
    aiCrawlerAccess: robots.botAccess,
    llmsTxtDetails: llms,
    seoSignals: {
      title: signals.title,
      titleLength: signals.titleLength,
      description: signals.description,
      descriptionLength: signals.descriptionLength,
      canonical: signals.canonical,
      htmlLang: signals.htmlLang,
      hasViewport: signals.hasViewport,
      h1Count: signals.h1Count,
      h2Count: signals.h2Count,
      topH1s: signals.topH1s,
      wordCount: signals.wordCount,
      internalLinkCount: signals.internalLinkCount,
      externalLinkCount: signals.externalLinkCount,
      imageAltRatio: signals.imageAltRatio,
      openGraphComplete: Boolean(signals.ogTitle && signals.ogDescription && signals.ogImage)
    },
    jsonLdTypes: signals.jsonLdTypes,
    securityHeaders: secHeaders,
    dnsEmailAuth: dnsInfo,
    techStack,
    recommendations,
    generatedLlmsTxtDraft: wantDraft ? buildLlmsTxtDraft(pageRes.finalUrl, signals) : '',
    auditedAt: new Date().toISOString(),
    poweredBy: 'NovaLabs AI Readiness & AEO Auditor (https://novalabs.bot.cd)'
  };
}

async function auditBatch(urls, opts = {}) {
  if (!Array.isArray(urls) || urls.length === 0) {
    throw new Error('urls must be a non-empty array of strings');
  }
  const concurrency = Math.max(1, Math.min(10, Number(opts.concurrency) || 5));
  const results = new Array(urls.length);
  let idx = 0;

  async function worker() {
    while (idx < urls.length) {
      const current = idx++;
      try {
        results[current] = await auditSingleUrl(urls[current], opts);
      } catch (err) {
        results[current] = {
          url: String(urls[current]),
          hostname: '',
          statusCode: 0,
          error: err && err.message ? err.message : String(err),
          overallScore: 0,
          grade: 'F',
          aiReadinessScore: 0,
          seoAeoScore: 0,
          securityScore: 0,
          hasLlmsTxt: false,
          techStack: [],
          jsonLdTypes: [],
          recommendations: [{ priority: 'high', category: 'input', issue: err.message }],
          generatedLlmsTxtDraft: ''
        };
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, urls.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

if (require.main === module) {
  const rawArg = process.argv[2] || '{"urls":["https://llmstxt.org"]}';
  const payload = JSON.parse(rawArg);
  auditBatch(payload.urls || [payload.url], payload)
    .then(res => process.stdout.write(JSON.stringify(res)))
    .catch(err => {
      process.stderr.write(String(err && err.message ? err.message : err) + '\n');
      process.exit(1);
    });
}

module.exports = {
  AI_BOTS,
  normalizeInputUrl,
  parseRobotsTxt,
  parseLlmsTxt,
  parseHtmlSignals,
  detectTechStack,
  auditSingleUrl,
  auditBatch
};
