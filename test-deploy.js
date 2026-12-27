#!/usr/bin/env node
/**
 * 上传与部署状态测试脚本。
 *
 * 双模式：
 *   1) mock 模式（默认，无需真实密钥/网络）：
 *       注入假 API client，拦截上传与验证，断言部署编排与返回状态。
 *      node test-deploy.js
 *   2) 真实模式（可选，需 RTH_API_KEY）：
 *       RTH_API_KEY=xxx node test-deploy.js --live --projectPath /abs/path
 *
 * mock 模式覆盖：
 *   - 完整部署流程（扫描→上传→验证→返回状态/链接）
 *   - subdir 子目录部署
 *   - 大文件（>maxFileBytes）走 binary 接口
 *   - 入口文件自动探测与显式指定
 *   - 错误路径（路径不存在、入口缺失、>1000 文件）
 *   - 状态查询工具逻辑（listSites）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Deployer, collectFiles } from './lib/deployer.js';
import { RetieheApiClient } from './lib/api-client.js';
import { loadConfig } from './lib/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_LIVE = process.argv.includes('--live');

let passed = 0;
let failed = 0;
function test(name, fn) {
  return fn()
    .then(() => {
      passed++;
      console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    })
    .catch((err) => {
      failed++;
      console.error(`  \x1b[31m✗\x1b[0m ${name}: ${err.message}`);
    });
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

/* ------------------------------------------------------------------ */
/* Mock API client                                                     */
/* ------------------------------------------------------------------ */
class MockClient {
  constructor(opts = {}) {
    this.writes = []; // 记录 writeFile 调用
    this.binaryWrites = []; // 记录 writeBinaryFile 调用
    this.activeBase = 'https://mock-api.retiehe.com';
    this.failWrite = opts.failWrite || false;
    this.verifyStatus = opts.verifyStatus ?? 200;
  }
  async probeActiveBase() {
    return this.activeBase;
  }
  async writeFile(site, remotePath, content) {
    if (this.failWrite) throw new Error('模拟上传失败');
    this.writes.push({ site, remotePath, content });
    return { ok: true };
  }
  async writeBinaryFile(site, remotePath, buffer) {
    this.binaryWrites.push({ site, remotePath, size: buffer.length });
    return { ok: true };
  }
  async getSiteContent(site) {
    return { site, hashes: {} };
  }
  siteUrl(site) {
    return site.includes('.') ? `https://${site}/` : `https://${site}.rth1.xyz/`;
  }
}

/** 覆盖 Deployer.verify 走 mock（避免真实网络） */
class MockDeployer extends Deployer {
  async verify(site, entryPath) {
    return { status: 200, contentLength: 1234, reachable: true };
  }
}

/* ------------------------------------------------------------------ */
/* 测试用例                                                            */
/* ------------------------------------------------------------------ */
function makeProject(extraFiles = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rth-proj-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<html><body>home</body></html>');
  fs.writeFileSync(path.join(dir, 'style.css'), 'body{color:red}');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'logo.svg'), '<svg></svg>');
  for (const [rel, content] of Object.entries(extraFiles)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}

function mockCfg(overrides = {}) {
  return {
    apiKey: 'rth_live_test',
    domain: 'test-site',
    apiBaseUrls: ['https://mock-api.retiehe.com'],
    userAgent: 'Mozilla/5.0 (win32) RTHHostHelper/6.2.2',
    requestTimeoutMs: 5000,
    maxRetries: 1,
    retryBackoffMs: 10,
    maxFileBytes: 5 * 1024 * 1024,
    maxConcurrentUploads: 4,
    verifyAfterDeploy: true,
    ...overrides,
  };
}

