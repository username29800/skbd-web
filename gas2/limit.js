/*
 * gas2-mdl login limit: password attempts per 10-second window.
 *
 * Every key (the server uses <instance>|<client address>) gets its own windows, counted from the moment the key was
 * first seen (the anchor): window n is [anchor + n*span, anchor + (n+1)*span). In one window at most `per` attempts
 * (default 2) are checked. An attempt over the limit is refused without checking the password, and each one over it
 * disables one more of the following windows: three attempts in window n disable window n+1, four disable n+1 and n+2
 * (attempts in window n keep counting after the limit). An attempt in a disabled window is refused and does not count. A successful login forgets the key; a key that has
 * been quiet for a while (and is not blocked) is dropped, so its next attempt starts a new anchor.
 *
 *   attempt(key) -> { ok: true, left, nextIn }   counted; left = attempts left in this window, nextIn = ms to the next one
 *                 | { ok: false, retryAfter }    refused; retryAfter = ms until a window takes attempts again
 *   success(key)                                 the password was right: forget the key
 *
 * Pure: the clock is opts.now (Date.now by default), so tests can drive it.
 */
'use strict';

function createLimiter(opts) {
  opts = opts || {};
  const span = opts.span > 0 ? opts.span : 10000;
  const per = opts.per > 0 ? opts.per : 2;
  const now = opts.now || Date.now;
  const idle = opts.idle > 0 ? opts.idle : 15 * 60 * 1000;
  const max = opts.max > 0 ? opts.max : 10000;
  const keys = new Map(); // key -> { anchor, win, count, until (first window that takes attempts again), last }
  let swept = 0;

  const winOf = (e, t) => Math.floor((t - e.anchor) / span);
  const startOf = (e, w) => e.anchor + w * span;
  const quiet = (e, t) => t - e.last > idle && t >= startOf(e, e.until);
  function sweep(t) {
    if (t - swept < 60000 && keys.size < max) return;
    swept = t;
    for (const [k, e] of keys) if (quiet(e, t)) keys.delete(k);
    // still too many: the oldest keys go first (Map keeps insertion order)
    for (const k of keys.keys()) { if (keys.size < max) break; keys.delete(k); }
  }

  function attempt(key) {
    const t = now();
    sweep(t);
    let e = keys.get(key);
    if (e && quiet(e, t)) { keys.delete(key); e = null; }
    if (!e) { e = { anchor: t, win: 0, count: 0, until: 0, last: t }; keys.set(key, e); }
    e.last = t;
    const w = winOf(e, t);
    if (w !== e.win) {
      if (w < e.until) return { ok: false, retryAfter: startOf(e, e.until) - t }; // a disabled window: refused, not counted
      e.win = w; e.count = 0;
    }
    e.count++;
    if (e.count > per) {
      e.until = w + 1 + (e.count - per); // each attempt over the limit disables one more following window
      return { ok: false, retryAfter: startOf(e, e.until) - t };
    }
    return { ok: true, left: per - e.count, nextIn: startOf(e, w + 1) - t };
  }
  const success = key => { keys.delete(key); };

  return { attempt, success, span, per, get size() { return keys.size; } };
}

module.exports = { createLimiter };
