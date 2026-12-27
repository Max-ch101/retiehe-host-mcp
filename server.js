#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig, maskSecret } from './lib/config.js';
import { Deployer } from './lib/deployer.js';

// 日志走 stderr，避免污染 stdio 协议通道
const log = (...args) => console.error('[retiehe-mcp]', ...args);

let cfg;
try {
  cfg = loadConfig();
} catch (err) {
  log('配置加载失败:', err.message);
  process.exit(1);
}

const server = new McpServer({
  name: 'retiehe-host-mcp',
  version: '1.0.0',
});

/**
 * 工具：部署项目到热铁盒网页托管
 */
server.registerTool(
  'retiehe_deploy',
  {
    title: '部署网页项目到热铁盒',
    description:
      '将本地网页项目（源码或构建产物目录）上传并部署到热铁盒网页托管。' +
      '增量写入，不删除站点上已有文件。返回部署状态与访问链接。',
    inputSchema: {
      projectPath: z
        .string()
        .describe('项目根目录或构建产物目录的绝对路径'),
      projectName: z
        .string()
        .optional()
        .describe('站点子域名（免费域名）或完整域名；缺省使用配置中的 domain'),
      entryFile: z
        .string()
        .optional()
        .describe('入口文件，如 index.html；缺省自动探测'),
      subdir: z
        .string()
        .optional()
        .describe('部署到站点的子目录（可选），增量写入不删除其他文件'),
    },
  },
  async (args) => {
    const deployer = new Deployer(cfg);
    try {
      const result = await deployer.deploy(
        {
          projectPath: args.projectPath,
          projectName: args.projectName,
          entryFile: args.entryFile,
          subdir: args.subdir,
        },
        (m) => log(m)
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      const detail = sanitizeError(err);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              { ok: false, error: detail.message, hint: detail.hint },
              null,
              2
            ),
          },
        ],
        isError: true,
      };
    }
  }
);

/**
 * 工具：列出站点内容
 */
server.registerTool(
  'retiehe_list_sites',
  {
    title: '查询站点内容',
    description:
      '查询指定站点的内容哈希列表，用于判断站点上是否已有其他项目、做增量部署决策。',
    inputSchema: {
      site: z
        .string()
        .optional()
        .describe('站点子域名或完整域名；缺省使用配置中的 domain'),
    },
  },
  async (args) => {
    const deployer = new Deployer(cfg);
    try {
      const result = await deployer.listSites(args.site);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      const detail = sanitizeError(err);
      return {
        content: [
          { type: 'text', text: JSON.stringify({ ok: false, error: detail.message }, null, 2) },
        ],
        isError: true,
      };
    }
  }
);

/**
 * 工具：查询部署/站点状态
 */
server.registerTool(
  'retiehe_get_status',
  {
    title: '查询站点状态',
    description: '查询站点内容与访问链接，返回部署状态信息。',
    inputSchema: {
      site: z
        .string()
        .optional()
        .describe('站点子域名或完整域名；缺省使用配置中的 domain'),
    },
  },
  async (args) => {
    const deployer = new Deployer(cfg);
    try {
      const site = args.site || cfg.domain;
      const result = await deployer.listSites(site);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                site: result.site,
                url: result.url,
                apiKeyMasked: maskSecret(cfg.apiKey),
                content: result.data,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      const detail = sanitizeError(err);
      return {
        content: [
          { type: 'text', text: JSON.stringify({ ok: false, error: detail.message }, null, 2) },
        ],
        isError: true,
      };
    }
  }
);

/** 错误脱敏：确保 API Key 不出现在错误信息里 */
function sanitizeError(err) {
  let msg = err?.message || String(err);
  if (cfg?.apiKey) {
    msg = msg.replaceAll(cfg.apiKey, maskSecret(cfg.apiKey));
  }
  const hint =
    err?.status === 403
      ? '收到 403。请检查 User-Agent 头（需 RTHHostHelper/6.2.2）或 API Key 是否有效。'
      : err?.status === 501
        ? '收到 501。接口 host 不匹配，已尝试自动探测；请确认 API 端点定义。'
        : undefined;
  return { message: msg, hint };
}

// 启动 stdio 传输
const transport = new StdioServerTransport();
server
  .connect(transport)
  .then(() => log('MCP 服务已启动（stdio）。API Key:', maskSecret(cfg.apiKey)))
  .catch((err) => {
    log('启动失败:', err.message);
    process.exit(1);
  });