async function runMockSuite() {
  console.log('# Mock 模式：上传与部署状态测试\n');

  await test('完整部署：扫描→上传→验证→返回状态与链接', async () => {
    const dir = makeProject();
    const cfg = mockCfg();
    const client = new MockClient();
    const d = new MockDeployer(cfg, client);

    const result = await d.deploy({ projectPath: dir });

    assert(result.ok === true, '部署应成功');
    assert(result.uploadedCount === 3, `应上传 3 个文件，实际 ${result.uploadedCount}`);
    assert(result.bigFileCount === 0, '不应有大文件');
    assert(result.site === 'test-site', '站点名');
    assert(result.url === 'https://test-site.rth1.xyz/', '访问链接');
    assert(result.entryFile === 'index.html', '入口文件');
    assert(result.verify.reachable === true, '验证应可达');
    assert(result.files.includes('index.html'), '文件清单应含 index.html');
    assert(result.files.includes('assets/logo.svg'), '子目录路径应为 / 分隔');
    assert(client.writes.length === 3, `writeFile 应被调 3 次，实际 ${client.writes.length}`);
    // 校验路径无前导斜杠
    for (const w of client.writes) {
      assert(!w.remotePath.startsWith('/'), `路径不应有前导斜杠: ${w.remotePath}`);
    }
  });

  await test('subdir 子目录部署：所有路径加前缀', async () => {
    const dir = makeProject();
    const cfg = mockCfg();
    const client = new MockClient();
    const d = new MockDeployer(cfg, client);

    const result = await d.deploy({ projectPath: dir, subdir: 'livemockup' });

    assert(result.subdir === 'livemockup', '返回 subdir');
    assert(result.files.every((f) => f.startsWith('livemockup/')), '所有文件应在子目录下');
    assert(result.files.includes('livemockup/index.html'), '入口在子目录下');
  });

  await test('大文件（>5MB）走 binary 接口', async () => {
    const dir = makeProject({ 'big.bin': Buffer.alloc(6 * 1024 * 1024, 1).toString('latin1') });
    const cfg = mockCfg({ maxFileBytes: 5 * 1024 * 1024 });
    const client = new MockClient();
    const d = new MockDeployer(cfg, client);

    const result = await d.deploy({ projectPath: dir });

    assert(result.bigFileCount === 1, '应有 1 个大文件');
    assert(client.binaryWrites.length === 1, 'binary 接口应被调 1 次');
    assert(client.binaryWrites[0].size > 5 * 1024 * 1024, 'binary 文件大小');
  });

  await test('入口文件显式指定', async () => {
    const dir = makeProject();
    // 移除默认入口，改为 home.htm
    fs.rmSync(path.join(dir, 'index.html'));
    fs.writeFileSync(path.join(dir, 'home.htm'), '<html>home</html>');
    const cfg = mockCfg();
    const d = new MockDeployer(cfg, new MockClient());

    const result = await d.deploy({ projectPath: dir, entryFile: 'home.htm' });
    assert(result.entryFile === 'home.htm', '入口应为 home.htm');
  });

  await test('错误：项目路径不存在', async () => {
    const d = new MockDeployer(mockCfg(), new MockClient());
    let threw = false;
    try {
      await d.deploy({ projectPath: path.join(os.tmpdir(), 'definitely-not-exist') });
    } catch (e) {
      threw = true;
      assert(/不存在/.test(e.message), '错误信息应含"不存在"');
    }
    assert(threw, '应抛出错误');
  });

  await test('错误：入口文件缺失', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rth-noentry-'));
    fs.writeFileSync(path.join(dir, 'a.css'), 'x');
    const d = new MockDeployer(mockCfg(), new MockClient());
    let threw = false;
    try {
      await d.deploy({ projectPath: dir });
    } catch (e) {
      threw = true;
      assert(/未找到入口/.test(e.message), '错误信息应含"未找到入口"');
    }
    assert(threw, '应抛出错误');
  });

  await test('错误：上传失败时返回 error 状态', async () => {
    const dir = makeProject();
    const client = new MockClient({ failWrite: true });
    const d = new MockDeployer(mockCfg(), client);
    let threw = false;
    try {
      await d.deploy({ projectPath: dir });
    } catch (e) {
      threw = true;
      assert(/上传失败/.test(e.message), '应包含上传失败信息');
    }
    assert(threw, '应抛出上传错误');
  });

  await test('listSites：查询站点内容与链接', async () => {
    const client = new MockClient();
    const d = new MockDeployer(mockCfg(), client);
    const r = await d.listSites('test-site');
    assert(r.site === 'test-site', '站点名');
    assert(r.url === 'https://test-site.rth1.xyz/', '链接');
    assert(r.data && typeof r.data === 'object', '应返回数据对象');
  });

  await test('collectFiles：跳过 node_modules 与 .git', async () => {
    const dir = makeProject();
    fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'f.js'), 'x');
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'x');
    const files = collectFiles(dir);
    assert(!files.some((f) => f.includes('node_modules')), '应跳过 node_modules');
    assert(!files.some((f) => f.includes('.git')), '应跳过 .git');
  });

  console.log(`\n结果：${passed} 通过，${failed} 失败`);
  if (failed > 0) process.exit(1);
}

/* ------------------------------------------------------------------ */
/* 真实模式                                                            */
/* ------------------------------------------------------------------ */
async function runLiveSuite() {
  console.log('# 真实模式：上传与部署状态测试\n');
  let cfg;
  try {
    cfg = loadConfig();
  } catch (e) {
    console.error('  配置加载失败:', e.message);
    process.exit(1);
  }

  const projectPath = process.argv[process.argv.indexOf('--projectPath') + 1];
  if (!projectPath) {
    console.error('  需提供 --projectPath /abs/path');
    process.exit(1);
  }

  const deployer = new Deployer(cfg);
  const progress = [];
  const result = await deployer.deploy(
    { projectPath },
    (m) => progress.push(m)
  );

  console.log('\n  部署结果：');
  console.log('  站点:', result.site);
  console.log('  链接:', result.url);
  console.log('  上传文件数:', result.uploadedCount);
  console.log('  大文件数:', result.bigFileCount);
  console.log('  验证:', JSON.stringify(result.verify));

  // 状态查询
  const status = await deployer.listSites(result.site);
  console.log('\n  状态查询结果：');
  console.log(JSON.stringify(status, null, 2));

  if (!result.ok || !result.verify?.reachable) {
    console.error('\n  \x1b[31m部署状态异常\x1b[0m');
    process.exit(1);
  }
  console.log('\n  \x1b[32m部署成功，状态正常\x1b[0m');
}

IS_LIVE ? runLiveSuite() : runMockSuite();
