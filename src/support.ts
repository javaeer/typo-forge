// 支持矩阵 —— 单一真相源（施工图 §27.1）
//
// 为什么要有这个文件：文档说支持、代码不支持，是最伤信任的一类 bug，
// 而且它会反复发生 —— 每加一条语法就多一处"两本账"。
// 所以支持能力只在这里写一次，三处消费：
//   1. `typoforge check` 末尾打印
//   2. Studio 右上角「支持什么」折叠面板
//   3. README 的对照表（由 tests/support.test.mjs 断言与这里逐字一致）
//
// 状态只有三档：
//   full    —— 完整支持，跨平台一致
//   partial —— 能出但有限制（必须写明限制，否则等同于 full）
//   none    —— 不支持，且**明确报错或降级到正文**，不静默
export type SupportStatus = 'full' | 'partial' | 'none';

export interface SupportRow {
  syntax: string;
  status: SupportStatus;
  note?: string;
  since?: string;
}

export const SUPPORT: SupportRow[] = [
  { syntax: '标题 / 段落 / 强调 / 删除线', status: 'full', since: 'v1.0' },
  { syntax: '有序 / 无序 / 任务列表（含嵌套与跨页续号）', status: 'full', since: 'v1.0' },
  { syntax: '表格（对齐、跨页重复表头）', status: 'full', since: 'v1.0' },
  { syntax: '代码块 / 行内代码', status: 'full', since: 'v1.0' },
  { syntax: '图片块（本地文件，编译期内嵌）', status: 'full', since: 'v1.0' },
  { syntax: '图表块 ```chart', status: 'full', since: 'v1.0' },
  { syntax: '指令块 :::stat / :::quote / :::steps', status: 'full', since: 'v1.0' },
  { syntax: '引用内表格 / 图片 / 列表 / 代码块', status: 'full', since: 'v1.2', note: '含跨页按子块拆分' },
  { syntax: '嵌套引用层级', status: 'full', since: 'v1.2', note: '最多 6 层，超出降级为纯文本并告警' },
  { syntax: '裸 URL 自动链接', status: 'full', since: 'v1.2', note: '行内代码与已有链接内不转' },
  { syntax: '行内 HTML 标签', status: 'partial', note: '一律转义后按文本显示，不解析' },
  { syntax: 'SVG 图片内的文字', status: 'partial', note: 'img 里的 SVG 用不到内嵌字体，字形来自系统字体' },
  { syntax: '==高亮== / 上标 ^x^ / 下标 ~x~', status: 'full', since: 'v1.3', note: '比较运算与删除线不会被误判' },
  { syntax: '表格列宽权重', status: 'full', since: 'v1.3', note: '按内容分配，每列 8%–82%（三列以上 55%）' },
  { syntax: '脚注 [^1]（引用上标 + 文末注）', status: 'full', since: 'v1.4', note: '编号即标签，不自动重排' },
  { syntax: '定义式列表（`术语` 换行 `: 定义`）', status: 'full', since: 'v1.4', note: '一个术语可挂多条定义' },
  { syntax: '分页符 :::page（显式另起一页）', status: 'partial', since: 'v2.1', note: '长图端（公众号/小红书）没有分页，忽略；分页平台只在当前位置提前换页，不会把内容压进一页' },
  { syntax: '公式（LaTeX）', status: 'none', note: '不排期：会引入运行时依赖与数学字体' },
  { syntax: '公众号 @font-face 内嵌', status: 'none', note: '微信编辑器会剥掉，改用字体栈' },
  { syntax: '远端图片 URL', status: 'none', note: '确定性要求，直接报错要求落盘' },
];

const LABEL: Record<SupportStatus, string> = { full: '完整', partial: '有限制', none: '不支持' };

export function supportSummary(): { total: number; full: number; partial: number; none: number } {
  const count = (s: SupportStatus) => SUPPORT.filter((r) => r.status === s).length;
  return { total: SUPPORT.length, full: count('full'), partial: count('partial'), none: count('none') };
}

/** Markdown 表格：README 与测试共用同一份生成逻辑，杜绝手抄 */
export function supportTable(): string {
  const rows = SUPPORT.map((r) => `| ${r.syntax} | ${LABEL[r.status]} | ${r.note || ''} | ${r.since || ''} |`);
  return [
    '| 语法 | 支持 | 说明 | 起始版本 |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

/** 终端输出：只列有限制与不支持的，完整支持的不刷屏 */
export function supportLines(): string[] {
  const s = supportSummary();
  const out = [`语法支持：${s.total} 项（完整 ${s.full} / 有限制 ${s.partial} / 不支持 ${s.none}）`];
  for (const r of SUPPORT.filter((x) => x.status !== 'full')) {
    out.push(`  ${r.status === 'partial' ? '△' : '×'} ${r.syntax} —— ${r.note || LABEL[r.status]}`);
  }
  return out;
}
