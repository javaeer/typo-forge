// 图表引擎统一出口：解析 → SVG，纯函数、零 IO、浏览器可复用
export * from './types';
export { parseChart, validateSpec, splitCSVLine } from './parse';
export { niceTicks, domainOf, linearY, bandX, bandCenters, timelinePositions, fmtNum } from './scale';
export { palette, baseHue } from './palette';
export { textWidth, charWidth, isCJK, ellipsize, placeLabels } from './label';
export { drawShapes, textEl, escapeXml } from './shapes';
export { chartToSVG, chartHeight } from './render';
