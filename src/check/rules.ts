// A4-2：场景化内容预检规则引擎（首版：通用规则）。
// 纯规则、确定性、离线：同一输入永远产出同一报告。
// 每条诊断含：规则编号 / 严重等级 / 源码行号 / 原因 / 建议 / 是否阻止导出。
import { ContentIR, Diagnostic, DesignToken, LayoutPlan } from '../types';
import { wideTableDiagnosis } from '../layout';
import { contentUsableHeight } from '../layout';

const plain = (s: string) => s.replace(/<[^>]+>/g, '');

/** 通用规则集：对任何文稿都适用 */
export function runGeneralRules(ir: ContentIR, plan: LayoutPlan, token: DesignToken): Diagnostic[] {
  const out: Diagnostic[] = [];
  const blocks = ir.blocks;

  // GEN-001 缺标题
  if (!blocks.some((b) => b.type === 'heading' && b.level === 1)) {
    out.push({ rule: 'GEN-001', severity: 'warning', message: '缺少一级标题（封面 / 主标题）', suggestion: '用 # 开头写一行主标题', blocksExport: false });
  }

  // GEN-002 标题过长（超过约 40 字）
  for (const b of blocks) {
    if (b.type === 'heading') {
      const len = plain(b.text).length;
      if (b.level === 1 && len > 40) {
        out.push({ rule: 'GEN-002', severity: 'warning', line: b.src?.start, message: `一级标题 ${len} 字，过长`, suggestion: '拆成标题 + 副标题，或精简到 40 字内', blocksExport: false });
      }
      // GEN-003 标题层级跳跃（h1 → h3）
      if (b.level && b.level >= 3) {
        const prev = blocks[blocks.indexOf(b) - 1];
        if (prev?.type === 'heading' && prev.level && b.level - prev.level > 1) {
          out.push({ rule: 'GEN-003', severity: 'warning', line: b.src?.start, message: `标题层级从 h${prev.level} 跳到 h${b.level}`, suggestion: '补一级中间层级标题', blocksExport: false });
        }
      }
    }
  }

  // GEN-004 孤立标题：标题是页面最后一块
  plan.pages.forEach((page) => {
    if (page.length && page[page.length - 1].block.type === 'heading') {
      const b = page[page.length - 1].block;
      out.push({ rule: 'GEN-004', severity: 'warning', line: b.src?.start, message: '页尾孤立标题：本页只有标题，正文在下一页', suggestion: '缩短前文或移动分页符，让标题与正文同页', blocksExport: false });
    }
  });

  // GEN-005 未定义脚注（由 parser 的 FN-001 提供，这里不重复）

  // GEN-006 图片缺题注（alt 为空）
  for (const b of blocks) {
    if (b.type === 'image' && b.image && !plain(b.image.alt || '')) {
      out.push({ rule: 'GEN-006', severity: 'info', line: b.src?.start, message: `图片「${b.image.src}」没有题注`, suggestion: '写 ![题注](路径) 补上 alt/题注', blocksExport: false });
    }
  }

  // GEN-007 裸网址链接（正文出现 http:// 但不是 Markdown 链接）
  for (const b of blocks) {
    const t = plain(b.text);
    if (/https?:\/\//.test(t) && !/<a /.test(b.text)) {
      const at = t.match(/https?:\/\//)?.index ?? 0;
      out.push({ rule: 'GEN-007', severity: 'info', line: b.src?.start, message: `正文含裸网址（第 ${at + 1} 字符附近）`, suggestion: '用 [文字](网址) 形式，便于阅读', blocksExport: false });
    }
  }

  // GEN-008 单块溢出风险：估算高度接近可用高度
  const usable = contentUsableHeight(token);
  for (const b of blocks) {
    const slot = plan.slots.find((s) => s.block.id === b.id);
    if (slot && slot.estimated > usable * 0.95) {
      out.push({ rule: 'GEN-008', severity: 'warning', line: b.src?.start, message: `${b.type} 块估算 ${Math.round(slot.estimated)}px，接近单页上限 ${usable}px`, suggestion: '拆短该块或换用更高画幅', blocksExport: false });
    }
  }

  // GEN-009 宽表不可读
  for (const b of blocks) {
    if (b.type === 'table' && b.table) {
      const d = wideTableDiagnosis(b.table, token);
      if (d.tooWide) {
        out.push({ rule: 'GEN-009', severity: 'warning', line: b.src?.start, message: `表格 ${d.columns} 列 / 最窄列约 ${Math.round(d.minColWidth)}px，可能不可读`, suggestion: d.suggestion, blocksExport: false });
      }
    }
  }

  // B2 frontmatter：FM-001 必填字段缺失（FM-002 语法、FM-003 未定义占位符由解析/绑定期产出并合并）
  const fm = ir.meta.frontmatter;
  if (fm) {
    if (!fm.title) {
      out.push({ rule: 'FM-001', severity: 'info', line: 0, message: 'frontmatter 缺少 title 字段', suggestion: '在 --- 块里补 title: …（当前回退到一级标题）', blocksExport: false });
    }
    if (fm.series && !fm.chapter) {
      out.push({ rule: 'FM-001', severity: 'info', line: 0, message: 'frontmatter 有 series 但缺 chapter', suggestion: '连载稿建议补 chapter: …，页眉会更完整', blocksExport: false });
    }
  }

  // 合并解析期诊断（FN-001、FM-002 等）
  out.push(...(ir.diagnostics || []));
  return out;
}

/**
 * 场景规则注册表（C2 扩展点）。首版只内置通用规则；
 * 周报 / 金句 / 数据简报 / 长文规则在 v3.0 的场景包里注册，不阻塞导出。
 */
export type ScenarioId = 'general' | 'weekly' | 'quote' | 'data-brief' | 'longread';
export const SCENARIOS: ScenarioId[] = ['general', 'weekly', 'quote', 'data-brief', 'longread'];
