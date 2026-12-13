// 首屏模板（v1.3 §25.3）：4 份 md，解决"打开就是一片空白"
//
// 为什么模板比引导文案有效：新用户面对空 textarea 时不知道该写什么，
// 给一段说明他还是要猜；给一份成品，他只需要替换里面的字。
// 所以模板不是"示例"，是**第一屏** —— 打开 Studio 就先看见一张成品卡片。
//
// 文件落在 templates/ 目录（跟着包分发，用户也能 `typoforge render templates/weekly.md` 直接用），
// 这份清单只负责"哪四份 / 配哪个主题 / 一句话说明"。清单与文件必须对得上：
// tests/templates.test.mjs 会逐个渲染，缺文件或 check 不过都算失败。
import * as fs from 'fs';
import { resolveAsset, searchedHint } from './paths';

export interface StudioTemplate {
  id: string;
  name: string;
  hint: string;
  /** 点开这张模板时自动切到的主题：模板的版式与主题是一起设计的，拆开就不好看 */
  theme: string;
  file: string;
}

export const TEMPLATES: StudioTemplate[] = [
  { id: 'weekly', name: '周报', hint: '进展 / 一个数字 / 下周计划', theme: 'brief', file: 'weekly.md' },
  { id: 'quote', name: '金句卡', hint: '一句值得被放大、署名的话', theme: 'poster', file: 'quote-card.md' },
  { id: 'data', name: '数据简报', hint: '三个大数字 + 一张柱状图', theme: 'dark', file: 'data-brief.md' },
  { id: 'longread', name: '长文', hint: '标题层级 / 引用 / 表格', theme: 'editorial', file: 'long-read.md' },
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
