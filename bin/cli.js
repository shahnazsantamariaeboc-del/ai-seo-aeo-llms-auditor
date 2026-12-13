#!/usr/bin/env node
'use strict';

const { auditSingleUrl } = require('../index.js');

async function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log(`Usage: ai-seo-audit <url> [--json] [--draft-llms]

Audit any website for AI Search Readiness (AEO / GEO), /llms.txt, AI crawler robots.txt rules, JSON-LD schema, and security headers.

Options:
  --json         Output full machine-readable JSON report
  --draft-llms   Print auto-generated /llms.txt starter template

Cloud & Bulk Integrations:
  - Live Web UI:   https://novalabs.bot.cd
  - Apify Actor:   https://apify.com/novalabs_ai/ai-seo-aeo-llms-auditor
  - Remote MCP:    https://novalabs.bot.cd/mcp`);
    process.exit(0);
  }

  const jsonMode = args.includes('--json');
  const draftMode = args.includes('--draft-llms');
  const target = args.find((a) => !a.startsWith('-'));
  if (!target) {
    console.error('Error: Please provide a target URL.');
    process.exit(1);
  }

  const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
  const report = await auditSingleUrl(url, {
    timeoutMs: 15000,
    checkDns: true,
    generateLlmsDraft: true,
  });

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`\n=== AI Search, AEO & llms.txt Readiness Report ===`);
  console.log(`Target URL       : ${report.url} (HTTP ${report.statusCode || 'ERR'} in ${report.latencyMs}ms)`);
  console.log(`Overall Score    : ${report.overallScore}/100 (Grade: ${report.grade})`);
  console.log(`  - AI Readiness : ${report.aiReadinessScore}/100 (/llms.txt: ${report.hasLlmsTxt ? 'YES' : 'MISSING'}, /llms-full.txt: ${report.hasLlmsFullTxt ? 'YES' : 'NO'})`);
  console.log(`  - SEO / AEO    : ${report.seoAeoScore}/100 (JSON-LD types: ${(report.jsonLdTypes || []).join(', ') || 'none'})`);
  console.log(`  - Security     : ${report.securityScore}/100`);

  const blocked = Object.entries(report.aiCrawlerAccess || {})
    .filter(([, st]) => String(st).startsWith('blocked'))
    .map(([bot]) => bot);
  console.log(`  - AI Crawlers  : ${blocked.length === 0 ? 'All 10 AI search bots ALLOWED' : 'BLOCKED: ' + blocked.join(', ')}`);

  if ((report.recommendations || []).length > 0) {
    console.log(`\nPrioritized Fixes (${report.recommendations.length}):`);
    for (const rec of report.recommendations) {
      console.log(`  [${String(rec.priority).toUpperCase()}] ${rec.issue}`);
      console.log(`     -> Fix: ${rec.fix}`);
    }
  } else {
    console.log(`\nZero blocking issues detected!`);
  }

  if (draftMode && report.generatedLlmsTxtDraft) {
    console.log(`\n--- Auto-Generated /llms.txt Starter Draft ---\n${report.generatedLlmsTxtDraft}`);
  }
  console.log(`\nBulk crawl 100+ URLs via Apify Store: https://apify.com/novalabs_ai/ai-seo-aeo-llms-auditor\n`);
}

main().catch((err) => {
  console.error('Audit failed:', err.message);
  process.exit(1);
});
