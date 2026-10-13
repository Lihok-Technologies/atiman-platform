'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cfg = require('../src/config');
test('environment is test', () => { assert.strictEqual(cfg.env, 'test'); });
test('db host is loopback', () => { assert.strictEqual(cfg.dbHost, '127.0.0.1'); });
test('tls is required', () => { assert.strictEqual(cfg.requireTls, true); });
