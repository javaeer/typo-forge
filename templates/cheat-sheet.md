# TypoForge 速查表

## 常用选项

| 用途 | 参数 | 例子 |
| --- | --- | --- |
| 换画幅 | `--ratio` / `--size` | `--ratio 16:9` |
| 换纸张 | `--paper` | `--paper "grid:size=48"` |
| 换版式 | `--archetype` / `--density` | `--archetype swiss --density compact` |
| 调字号 | `--font-scale` / `--font-size` | `--font-size "body=36,table=24"` |
| 图片装裱 | `--image-frame` / `--image-rotate` | `--image-frame sticky --image-rotate -2` |

## 三个概念

模板
: 一份自带配套主题的 Markdown 成品，打开即改

设计主题
: 一套 DesignToken，决定字阶、配色、留白与装饰骨架

装裱帧
: 图片的外框、底色、阴影与倾斜角，纯规则生成、可复现

## 行内写法

行内代码用 `` `code` ``，强调用 **粗体** 与 *斜体*，链接用 [文档](https://github.com/javaeer/typo-forge)。
