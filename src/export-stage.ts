// 导出阶段与结构化错误码（v2.4.0 B5）
// 纯规则、确定性：错误码稳定，用户语言解释 + 路径/行号 + 建议 + 技术详情一应俱全。
import { LayoutOverflowError } from './layout';
import { SourceConflictError } from './studio-types';

export type ExportErrorCode =
  | 'BROWSER_MISSING' | 'BROWSER_DOWNLOAD_FAILED' | 'ASSET_NOT_FOUND'
  | 'FONT_MISSING_GLYPH' | 'OUTPUT_NOT_WRITABLE' | 'INVALID_MARKDOWN'
  | 'LAYOUT_OVERFLOW' | 'RENDER_FAILED' | 'PACKAGE_FAILED' | 'SOURCE_CONFLICT'
  | 'UNKNOWN';

export interface ExportStage {
  stage: string;      // 检查环境 / 编译 / 分页 / 渲染 / 生成产物 / 打包 / 完成
  detail: string;
  pct: number;        // 0-100
}

export interface ExportErrorInfo {
  code: ExportErrorCode;
  title: string;
  message: string;
  suggestion: string;
  pathOrLine?: string;
  technical?: string;
}

/** 把任意异常归类为稳定的错误码与可操作建议（不静默、不裸抛堆栈给用户） */
export function classifyExportError(e: unknown): ExportErrorInfo {
  const err = e as { code?: string; message?: string; detail?: Record<string, unknown> } | null;
  const msg = String(err?.message || e || '未知错误');
  const technical = msg.slice(0, 1200);

  if (err instanceof LayoutOverflowError || err?.code === 'LAYOUT_OVERFLOW' || /超出单页|无法拆分的超高块/.test(msg)) {
    const d = err?.detail || {};
    return {
      code: 'LAYOUT_OVERFLOW', title: '内容超高，无法安全分页',
      message: msg,
      suggestion: '拆短该块、换更高画幅，或降低密度档；本引擎拒绝静默截断内容',
      pathOrLine: d.line !== undefined ? `第 ${Number(d.line) + 1} 行` : undefined,
      technical,
    };
  }
  if (err instanceof SourceConflictError || err?.code === 'SOURCE_CONFLICT') {
    return { code: 'SOURCE_CONFLICT', title: '源文件已被外部修改', message: msg, suggestion: '先查看差异，确认后再决定是否强制覆盖（会先备份）', technical };
  }
  if (/找不到图片|找不到主题|找不到字体|找不到主题|ENOENT/.test(msg)) {
    return { code: 'ASSET_NOT_FOUND', title: '引用的本地资源不存在', message: msg, suggestion: '把图片放到 Markdown 同目录，或改用绝对路径；远端图片不支持', technical };
  }
  // C19：下载失败必须先判 —— 旧顺序里 BROWSER_MISSING 的宽匹配（含「浏览器」）会先吃掉它
  if (/BROWSER_DOWNLOAD_FAILED|下载.*失败|DOWNLOAD_FAILED/i.test(msg)) {
    return { code: 'BROWSER_DOWNLOAD_FAILED', title: '渲染引擎下载失败', message: msg, suggestion: '检查网络后重试，或安装系统 Chrome/Edge 走兼容通道', technical };
  }
  if (/BROWSER_MISSING|渲染引擎|Chromium|playwright/i.test(msg)) {
    return { code: 'BROWSER_MISSING', title: '渲染引擎不可用', message: msg, suggestion: '运行 typoforge doctor 检查；或执行 pnpm exec playwright install chromium', technical };
  }
  if (/EACCES|EPERM|ENOSPC|只读|read-only|权限/.test(msg)) {
    return { code: 'OUTPUT_NOT_WRITABLE', title: '输出目录不可写', message: msg, suggestion: '改用「文稿/TypoForge」等有写权限的目录，或检查磁盘空间', technical };
  }
  if (/指令块未闭合|未知指令块|解析失败/.test(msg)) {
    return { code: 'INVALID_MARKDOWN', title: 'Markdown 语法有误', message: msg, suggestion: '按提示补齐收尾的 :::，或修正块语法', technical };
  }
  if (/缺字|无字形/.test(msg)) {
    return { code: 'FONT_MISSING_GLYPH', title: '存在缺字', message: msg, suggestion: '切换内置字体或扩展子集', technical };
  }
  return { code: 'RENDER_FAILED', title: '导出失败', message: msg, suggestion: '复制下方诊断信息排查，或重试一次', technical };
}
