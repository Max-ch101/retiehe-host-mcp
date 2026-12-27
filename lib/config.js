import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DEFAULTS = {
  apiBaseUrls: [
    'https://api.retiehe.com',
    'https://api-overseas.retiehe.com',
    'https://api-eo.retiehe.com',
  ],
  userAgent: 'Mozilla/5.0 (win32) RTHHostHelper/6.2.2',
  requestTimeoutMs: 60000,
  maxRetries: 3,
  retryBackoffMs: 1000,
  maxFileBytes: 5 * 1024 * 1024, // 5MB，超过走 binary 接口
  maxConcurrentUploads: 4,
  verifyAfterDeploy: true,
};

/**
 * 加载配置。优先级：环境变量 > 配置文件 > 默认值。
 * 敏感信息（API Key）只从这里进入，绝不硬编码。
 */
export function loadConfig(overrides = {}) {
  const cfg = { ...DEFAULTS };

  // 1) 配置文件（可选）
  const cfgPath = process.env.RTH_CONFIG_PATH || path.join(__dirname, '..', 'config.json');
  let fileCfg = {};
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch (err) {
      throw new Error(`配置文件解析失败 ${cfgPath}: ${err.message}`);
    }
  }

  // 2) 环境变量
  const envCfg = {
    apiKey: process.env.RTH_API_KEY,
    domain: process.env.RTH_DOMAIN,
  };

  // 合并：env 优先，file 次之，default 兜底。
  // 遍历所有来源键（DEFAULTS + env + file），确保 apiKey/domain 等非默认键也能合入。
  const allKeys = new Set([
    ...Object.keys(cfg),
    ...Object.keys(envCfg),
    ...Object.keys(fileCfg),
  ]);
  for (const key of allKeys) {
    if (envCfg[key] !== undefined && envCfg[key] !== '') cfg[key] = envCfg[key];
    else if (fileCfg[key] !== undefined && fileCfg[key] !== '') cfg[key] = fileCfg[key];
  }

  // 显式覆盖（用于工具传入的参数）
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined && v !== null && v !== '') cfg[k] = v;
  }

  // 校验
  if (!cfg.apiKey) {
    throw new Error(
      '缺少热铁盒 API Key。请设置环境变量 RTH_API_KEY，或在 config.json 中填写 apiKey。'
    );
  }
  if (cfg.apiBaseUrls.length === 0) {
    throw new Error('apiBaseUrls 不能为空');
  }

  return cfg;
}

/** 脱敏：只显示后 4 位，其余打码 */
export function maskSecret(secret) {
  if (!secret) return '(未设置)';
  if (typeof secret !== 'string') return '***';
  if (secret.length <= 8) return '***';
  return '***' + secret.slice(-4);
}
