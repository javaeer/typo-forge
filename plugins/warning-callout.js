// 示例插件：含「警告 / 注意」的段落强制用 callout 版式
// 契约：导出 name + onAnnotate/onVariant（至少其一）
module.exports = {
  name: 'warning-callout',

  onAnnotate(block, annotation) {
    const plain = (block.text || '').replace(/<[^>]+>/g, '');
    if (/警告|注意|Warning|Caution/i.test(plain)) {
      return { ...annotation, intent: 'evidence', features: [...annotation.features, 'warning'] };
    }
    return annotation;
  },

  onVariant(block, variant) {
    const plain = (block.text || '').replace(/<[^>]+>/g, '');
    if (block.type === 'paragraph' && /警告|注意|Warning|Caution/i.test(plain)) {
      return 'callout';
    }
    return variant;
  },
};
