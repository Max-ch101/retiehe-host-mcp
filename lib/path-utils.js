import path from 'node:path';
import fs from 'node:fs';

/**
 * 归一化站点子域名：
 * 免费域名传子域名（如 "mysite"），自定义域名传完整域名。
 * 去除协议/路径/空白。
 */
export function normalizeSite(site) {
  if (!site) throw new Error('站点名称（projectName/domain）不能为空');
  let s = String(site).trim();
  s = s.replace(/^https?:\/\//i, '');
  s = s.replace(/\/.*$/, '');
  if (!s) throw new Error(`站点名称非法: "${site}"`);
  return s;
}

/**
 * 归一化路径：统一用 "/" 分隔，去前导斜杠（热铁盒硬约束）。
 * 例："/css/app.css" -> "css/app.css"
 */
export function normalizeRemotePath(p) {
  let s = String(p).replace(/\\/g, '/');
  while (s.startsWith('/')) s = s.slice(1);
  s = s.replace(/\/+/g, '/');
  while (s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

/**
 * 校验项目路径是否安全（绝对路径、存在、是目录）。
 */
export function assertProjectDir(projectPath) {
  if (!projectPath) throw new Error('projectPath 不能为空');
  const abs = path.resolve(projectPath);
  if (!fs.existsSync(abs)) throw new Error(`项目路径不存在: ${abs}`);
  if (!fs.statSync(abs).isDirectory()) throw new Error(`项目路径不是目录: ${abs}`);
  return abs;
}

/**
 * 入口文件校验。entryFile 可为 null（自动探测 index.html）。
 */
export function resolveEntryFile(dir, entryFile) {
  const candidates = entryFile
    ? [entryFile]
    : ['index.html', 'index.htm', 'index.php'];
  for (const c of candidates) {
    const p = path.join(dir, c);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return c;
  }
  throw new Error(
    `未找到入口文件（尝试 ${candidates.join(', ')}）。请显式指定 entryFile。`
  );
}
