// 首屏场景模板（v1.3 §25.3 / v2.6 扩展）：16 张真实可用成品，按 4 个场景分组
//
// 为什么模板比引导文案有效：新用户面对空 textarea 时不知道该写什么，
// 给一段说明他还是要猜；给一份成品，他只需要替换里面的字。
// 所以模板不是"示例"，是**第一屏** —— 打开 Studio 就先看见一张成品卡片。
//
// 文件落在 templates/ 目录（跟着包分发，用户也能 `typoforge render templates/weekly.md` 直接用），
// 这份清单只负责"哪几张 / 配哪个主题 / 属于哪组 / 一句话说明"。清单与文件必须对得上：
// tests/v260-templates.test.mjs 会逐个渲染，缺文件或 check 不过都算失败。
import * as fs from 'fs';
import { resolveAsset, searchedHint } from './paths';

export interface StudioTemplate {
  id: string;
  name: string;
  hint: string;
  group: string;
  /** 点开这张模板时自动切到的主题：模板的版式与主题是一起设计的，拆开就不好看 */
  theme: string;
  file: string;
}

export const TEMPLATE_GROUPS = ['工作汇报', '知识内容', '营销展示', '生活手账'] as const;

export const TEMPLATES: StudioTemplate[] = [
  { id: 'weekly', name: '周报', hint: '进展 / 一个数字 / 下周计划', group: '工作汇报', theme: 'brief', file: 'weekly.md' },
  { id: 'monthly-review', name: '月度复盘', hint: '多组指标 / 趋势图 / 一句话结论', group: '工作汇报', theme: 'dark', file: 'monthly-review.md' },
  { id: 'meeting-notes', name: '会议纪要', hint: '议题 / 结论 / 待办分工', group: '工作汇报', theme: 'brief', file: 'meeting-notes.md' },
  { id: 'changelog', name: '更新日志', hint: '版本号 / 新增与修复 / 升级说明', group: '工作汇报', theme: 'swiss', file: 'changelog.md' },

  { id: 'longread', name: '长文', hint: '标题层级 / 引用 / 表格', group: '知识内容', theme: 'editorial', file: 'long-read.md' },
  { id: 'reading-notes', name: '读书笔记', hint: '金句 / 结构化要点 / 我的评语', group: '知识内容', theme: 'literary', file: 'reading-notes.md' },
  { id: 'tutorial', name: '技术教程', hint: '代码块 / 步骤 / 避坑提示', group: '知识内容', theme: 'dark', file: 'tutorial.md' },
  { id: 'cheat-sheet', name: '一页速查', hint: '术语定义 / 对照表 / 行内代码', group: '知识内容', theme: 'editorial', file: 'cheat-sheet.md' },
  { id: 'faq', name: '常见问题', hint: '一问一答 / 分主题整理', group: '知识内容', theme: 'warm', file: 'faq.md' },

  { id: 'quote', name: '金句卡', hint: '一句值得被放大、署名的话', group: '营销展示', theme: 'poster', file: 'quote-card.md' },
  { id: 'data', name: '数据简报', hint: '三个大数字 + 一张柱状图', group: '营销展示', theme: 'dark', file: 'data-brief.md' },
  { id: 'product-launch', name: '产品发布', hint: '主标题 / 卖点 / 行动号召', group: '营销展示', theme: 'magazine', file: 'product-launch.md' },
  { id: 'event-poster', name: '活动海报', hint: '时间地点 / 日程 / 报名方式', group: '营销展示', theme: 'poster', file: 'event-poster.md' },
  { id: 'comparison', name: '对比评测', hint: '多维度对照表 / 结论', group: '营销展示', theme: 'swiss', file: 'comparison.md' },

  { id: 'checklist', name: '清单打卡', hint: '任务列表 / 完成度 / 备注', group: '生活手账', theme: 'warm', file: 'checklist.md' },
  { id: 'photo-notes', name: '图文手账', hint: '图片装裱 / 题注 / 随笔', group: '生活手账', theme: 'magazine', file: 'photo-notes.md' },
];

/** 读模板正文；找不到就抛错并列出查找过的路径（不静默返回空串） */
export function readTemplate(id: string): { tpl: StudioTemplate; text: string } {
  const tpl = TEMPLATES.find((t) => t.id === id);
  if (!tpl) {
    throw new Error(`没有这个模板：${id}\n  可选：${TEMPLATES.map((t) => t.id).join(' / ')}`);
  }
  const file = resolveAsset('templates', tpl.file);
  if (!file) {
    throw new Error(`模板文件缺失：${tpl.file}\n${searchedHint('templates', tpl.file)}`);
  }
  return { tpl, text: fs.readFileSync(file, 'utf-8') };
}

/** 首屏默认用哪张：周报 —— 它同时含标题、列表、指令块、引用，一眼能看出"能做什么" */
export function defaultTemplate(): string {
  return TEMPLATES[0].id;
}
