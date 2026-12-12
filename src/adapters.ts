// ⑥ 分发层：平台适配（首版聚焦 xhs，公众号为内联 HTML 预留）
import { ContentIR, DesignToken } from './types';

export type Platform = 'xhs' | 'wechat' | 'pdf';

export function platformCanvas(platform: Platform, token: DesignToken): DesignToken {
  // 首版小红书 3:4 1080×1440 与主题画布一致；不同平台在此覆盖
  switch (platform) {
    case 'xhs':
      return { ...token, canvas: { width: 1080, height: 1440 } };
    case 'wechat':
      return { ...token, canvas: { width: 1080, height: 1440 } };
    case 'pdf':
      return token;
    default:
      return token;
  }
}

export function supportedPlatforms(): string[] {
  return ['xhs', 'wechat', 'pdf'];
}
