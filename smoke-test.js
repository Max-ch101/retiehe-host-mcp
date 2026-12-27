#!/usr/bin/env node
/**
 * 离线冒烟测试：验证核心模块逻辑，不依赖真实 API Key 与网络。
 * 运行：node smoke-test.js
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { maskSecret } from './lib/config.js';
import {
  normalizeSite,
  normalizeRemotePath,
  assertProjectDir,
  resolveEntryFile,
} from './lib/path-utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;
function t(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('# 路径工具测试');

t('normalizeSite 去协议与路径', () => {
  assert.strictEqual(normalizeSite('https://mysite.rth1.xyz/'), 'mysite.rth1.xyz');
  assert.strictEqual(normalizeSite('  mysite  '), 'mysite');
});

t('normalizeSite 空值报错', () => {
  assert.throws(() => normalizeSite(''), /不能为空/);
});

t('normalizeRemotePath 去前导斜杠、统一分隔', () => {
  assert.strictEqual(normalizeRemotePath('/css/app.css'), 'css/app.css');
  assert.strictEqual(normalizeRemotePath('\\a\\b\\c.js'), 'a/b/c.js');
  assert.strictEqual(normalizeRemotePath('///x//y/'), 'x/y');
});

t('assertProjectDir 校验存在目录', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rth-'));
  assert.strictEqual(assertProjectDir(dir), path.resolve(dir));
  assert.throws(() => assertProjectDir(path.join(dir, 'nope')), /不存在/);
});

t('resolveEntryFile 自动探测 index.html', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rth-entry-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<html></html>');
  assert.strictEqual(resolveEntryFile(dir), 'index.html');
  assert.throws(() => resolveEntryFile(fs.mkdtempSync(path.join(os.tmpdir(), 'rth-e2-'))), /未找到入口/);
});

console.log('# 配置工具测试');

t('maskSecret 脱敏', () => {
  assert.strictEqual(maskSecret('rth_live_12345678'), '***5678');
  assert.strictEqual(maskSecret('short'), '***');
  assert.strictEqual(maskSecret(undefined), '(未设置)');
});

console.log(`\n完成：${passed} 项通过${process.exitCode ? '（有失败）' : ''}`);
