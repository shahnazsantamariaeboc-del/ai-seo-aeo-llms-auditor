# AI Search, AEO & `llms.txt` Readiness Auditor

Zero-dependency Node.js CLI, programmatic library, Remote MCP Server, and Cloud Apify Actor to audit any website for **AI Search Readiness**, **Answer Engine Optimization (AEO / GEO)**, `/llms.txt` specification compliance, AI crawler `robots.txt` policies (`GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`), JSON-LD structured data, and security/DNS trust signals.

- **Live Zero-Signup Web Auditor**: [https://novalabs.bot.cd](https://novalabs.bot.cd)
- **Bulk Cloud Crawler on Apify Store**: [`novalabs_ai/ai-seo-aeo-llms-auditor`](https://apify.com/novalabs_ai/ai-seo-aeo-llms-auditor)
- **n8n Workflow Handoff QA Actor**: [`novalabs_ai/flow-handoff-checklist`](https://apify.com/novalabs_ai/flow-handoff-checklist)
- **Remote Streamable HTTP MCP Server**: `https://novalabs.bot.cd/mcp`

---

## Why Audit AI Search Readiness?

ChatGPT Search, Claude Web Search, Perplexity, and Google AI Overviews rely on three technical layers that traditional SEO tools miss:

1. **AI Crawler Directives in `/robots.txt`**: Legacy WAF rules or wildcard blocks often silently block `OAI-SearchBot`, `GPTBot`, `ClaudeBot`, or `PerplexityBot`.
2. **`/llms.txt` & `/llms-full.txt` Discovery**: The [`llms.txt` standard](https://llmstxt.org/) gives LLM answer engines a clean, token-efficient Markdown index (`# H1`, `> Summary`, categorized Markdown links) instead of noisy DOM boilerplate.
3. **Entity-Rich JSON-LD Schema**: `Organization`, `SoftwareApplication`, `Product`, and `FAQPage` JSON-LD schemas dramatically increase answer citation accuracy.

---

## Quick Start (Zero-Dependency CLI)

Requires Node.js 18+ (uses native `fetch` and `node:dns`, zero `node_modules` bloat):

```bash
git clone https://github.com/shahnazsantamariaeboc-del/ai-seo-aeo-llms-auditor.git
cd ai-seo-aeo-llms-auditor

# Human-readable scorecard
node bin/cli.js https://apify.com

# Print auto-generated /llms.txt starter template for any site
node bin/cli.js https://example.com --draft-llms

# Full machine-readable JSON output for CI/CD pipelines
node bin/cli.js https://novalabs.bot.cd --json
```

### Programmatic Node.js Usage

```js
const { auditSingleUrl } = require('./index.js');

const report = await auditSingleUrl('https://novalabs.bot.cd', {
  timeoutMs: 12000,
  checkDns: true,
  generateLlmsDraft: true,
});

console.log(report.overallScore, report.grade); // 99 'A+'
console.log(report.aiCrawlerAccess);            // { GPTBot: 'allowed_explicit', ... }
```

---

## Connect as a Remote MCP Server (Claude Desktop, Cursor, Windsurf)

No local installation required — point any MCP-compatible client to our public Streamable HTTP endpoint (`https://novalabs.bot.cd/mcp`):

```json
{
  "mcpServers": {
    "novalabs-auditor": {
      "url": "https://novalabs.bot.cd/mcp"
    }
  }
}
```

### Exposed MCP Tools
- `audit_ai_search_readiness` — Full 50+ signal AI Search, AEO & `llms.txt` scorecard + ready-to-paste `/llms.txt` draft
- `inspect_n8n_workflow_handoff` — Static QA & production handoff checklist for exported n8n workflow JSONs
- `analyze_agent_trajectory_jsonl` — Detect identical-argument tool retry loops, unhandled step errors, and token spikes in agent JSONL logs
- `solana_spl_token_risk_quickcheck` — Live Solana Mainnet SPL / Token-2022 mint & freeze authority + top-holder concentration check

---

## Bulk Audits & Autonomous Agent APIs

- **Apify Store (10 to 500+ URLs per run, dataset export to CSV/JSON/Webhook)**:
  [https://apify.com/novalabs_ai/ai-seo-aeo-llms-auditor](https://apify.com/novalabs_ai/ai-seo-aeo-llms-auditor)
- **x402 v2 Micropayment APIs (Base & Solana Mainnet USDC, zero API keys)**:
  Discoverable at [`https://novalabs.bot.cd/.well-known/x402.json`](https://novalabs.bot.cd/.well-known/x402.json)

## License

MIT © [NovaLabs](https://novalabs.bot.cd)
