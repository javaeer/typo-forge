# 三步做出确定性图文卡片

:::steps 从零到出图
把正文写成 Markdown，标题分级、列表与表格照常用
选一张场景模板或设计主题，需要时加画幅、纸张与配色参数
运行 render 命令出图，同一份稿在任意机器上双次渲染字节一致
:::

## 最小可运行示例

```bash
typoforge render weekly.md --theme brief --platform xhs -o output
```

## 给图片加装裱

独占一行的图片后面可以跟一段参数，写便利贴还是拍立得由你定：

```markdown
![咖啡与手账](./coffee.png){frame=sticky,tone=yellow,rotate=-3}
```

> 避坑：图片路径只用本地文件，远端图会让同一份源码在不同时刻产出不同字节。
