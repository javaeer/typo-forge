#!/usr/bin/env node
// MCP Server（stdio transport，JSON-RPC 2.0，零外部依赖）
// 暴露 typoforge_render / typoforge_preview 两个工具供 Agent 调用。
import * as readline from 'readline';
import { VERSION } from './version';
import * as fs from 'fs';
import * as path from 'path';
import { assetDirs } from './paths';
import { compileToPlan, compileAndRender, loadTheme } from './compiler';
import { buildHTML } from './renderer';
import { supportedPlatforms } from './adapters';
import { parseChart, chartToSVG, chartHeight } from './chart';

// 版本号统一来自 version.ts：mcp 曾单独写着 0.5.0，而引擎是 1.0.0，客户端看到的版本是假的

// stdio 协议：所有日志走 stderr，绝不污染 stdout
const log = (...args: unknown[]) => process.stderr.write(`[typoforge-mcp] ${args.join(' ')}\n`);

interface RpcRequest {
  jsonrpc: '2.0';
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

function ok(id: number | string | undefined, result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}
function fail(id: number | string | undefined, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

const TOOLS = [
  {
    name: 'typoforge_render',
    description: '把 Markdown 渲染成图文产物（小红书卡片 PNG / 公众号 HTML / X 推文串 / PDF）。零 AI、纯规则、确定性输出。',
    inputSchema: {
      type: 'object',
      properties: {
        markdown: { type: 'string', description: 'Markdown 源文本' },
        theme: { type: 'string', description: '主题 id（editorial / swiss）或主题 JSON 路径', default: 'editorial' },
        platform: { type: 'string', enum: supportedPlatforms(), description: '输出平台', default: 'xhs' },
        outDir: { type: 'string', description: '输出目录（相对当前工作目录）' },
      },
      required: ['markdown'],
    },
  },
  {
    name: 'typoforge_preview',
    description: '生成图文卡片的 HTML 预览（不落盘），供快速查看排版效果。',
    inputSchema: {
      type: 'object',
      properties: {
        markdown: { type: 'string', description: 'Markdown 源文本' },
        theme: { type: 'string', description: '主题 id', default: 'editorial' },
      },
      required: ['markdown'],
    },
  },
  {
    name: 'typoforge_themes',
    description: '列出可用的设计系统主题。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'typoforge_chart',
    description: '把 CSV/JSON 数据渲染成确定性 SVG 图表（bar/line/pie/timeline/stacked-bar），配色与主题同源。零 AI、纯规则、矢量直出。',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['bar', 'line', 'pie', 'timeline', 'stacked-bar'], description: '图表类型，默认 bar' },
        data: { type: 'string', description: 'CSV 文本（首行表头）或 JSON 字符串' },
        theme: { type: 'string', description: '主题 id，默认 editorial' },
        title: { type: 'string', description: '图表标题（可选）' },
        width: { type: 'number', description: 'SVG 宽度，默认 900' },
      },
      required: ['data'],
    },
  },
];

// 调用工具期间静默 compiler 的 stdout 日志
async function silent<T>(fn: () => Promise<T>): Promise<T> {
  const orig = console.log;
  console.log = (...args: unknown[]) => log(...args);
  try {
    return await fn();
  } finally {
    console.log = orig;
  }
}

