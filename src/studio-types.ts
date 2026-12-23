// 源文件写回的共享错误类型（独立成文件，避免 studio ↔ compiler ↔ export-stage 循环依赖）
export class SourceConflictError extends Error {
  readonly code = 'SOURCE_CONFLICT';
  readonly currentHash: string;
  constructor(currentHash: string) {
    super('源文件已被外部修改，拒绝覆盖');
    this.currentHash = currentHash;
  }
}
