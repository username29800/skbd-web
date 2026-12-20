// The long-polling event feed (shared/feed.js) behind /api/events and /ccws/api/events: node test/feed.test.js
'use strict';
const http = require('http');
const assert = require('assert');
const makeFeed = require('../shared/feed.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

async function main() {
  const feed = makeFeed({ keep: 3, wait: 300 });
  const srv = http.createServer((req, res) => feed.poll(req, res, send, () => ({ hi: 1 })));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const get = async q => (await fetch(base + q)).json();
  try {
    let d = await get('');
    assert.deepStrictEqual([d.reset, d.seq, d.events, d.hello], [true, 0, [], { hi: 1 }], 'the first poll is a reset with hello');
    const ep = d.epoch;
    assert.ok(/^[0-9a-f]{12}$/.test(ep));

    // a waiting poll is answered by the next event, and events of one turn come together
    let t0 = Date.now();
    const p = get(`?after=0&epoch=${ep}&wait=1`);
    await sleep(80);
    assert.strictEqual(feed.waiting, 1, 'the poll waits');
    feed.emit('flip', { seq: 1 }); feed.emit('settings', { autoFlip: true });
    d = await p;
    assert.ok(Date.now() - t0 < 280, 'answered on the event, not on the timeout');
    assert.deepStrictEqual(d.events.map(e => [e.seq, e.type]), [[1, 'flip'], [2, 'settings']]);
    assert.deepStrictEqual(d.events[1].data, { autoFlip: true });
    assert.strictEqual(d.seq, 2);

    // events after the cursor come at once; without wait=1 an empty answer comes at once too
    feed.emit('themes', []);
    d = await get(`?after=2&epoch=${ep}&wait=1`);
    assert.deepStrictEqual(d.events.map(e => e.type), ['themes']);
    d = await get(`?after=3&epoch=${ep}`);
    assert.deepStrictEqual([d.reset, d.events], [undefined, []]);

    // nothing new: answered empty after the wait
    t0 = Date.now();
    d = await get(`?after=3&epoch=${ep}&wait=1`);
    assert.ok(Date.now() - t0 >= 280, 'held for the wait');
    assert.deepStrictEqual([d.reset, d.events, d.seq], [undefined, [], 3]);
    assert.strictEqual(feed.waiting, 0);

    // release answers the waiting polls now (the display lock)
    t0 = Date.now();
    const q = get(`?after=3&epoch=${ep}&wait=1`);
    await sleep(50); feed.release();
    d = await q;
    assert.ok(Date.now() - t0 < 250 && d.events.length === 0, 'released');

    // resets: another epoch (server restart), a cursor ahead of the feed, one behind the kept events
    for (const qs of [`?after=3&epoch=000000000000&wait=1`, `?after=9&epoch=${ep}&wait=1`, `?after=-1&epoch=${ep}`, `?after=x&epoch=${ep}`]) {
      d = await get(qs);
      assert.deepStrictEqual([d.reset, d.seq, d.hello], [true, 3, { hi: 1 }], qs);
    }
    for (let i = 0; i < 4; i++) feed.emit('flip', {});
    d = await get(`?after=3&epoch=${ep}`);
    assert.strictEqual(d.reset, true, 'fell behind the kept events (keep: 3)');
    d = await get(`?after=4&epoch=${ep}`);
    assert.deepStrictEqual(d.events.map(e => e.seq), [5, 6, 7], 'still reachable');

    // a client that goes away stops waiting
    const ac = new AbortController();
    fetch(base + `?after=7&epoch=${ep}&wait=1`, { signal: ac.signal }).catch(() => {});
    await sleep(60); assert.strictEqual(feed.waiting, 1);
    ac.abort(); await sleep(60);
    assert.strictEqual(feed.waiting, 0, 'an aborted poll is dropped');
    console.log('feed tests passed');
  } finally { srv.close(); }
}
main().catch(e => { console.error(e); process.exit(1); });
