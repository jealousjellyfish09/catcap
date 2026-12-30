'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createHistory } = require('../src/history.js');

test('record, undo, redo round-trip', () => {
  const h = createHistory(50);
  h.record('a'); h.record('b'); h.record('c');
  assert.equal(h.current(), 'c');
  assert.equal(h.undo(), 'b');
  assert.equal(h.undo(), 'a');
  assert.equal(h.undo(), null);
  assert.equal(h.canUndo(), false);
  assert.equal(h.redo(), 'b');
  assert.equal(h.redo(), 'c');
  assert.equal(h.redo(), null);
  assert.equal(h.canRedo(), false);
});

test('identical consecutive snapshots are deduped', () => {
  const h = createHistory(50);
  assert.equal(h.record('a'), true);
  assert.equal(h.record('a'), false);
  assert.equal(h.size(), 1);
  assert.equal(h.canUndo(), false);
});

test('new edit after undo clears redo stack', () => {
  const h = createHistory(50);
  h.record('a'); h.record('b');
  assert.equal(h.undo(), 'a');
  h.record('c');
  assert.equal(h.canRedo(), false);
  assert.equal(h.undo(), 'a');
  assert.equal(h.redo(), 'c');
});

test('history is capped', () => {
  const h = createHistory(3);
  ['a', 'b', 'c', 'd', 'e'].forEach((s) => h.record(s));
  assert.equal(h.size(), 3);
  assert.equal(h.current(), 'e');
  assert.equal(h.undo(), 'd');
  assert.equal(h.undo(), 'c');
  assert.equal(h.undo(), null);
});

test('reset replaces history with one snapshot', () => {
  const h = createHistory(50);
  h.record('a'); h.record('b'); h.undo();
  h.reset('fresh');
  assert.equal(h.current(), 'fresh');
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), false);
});
