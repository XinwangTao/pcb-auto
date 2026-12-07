/**
 * 字体栈：与 video/src/fonts.js 的 F 完全同值（sans = YaHei 子集，mono = ConsolaLocal），
 * @font-face 本体仍由 video/src/fonts.css 提供（entry.js 里 import 那份共享 CSS）。
 *
 * 这里不 import 共享的 fonts.js：`lib/` 到 video/src 是三层相对路径，跨棵树 import
 * 在本仓库的 Remotion 打包下解析不到具名导出（渲染时 F 会变成 undefined，
 * 报 "Cannot read properties of undefined (reading 'sans')"）。所以只同步这两个字符串常量，
 * 值一个字符都没改。
 */
export const F = {
  sans: '"YaHei", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
  mono: '"ConsolaLocal", "Consolas", "Courier New", monospace',
};
