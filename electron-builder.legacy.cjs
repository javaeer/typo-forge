// 老系统专用打包配置（macOS 10.15+）。
//
// 为什么是 .cjs 而不是 .json：
//   试过 `"extends": "./package.json"` —— electron-builder 会把整个 package.json
//   当成一份 build 配置去校验，于是 name / author / scripts 全被判为未知属性，
//   构建直接失败。所以这里显式 require 出 build 字段再展开：配置仍然只有一份
//   （package.json 里的 "build"），这里只覆盖老系统需要的三个值。
//
// 为什么钉 32.3.3：
//   Electron 32 = Chromium 128，是最后一个支持 macOS 10.15 的大版本；
//   33 起要求 macOS 11，44 起要求 13。改这个数字之前先看 docs/低版本兼容.md。
const pkg = require('./package.json');

module.exports = {
  ...pkg.build,
  electronVersion: '32.3.3',
  directories: { ...pkg.build.directories, output: 'release-legacy' },
  // 与主包同名会在同一个 Release 里打架，也让用户分不清该装哪个
  artifactName: 'TypoForge-Legacy-${version}-${arch}.${ext}',
  // 自动更新的总开关有两道：这里断掉更新源（连 latest.yml 都不生成），
  // extraMetadata 打渠道标记让运行时 decideUpdatePolicy 也跳过。
  // 两道都做是因为——10.15 客户一旦自动升到 Electron 38 主包就彻底打不开，
  // 这种错不能只靠一层防护。
  publish: null,
  extraMetadata: { ...(pkg.build.extraMetadata || {}), typoForgeChannel: 'legacy' },
};
