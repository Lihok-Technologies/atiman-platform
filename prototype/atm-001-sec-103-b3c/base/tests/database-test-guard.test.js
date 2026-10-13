'use strict';
const test = require('node:test');
const assert = require('node:assert');
test('destructive tests require RUN_DB_TESTS', () => {
  const armed = process.env.RUN_DB_TESTS === 'true' && process.env.NODE_ENV === 'test';
  assert.strictEqual(armed, false);
});
