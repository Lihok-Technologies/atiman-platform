'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cfg = require('../src/config');
test('bootstrap uses loopback db', () => { assert.match(cfg.dbHost, /^127\./); });
test('bootstrap forbids production env', () => { assert.notStrictEqual(cfg.env, 'production'); });
