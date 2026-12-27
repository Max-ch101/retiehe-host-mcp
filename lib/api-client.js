import { maskSecret } from './config.js';

/**
 * =====================================================================
 * 热铁盒（Retinbox）网页托管 API 端点定义
 * =====================================================================
 * 注意：热铁盒官方文档（https://docs.retiehe.com/host/auto-deploy.html）
 * 主要描述 CLI（deno）交互，未公开完整 REST 上传文档。
 * 以下端点为「占位实现」，基于公开资料与社区实测整理，可能变化。
 * 若实际端点不同，只需改这里一处。
 *
 * 已知硬约束（违反即失败）：
 *  1. 每个请求必须带 User-Agent: Mozilla/5.0 (win32) RTHHostHelper/6.2.2
 *  2. 认证：Authorization: Bearer <API_KEY>
 *  3. path 用 "/" 分隔、不带前导斜杠
 *  4. 接口分在不同 host：api.retiehe.com 有验密钥但 /host/* 可能返 501，
 *     api-overseas / api-eo 相反，需自动探测
 * =====================================================================
 */
export const ENDPOINTS = {
  // 读取站点内容哈希（GET），用于增量判断
  siteContent: '/host/site/content',
  // 增量写入单个文件（POST）。【占位，需确认】
  // 请求体（推测）: { site, path, content } 或 multipart
  siteWrite: '/host/site/write',
  // 大文件（>5MB）上传（POST）。【占位，需确认】
  siteBinary: '/host/site/binary',
};

const UA = 'Mozilla/5.0 (win32) RTHHostHelper/6.2.2';

export class RetieheApiClient {
  /**
   * @param {object} cfg 由 loadConfig() 返回的配置对象
   */
  constructor(cfg) {
    this.cfg = cfg;
    this.apiKey = cfg.apiKey;
    this.userAgent = cfg.userAgent || UA;
    this.timeout = cfg.requestTimeoutMs;
    this.maxRetries = cfg.maxRetries;
    this.retryBackoffMs = cfg.retryBackoffMs;
    this.baseUrls = [...cfg.apiBaseUrls];
    this.activeBase = null; // 探测成功后的 host
  }

  /** 统一的请求头 */
  _headers(extra = {}) {
    return {
      'Authorization': `Bearer ${this.apiKey}`,
      'User-Agent': this.userAgent,
      'Accept': 'application/json',
      ...extra,
    };
  }

  /** 带退避的请求重试 */
  async _request(method, url, { body, headers, raw } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, this.retryBackoffMs * attempt));
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeout);
      try {
        const resp = await fetch(url, {
          method,
          headers: this._headers(headers),
          body: body ?? undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (raw) return resp;

        const text = await resp.text();
        let data;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = text;
        }

        if (!resp.ok) {
          const err = new Error(
            `HTTP ${resp.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data)}`
          );
          err.status = resp.status;
          err.data = data;
          // 501/502/503/504 网关类可重试
          if ([501, 502, 503, 504].includes(resp.status) && attempt < this.maxRetries) {
            lastErr = err;
            continue;
          }
          throw err;
        }
        return data;
      } catch (err) {
        clearTimeout(timer);
        if (err.name === 'AbortError') {
          lastErr = new Error(`请求超时（${this.timeout}ms）: ${method} ${url}`);
          if (attempt < this.maxRetries) continue;
        }
        if (attempt >= this.maxRetries) throw err;
        lastErr = err;
      }
    }
    throw lastErr;
  }

  /**
   * 探测可用的 API host。
   * 对每个候选 base 调 GET siteContent，若返回 200（非 501）即视为可用。
   */
  async probeActiveBase(site) {
    if (this.activeBase) return this.activeBase;
    let lastErr;
    for (const base of this.baseUrls) {
      try {
        const resp = await this._request(
          'GET',
          `${base}${ENDPOINTS.siteContent}?site=${encodeURIComponent(site)}`,
          { raw: true }
        );
        // 501 表示该 host 不处理 /host/*，换下一个
        if (resp.status === 501) {
          lastErr = new Error(`${base} 对 /host/* 返回 501`);
          continue;
        }
        if (resp.ok) {
          this.activeBase = base;
          return base;
        }
        lastErr = new Error(`${base} 返回 ${resp.status}`);
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(
      `无法探测到可用的热铁盒 API host（已尝试 ${this.baseUrls.join(', ')}）。最后错误: ${lastErr?.message}`
    );
  }

  /** 读取站点内容哈希 */
  async getSiteContent(site) {
    const base = await this.probeActiveBase(site);
    return this._request(
      'GET',
      `${base}${ENDPOINTS.siteContent}?site=${encodeURIComponent(site)}`
    );
  }

  /**
   * 增量写入单个文件。【占位实现】
   * 若热铁盒实际接口是 multipart 而非 JSON，请替换 body 构造。
   */
  async writeFile(site, remotePath, content) {
    const base = await this.probeActiveBase(site);
    return this._request('POST', `${base}${ENDPOINTS.siteWrite}`, {
      body: JSON.stringify({ site, path: remotePath, content }),
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /**
   * 上传二进制大文件（>5MB）。【占位实现】
   */
  async writeBinaryFile(site, remotePath, buffer) {
    const base = await this.probeActiveBase(site);
    const form = new FormData();
    form.append('site', site);
    form.append('path', remotePath);
    form.append('file', new Blob([buffer]), remotePath.split('/').pop());
    return this._request('POST', `${base}${ENDPOINTS.siteBinary}`, {
      body: form,
    });
  }

  /** 生成站点访问链接 */
  siteUrl(site) {
    const s = String(site).trim();
    if (s.includes('.')) return `https://${s}/`; // 自定义完整域名
    return `https://${s}.rth1.xyz/`; // 免费子域名（社区实测后缀，需确认）
  }
}
