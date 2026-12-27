import fs from 'node:fs';
import path from 'node:path';
import { RetieheApiClient } from './api-client.js';
import {
  assertProjectDir,
  normalizeRemotePath,
  normalizeSite,
  resolveEntryFile,
} from './path-utils.js';

/** 递归扫描目录，返回所有文件的绝对路径 */
export function collectFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    const entries = fs.readdirSync(cur, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        // 跳过常见无关目录
        if (e.name === 'node_modules' || e.name === '.git') continue;
        stack.push(full);
      } else if (e.isFile()) {
        out.push(full);
      }
    }
  }
  return out;
}

/** 简单并发池 */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * 部署编排器。
 */
export class Deployer {
  constructor(cfg, client) {
    this.cfg = cfg;
    this.client = client || new RetieheApiClient(cfg);
  }

  /**
   * 部署一个项目。
   * @param {object} opts { projectPath, projectName?, entryFile?, subdir? }
   * @param {(msg:string)=>void} [onProgress] 进度回调
   */
  async deploy(opts, onProgress = () => {}) {
    const log = (m) => onProgress(m);
    const cfg = this.cfg;

    const absDir = assertProjectDir(opts.projectPath);
    const site = normalizeSite(opts.projectName || cfg.domain);
    const entry = resolveEntryFile(absDir, opts.entryFile);
    const subdir = opts.subdir ? normalizeRemotePath(opts.subdir) : '';

    log(`项目目录: ${absDir}`);
    log(`目标站点: ${site}`);
    log(`入口文件: ${entry}`);

    // 1) 收集文件
    const files = collectFiles(absDir);
    log(`发现 ${files.length} 个文件`);

    if (files.length > 1000) {
      throw new Error(
        `文件数量 ${files.length} 超过上限 1000（热铁盒 CLI 限制）。请减少文件或拆分部署。`
      );
    }

    // 2) 探测 host
    log('探测 API host...');
    await this.client.probeActiveBase(site);
    log(`API host: ${this.client.activeBase}`);

    // 3) 上传（增量写）
    const uploaded = [];
    let skipped = 0;
    let bigFiles = 0;

    await mapLimit(files, cfg.maxConcurrentUploads, async (file) => {
      const rel = normalizeRemotePath(path.relative(absDir, file));
      const remotePath = subdir ? `${subdir}/${rel}` : rel;
      const stat = fs.statSync(file);
      const buf = fs.readFileSync(file);

      if (buf.length > cfg.maxFileBytes) {
        bigFiles++;
        await this.client.writeBinaryFile(site, remotePath, buf);
      } else {
        // 文本类文件走文本接口；二进制小文件也用文本 base64? 为安全统一按内容类型处理
        const content = isTextFile(file) ? buf.toString('utf8') : buf.toString('base64');
        await this.client.writeFile(site, remotePath, content);
      }
      uploaded.push(remotePath);
    });

    log(`上传完成：${uploaded.length} 个文件，大文件 ${bigFiles} 个`);

    // 4) 部署后验证
    const url = this.client.siteUrl(site);
    let verify = null;
    if (cfg.verifyAfterDeploy) {
      log('验证部署...');
      verify = await this.verify(site, subdir ? `${subdir}/${entry}` : entry);
    }

    return {
      ok: true,
      site,
      url,
      entryFile: entry,
      subdir: subdir || null,
      uploadedCount: uploaded.length,
      bigFileCount: bigFiles,
      skippedCount: skipped,
      files: uploaded,
      verify,
      message: `部署成功：${uploaded.length} 个文件 -> ${url}`,
    };
  }

  /** 验证：请求入口 URL，返回 HTTP 状态与长度（热铁盒无真 404，需结合内容判断） */
  async verify(site, entryPath) {
    const base = await this.client.probeActiveBase(site);
    const url = this.client.siteUrl(site) + (entryPath ? entryPath : '');
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': this.client.userAgent },
      });
      const text = await resp.text();
      return {
        status: resp.status,
        contentLength: text.length,
        reachable: resp.ok,
      };
    } catch (err) {
      return { status: 0, contentLength: 0, reachable: false, error: err.message };
    }
  }

  /** 列出站点内容哈希 */
  async listSites(site) {
    const s = normalizeSite(site || this.cfg.domain);
    const data = await this.client.getSiteContent(s);
    return { site: s, url: this.client.siteUrl(s), data };
  }
}

/** 粗略判断是否为文本文件 */
function isTextFile(file) {
  const ext = path.extname(file).toLowerCase();
  const textExts = [
    '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
    '.json', '.txt', '.md', '.xml', '.svg', '.yml', '.yaml', '.php',
    '.py', '.node.js', '.map', '.webmanifest', '.csv', '.less', '.scss',
  ];
  if (textExts.includes(ext)) return true;
  return false;
}