async function callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
  switch (name) {
    case 'typoforge_themes': {
      const seen = new Set<string>();
      const list: { id: string; name: string }[] = [];
      for (const d of assetDirs('themes')) {
        for (const f of fs.readdirSync(d).filter((n) => n.endsWith('.json'))) {
          if (seen.has(f)) continue;
          seen.add(f);
          const t = JSON.parse(fs.readFileSync(path.join(d, f), 'utf-8'));
          list.push({ id: t.id, name: t.name });
        }
      }
      return { text: JSON.stringify(list, null, 2) };
    }
    case 'typoforge_preview': {
      const token = loadTheme(String(args.theme || 'editorial'));
      const { ir, plan } = compileToPlan(String(args.markdown || ''), token, 'mcp.md');
      const total = plan.pages.length;
      const html = plan.pages.map((slots, i) => buildHTML(slots, token, i + 1, total, 1));
      return {
        text: JSON.stringify(
          { blocks: ir.blocks.length, pages: total, theme: token.id, html },
          null,
          2
        ),
      };
    }
    case 'typoforge_chart': {
      const token = loadTheme(String(args.theme || 'editorial'));
      const type = String(args.type || 'bar');
      const data = String(args.data || '');
      let raw = data;
      if (args.title && !/^\s*[{[]/.test(data)) {
        raw = `title=${args.title}\n${data}`;
      }
      const spec = parseChart(raw, 'chart ' + type);
      const w = Number(args.width || 900);
      const h = chartHeight(spec, token);
      const svg = chartToSVG(spec, token, w, h);
      return { text: JSON.stringify({ type: spec.type, categories: spec.categories.length, series: spec.series.length, width: w, height: h, svg }, null, 2) };
    }
    case 'typoforge_render': {
      const outDir = path.resolve(process.cwd(), String(args.outDir || 'output/mcp'));
      const manifest = await silent(() =>
        compileAndRenderMCP(String(args.markdown || ''), {
          theme: String(args.theme || 'editorial'),
          platform: String(args.platform || 'xhs'),
          outDir,
          source: 'mcp.md',
        })
      );
      return { text: JSON.stringify(manifest, null, 2) };
    }
    default:
      return { text: `未知工具：${name}`, isError: true };
  }
}

// 避免循环依赖：直接内联编译渲染调用
async function compileAndRenderMCP(
  md: string,
  opts: { theme: string; platform: string; outDir: string; source?: string }
) {
  const { compileAndRender } = require('./compiler');
  return compileAndRender(md, opts);
}

export function startMCP(): void {
  let buffer = '';
  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      handleLine(line);
    }
  });

  async function handleLine(line: string) {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      // 静默：stdio 上混进来的非 JSON 行（误打的日志等）直接丢弃；
      // 往协议流里回一个错误会把客户端的 JSON-RPC 解析带偏
      return;
    }
    const { id, method, params } = msg;
    // notification 无 id，不响应
    if (id === undefined) return;

    let result: any;
    switch (method) {
      case 'initialize':
        result = {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'typoforge', version: VERSION },
        };
        break;
      case 'tools/list':
        result = {
          tools: [
            {
              name: 'typoforge_render',
              description: '把 Markdown 渲染成图文产物（小红书卡片/公众号HTML/X推文串/PDF）。零AI、纯规则、确定性输出。',
              inputSchema: {
                type: 'object',
                properties: {
                  markdown: { type: 'string', description: 'Markdown 原文' },
                  theme: { type: 'string', description: '主题 id（editorial/swiss），默认 editorial' },
                  platform: { type: 'string', enum: ['xhs', 'wechat', 'x', 'pdf'], description: '输出平台，默认 xhs' },
                  outDir: { type: 'string', description: '输出目录，默认 output/mcp' },
                },
                required: ['markdown'],
              },
            },
            {
              name: 'typoforge_preview',
              description: '预览 Markdown 的排版结果，返回每页的完整 HTML（不落盘）。',
              inputSchema: {
                type: 'object',
                properties: {
                  markdown: { type: 'string', description: 'Markdown 原文' },
                  theme: { type: 'string', description: '主题 id' },
                },
                required: ['markdown'],
              },
            },
            {
              name: 'typoforge_themes',
              description: '列出可用的设计系统主题',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'typoforge_chart',
              description: '把 CSV/JSON 渲染成确定性 SVG 图表（bar/line/pie/timeline/stacked-bar），配色与主题同源，零AI矢量直出。',
              inputSchema: {
                type: 'object',
                properties: {
                  type: { type: 'string', enum: ['bar', 'line', 'pie', 'timeline', 'stacked-bar'], description: '图表类型，默认 bar' },
                  data: { type: 'string', description: 'CSV 文本（首行表头）或 JSON 字符串' },
                  theme: { type: 'string', description: '主题 id，默认 editorial' },
                  title: { type: 'string', description: '图表标题（可选）' },
                  width: { type: 'number', description: 'SVG 宽度，默认 900' },
                },
                required: ['data'],
              },
            },
          ],
        };
        break;
      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const r = await callTool(toolName, toolArgs);
          result = { content: [{ type: 'text', text: r.text }], isError: !!r.isError };
        } catch (e: any) {
          // 静默：异常已转成 isError 响应回给客户端，服务本身不中断
          result = { content: [{ type: 'text', text: e.message || String(e) }], isError: true };
        }
        break;
      }
      case 'ping':
        result = {};
        break;
      default:
        send(fail(id, -32601, `Method not found: ${method}`));
        return;
    }
    send(ok(id, result));
  }

  function send(s: string) {
    process.stdout.write(s + '\n');
  }

  log(`MCP Server 就绪 · v${VERSION} · stdio transport`);
}
