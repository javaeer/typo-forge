// ⑤ 渲染层（A2 拆分后的门面）—— 外部 import 路径不变。
// HTML 生成在 ./renderer/html，浏览器/PDF 运行时在 ./renderer/runtime。
export * from './renderer/html';
export * from './renderer/runtime';
