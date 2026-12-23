// E2：导出任务并发闸门 —— 简单 FIFO，最多同时跑 max 个，其余排队（状态 queued）。
// 抽成独立模块：并发上限/排队顺序是纯逻辑，可被单测确定性验证，不必真跑浏览器。
export class ExportQueue {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly max = 2) {}

  /** 排队执行任务；前 max 个立即启动，其余按提交顺序 FIFO 等待 */
  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.running++;
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            this.running--;
            const next = this.waiting.shift();
            if (next) next();
          });
      };
      if (this.running < this.max) start();
      else this.waiting.push(start);
    });
  }

  get runningCount(): number { return this.running; }
  get queuedCount(): number { return this.waiting.length; }
}
