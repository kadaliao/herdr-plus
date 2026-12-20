// 让 Node 把 mod 里的 "herdr"、"gpui-kit"、"gpui-base" 解析到这里的假模块：
//   node --import ./test/stubs/register.mjs --test test/
import { registerHooks } from 'node:module';

const STUBS = { herdr: './herdr.mjs', 'gpui-kit': './gpui-kit.mjs', 'gpui-base': './gpui-base.mjs' };

registerHooks({
  resolve(specifier, context, next) {
    if (STUBS[specifier]) return { url: new URL(STUBS[specifier], import.meta.url).href, shortCircuit: true };
    return next(specifier, context);
  },
  // mod 文件是 .js 的 ES 模块，仓库里没有 package.json 告诉 Node 这一点。
  load(url, context, next) {
    if (url.includes('/mods/bots/') && url.endsWith('.js')) return next(url, { ...context, format: 'module' });
    return next(url, context);
  },
});
