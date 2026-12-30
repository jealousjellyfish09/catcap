// Catcap undo/redo history: snapshot stack with dedupe + cap.
// Pure logic, runs in renderer and under `node --test`.
(function (global) {
  'use strict';

  function createHistory(limit) {
    const cap = limit || 50;
    let past = [];      // snapshots, oldest first; last = current state
    let future = [];    // undone snapshots available for redo
    return {
      // Record a state snapshot (string). Identical consecutive
      // snapshots are ignored. Recording clears the redo stack.
      record(snapshot) {
        if (past.length && past[past.length - 1] === snapshot) return false;
        past.push(snapshot);
        if (past.length > cap) past.splice(0, past.length - cap);
        future = [];
        return true;
      },
      // Step back; returns the snapshot to restore, or null.
      undo() {
        if (past.length < 2) return null;
        future.push(past.pop());
        return past[past.length - 1];
      },
      redo() {
        if (!future.length) return null;
        const snapshot = future.pop();
        past.push(snapshot);
        return snapshot;
      },
      canUndo() { return past.length >= 2; },
      canRedo() { return future.length > 0; },
      current() { return past.length ? past[past.length - 1] : null; },
      reset(snapshot) {
        past = snapshot != null ? [snapshot] : [];
        future = [];
      },
      size() { return past.length; },
    };
  }

  const api = { createHistory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CatcapHistory = api;
})(typeof window !== 'undefined' ? window : globalThis);
