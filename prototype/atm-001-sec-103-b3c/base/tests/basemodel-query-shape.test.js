'use strict';
const test = require('node:test');
const assert = require('node:assert');
test('query shape is an object literal', () => {
  const q = { where: { id: 1 }, limit: 1 };
  assert.deepStrictEqual(Object.keys(q), ['where', 'limit']);
});
