// 主题工厂（施工图 §4.3 / §4.4）—— 一行配方派生一套主题，200 套 = 200 行配置
import * as fs from 'fs';
import * as path from 'path';
import { resolveAsset, searchedHint } from '../paths';
import { DesignToken, ThemeRecipe, LayoutRecipe } from '../types';
import { deriveRecipe, defaultRecipe, validateRecipe, densityMultiplier } from './recipe';
import { derivePalette, ensureContrast } from './color';
import { validateTheme } from '../ecosystem';

// 模数字阶（施工图 §4.3）：scale[k] = round(scale[k-1] × ratio)
// 确定性：统一 Math.round，同 ratio 同输出
export function deriveScale(base: number, ratio: number, steps = 6): number[] {
  const out = [base];
  for (let k = 1; k < steps; k++) out.push(Math.round(out[k - 1] * ratio));
  return out;
}

// 密度倍率：单一数据源来自 recipe.ts，杜绝两处常量漂移
function densityMul(recipe: LayoutRecipe) {
  const dm = densityMultiplier(recipe.density);
  return { lh: dm.lineHeightMul, gap: dm.slotGapMul, scale: dm.scaleMul, pad: dm.cardPaddingMul };
}

// 核心：配方 → 完整 DesignToken（纯函数，确定性）
export function buildTheme(recipe: ThemeRecipe, base?: DesignToken): DesignToken {
  if (typeof recipe.hue !== 'number' || recipe.hue < 0 || recipe.hue > 360) {
    throw new Error(`hue 越界：${recipe.hue}`);
  }
  const parent = base || loadBase();
  const layout = deriveRecipe(recipe.archetype, recipe.density);
  const rerrs = validateRecipe(layout);
  if (rerrs.length) throw new Error(`配方非法：${rerrs.join('; ')}`);

  // ① 配色：黄金角派生 + WCAG 自动校验（不达标提亮，不静默放过）
  const palette = derivePalette(recipe.hue, 12, parent.color.accent);
  let accent = palette[0];
  const checked = ensureContrast(accent, parent.color.bg, 4.5);
  accent = checked.hex;
  if (checked.adjusted) palette[0] = accent;

  // ② 字阶：原型比率 × 密度缩放
  const dm = densityMul(layout);
  const scale = deriveScale(Math.round(parent.type.scale[0] * dm.scale), layout.typeRatio);
  // 密度缩放同时作用于行高与留白
  const lineHeight = Math.round(parent.type.lineHeight * dm.lh * 100) / 100;
  const cardPadding = Math.round(parent.space.cardPadding * dm.pad);

  // ③ id 命名：t-h{3位色相}-{原型}-{密度}，天然唯一
  const id = `t-h${String(recipe.hue).padStart(3, '0')}-${layout.archetype}-${layout.density}`;
  const token: DesignToken = {
    ...parent,
    id,
    name: recipe.name || `${layout.archetype} · ${String(recipe.hue).padStart(3, '0')}° · ${layout.density}`,
    color: { ...parent.color, accent, palette },
    type: { ...parent.type, scale, lineHeight },
    space: { ...parent.space, cardPadding },
    // 圆角由 corner 决定：square=0, rounded=base, cut=1
    radius: layout.ornament.corner === 'square' ? 0 : layout.ornament.corner === 'cut' ? 1 : parent.radius,
    recipe: layout,
  };

  const errs = validateTheme(token);
  if (errs.length) throw new Error(`生成的主题 ${id} 非法：${errs.join('; ')}`);
  return token;
}

// 加载母版（themes/base.json）—— 可能在用户项目里，也可能在包内置目录
export function loadBase(): DesignToken {
  const file = resolveAsset('themes', 'base.json');
  if (!file) throw new Error(`找不到母版 themes/base.json\n${searchedHint('themes', 'base.json')}`);
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as DesignToken;
}

// 批量生成（施工图 §4.4）：10 色相 × 4 原型 × 5 密度 = 200 套
export const HUES = [0, 30, 60, 120, 180, 210, 240, 280, 320, 350];
export const ARCHES = ['editorial', 'swiss', 'minimal', 'bold'] as const;
export const DENSES = ['compact', 'normal', 'relaxed', 'spacious', 'airy'] as const;

export interface GenerateReport {
  total: number;
  written: string[];
  contrastAdjusted: number;
  invalid: string[];
}

export function generateThemes(outDir: string, base?: DesignToken): GenerateReport {
  const parent = base || loadBase();
  const report: GenerateReport = { total: 0, written: [], contrastAdjusted: 0, invalid: [] };
  fs.mkdirSync(outDir, { recursive: true });
  for (const hue of HUES) {
    for (const archetype of ARCHES) {
      for (const density of DENSES) {
        report.total++;
        try {
          const token = buildTheme({ base: 'base', hue, archetype, density }, parent);
          if (token.color.palette && token.color.accent !== token.color.palette[0]) {
            report.contrastAdjusted++;
          }
          const file = path.join(outDir, `${token.id}.json`);
          fs.writeFileSync(file, JSON.stringify(token, null, 2));
          report.written.push(file);
        } catch (e) {
          report.invalid.push(`${hue}/${archetype}/${density}: ${(e as Error).message}`);
        }
      }
    }
  }
  return report;
}

// 供 CLI / Studio 用：id → 配方 → 主题（老主题无 recipe 时补默认配方，视觉等价）
export function withRecipe(token: DesignToken): DesignToken {
  if (token.recipe) return token;
  return { ...token, recipe: defaultRecipe() };
}
