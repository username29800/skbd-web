/*
 * An event feed read by long polling. The output display (/api/events) and ccws-web (/ccws/api/events) use it
 * instead of server-sent events, so they also work through proxies and tunnels that do not pass event streams.
 *
 *   const feed = makeFeed({ keep, wait })
 *   feed.emit(type, data)                     remember an event (seq + 1) and wake the waiting polls
 *   feed.poll(req, res, send, hello?)         GET handler: ?after=<seq>&epoch=<epoch>&wait=1
 *   feed.release()                            answer every waiting poll now (they ask again at once)
 *
 * Answer: { epoch, seq, events: [{ seq, type, data }] }. A poll with wait=1 that has nothing to read is held until
 * the next event or for `wait` ms (then events: []). A poll without a cursor (the first one), from an earlier server
 * run (another epoch) or so far behind that the kept events (`keep`) no longer reach it gets
 * { epoch, seq, reset: true, events: [], hello? } at once: the client reloads what it shows and reads on from seq.
 * Events emitted in the same turn are answered together.
 */
'use strict';
const crypto = require('crypto');

function makeFeed(o) {
  o = o || {};
  const KEEP = o.keep || 256, WAIT = o.wait || 25000;
  const epoch = crypto.randomBytes(6).toString('hex');
  const log = [], waiters = new Set();
  let seq = 0, waking = false;
  function wake() {
    if (waking) return;
    waking = true;
    setImmediate(() => { waking = false; for (const fn of Array.from(waiters)) fn(); });
  }
  function emit(type, data) {
    seq++;
    log.push({ seq, type, data: data === undefined ? {} : data });
    if (log.length > KEEP) log.splice(0, log.length - KEEP);
    wake();
  }
  /** the events after the cursor, or null when the client has to reset */
  function since(after, ep) {
    if (!Number.isInteger(after) || after < 0 || ep !== epoch || after > seq) return null;
    if (after < seq && (!log.length || log[0].seq > after + 1)) return null;
    return log.filter(e => e.seq > after);
  }
  function answer(after, ep, hello) {
    const events = since(after, ep);
    if (events) return { epoch, seq, events };
    const r = { epoch, seq, reset: true, events: [] };
    if (hello) r.hello = hello();
    return r;
  }
  async function poll(req, res, send, hello) {
    const q = new URL(req.url, 'http://x').searchParams;
    const after = q.has('after') ? Number(q.get('after')) : NaN, ep = q.get('epoch') || '';
    const now = since(after, ep);
    if (!now || now.length || q.get('wait') !== '1') return send(res, 200, answer(after, ep, hello));
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
      const timer = setTimeout(done, WAIT);
      waiters.add(done);
      res.on('close', done); // the client went away
    });
    if (!res.writableEnded && !res.destroyed) send(res, 200, answer(after, ep, hello));
  }
  function release() { for (const fn of Array.from(waiters)) fn(); }
  return { emit, poll, release, get seq() { return seq; }, get epoch() { return epoch; }, get waiting() { return waiters.size; } };
}

module.exports = makeFeed;
