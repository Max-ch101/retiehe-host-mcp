# Retinbox (热铁盒) Web Hosting MCP Server

> **Created with [WorkBuddy](https://www.workbuddy.cn/)** — 本项目由 WorkBuddy AI 助手创建并生成。

[![Built with WorkBuddy](https://img.shields.io/badge/Built%20with-WorkBuddy-6366f1?style=flat-square)](https://www.workbuddy.cn/)

[![M8ven Score](https://m8ven.ai/badge/mcp/max-ch101-retiehe-host-mcp-6n9xkh?v=0a7810cfd500151ebd647c59a533b6b1)](https://m8ven.ai/mcp/max-ch101-retiehe-host-mcp-6n9xkh?s=readme)

一个 MCP 服务，让 WorkBuddy / Claude / 任意 MCP 客户端直接把本地网页项目部署到[热铁盒网页托管](https://docs.retiehe.com/host/auto-deploy.html)。

## 特性

- 标准化 MCP 工具接口（部署 / 查站点 / 查工具）
- 输入项目路径或构建产物目录，自动递归上传
- 走官方 API **增量写入**，绝不整站镜像删除（保护站点上其他项目）
- 自动探测正确的 API host（`api.retiehe.com` / `api-overseas` / `api-eo`）
- 大文件（>5MB）自动走二进制接口
- 敏感信息（API Key）从环境变量 / 配置文件读取，永不硬编码、不落日志

## 目录

```
retiehe-mcp/
├── server.js              # MCP 服务入口（stdio）
├── lib/
│   ├── config.js          # 配置加载（env / 配置文件 / 默认值）
│   ├── api-client.js      # 热铁盒 API 客户端（host 探测 + 认证 + 重试）
│   ├── deployer.js        # 部署编排（扫描、上传、验证）
│   └── path-utils.js      # 路径与安全校验
├── smoke-test.js          # 离线冒烟测试（不依赖真实密钥）
├── test-deploy.js         # 上传与部署状态测试（mock / --live 双模式）
├── config.example.json    # 配置示例
└── README.md
```

## 快速开始

### 1. 安装依赖

```bash
cd retiehe-mcp
npm install
```

### 2. 配置 API Key

热铁盒管理页 → 右上角菜单 →「API 密钥」→「新密钥」。

两种方式二选一（**推荐环境变量**）：

```bash
# 方式 A：环境变量
export RTH_API_KEY="rth_live_xxxxxxxx"
```

```bash
# 方式 B：配置文件（复制 config.example.json 为 config.json 填写）
cp config.example.json config.json
```

> 若用配置文件，同时设 `RTH_CONFIG_PATH=/abs/path/config.json` 指定路径；否则默认找项目根 `config.json`。

### 3. 接入 WorkBuddy（MCP 配置）

先克隆并装依赖：

```bash
git clone https://github.com/Max-ch101/retiehe-host-mcp.git
cd retiehe-host-mcp
npm install
```

在 `~/.workbuddy/mcp.json` 中添加（`args` 填你本地克隆后的 `server.js` 绝对路径）：

```json
{
  "mcpServers": {
    "retiehe-host": {
      "command": "node",
      "args": ["/abs/path/to/retiehe-host-mcp/server.js"],
      "env": {
        "RTH_API_KEY": "YOUR_RTH_API_KEY"
      }
    }
  }
}
```

保存后，打开 WorkBuddy 右上角自定义连接器入口，点击「信任」新服务器启用。

## 测试

```bash
# 冒烟测试（路径/配置工具，无网络）
node smoke-test.js

# 上传与部署状态测试（mock 模式，无密钥无网络，9 项）
node test-deploy.js

# 真实部署测试（需 API Key 与项目路径）
RTH_API_KEY=xxx node test-deploy.js --live --projectPath /abs/path/to/dist
```

## 工具接口

| 工具名 | 说明 |
| --- | --- |
| `retiehe_deploy` | 上传并部署一个网页项目 |
| `retiehe_list_sites` | 列出账号下的站点及内容哈希 |
| `retiehe_get_status` | 查询部署/站点状态与访问链接 |

### `retiehe_deploy` 参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `projectPath` | string | 是 | 项目根目录或构建产物目录（绝对路径） |
| `projectName` | string | 否 | 站点子域名（免费域名）；缺省用配置 `domain` |
| `entryFile` | string | 否 | 入口文件（默认 `index.html`） |
| `subdir` | string | 否 | 部署到站点的子目录（增量写入，不删其他文件） |

## 敏感信息处理

- **API Key** 只从 `RTH_API_KEY` 环境变量或 `config.json` 读取，**不硬编码**。
- 日志与错误信息**自动脱敏**（API Key 显示为 `rth_***`）。
- `config.json`、`.env` 已在 `.gitignore` 中，绝不提交。

## 接口占位说明

热铁盒官方未公开完整 REST 上传文档。以下端点基于公开资料与社区实测，**可能变化**，已在 `lib/api-client.js` 顶部集中标注：

- `GET  {base}/host/site/content` — 读取站点文件哈希
- `POST {base}/host/site/write`（占位，需确认） — 增量写文件
- `POST {base}/host/site/binary`（占位，需确认） — 大文件（>5MB）上传

若实际端点不同，只需改 `api-client.js` 中 `ENDPOINTS` 一处。
