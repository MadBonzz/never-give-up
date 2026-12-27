import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parsePost, missingPhotos, publish, deletePhoto } from '../submit/publish.js';
import { visualKey, sameImage } from '../submit/fingerprint.js';
import handler from '../api/x-post.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const marker = '<!-- submissions -->';
const gallery = [...html.matchAll(/<a href="([^"]+)" data-credit="[^"]+" data-hash="([^"]+)">\s*<img src="([^"]+)" width="(\d+)" height="(\d+)"/g)]
  .map(([, href, hash, src, width, height]) => ({ href, hash, src, width, height }));

test('every gallery file is indexed once and the wall has no visual duplicates', () => {
  const files = readdirSync(new URL('../images/', import.meta.url)).map(f => './images/' + f);
  assert.deepEqual(gallery.map(c => c.src).sort(), files.sort());
  const keys = gallery.map(visualKey);
  for (const [i, card] of gallery.entries()) {
    assert.ok(keys[i], card.src);
    for (let j = 0; j < i; j++) {
      assert.ok(!sameImage(keys[i], keys[j]), card.src + ' vs ' + gallery[j].src);
    }
  }
});

test('X and Twitter links support multi-digit attachments and preserve long post IDs', () => {
  const id = '2130298099180449880';
  assert.deepEqual(parsePost('mobile.twitter.com/name/status/' + id + '/photo/20?s=1'), { id, number: 20 });
  assert.equal(parsePost('x.com/name/status/1/photo/0'), null);
  assert.equal(parsePost('https://x.com.example.com/name/status/1'), null);
  for (const card of gallery) {
    const post = parsePost(card.href);
    if (post) assert.deepEqual(missingPhotos(html, post.id, [{ number: post.number || 1 }]), []);
  }
});

function photo(number, shift = 0) {
  const map = Array.from({ length: 256 }, (_, i) => ((i * 17) % 210) + shift);
  const hash = Buffer.from([...map, 120, 120, 120]).toString('base64');
  return { hash, width: 640, height: 480, number, path: 'images/x-123-' + number + '.webp', contents: 'AA==' };
}

const target = { src: './images/example.webp', href: 'https://x.com/author/status/456/photo/9', hash: photo(1).hash };
const card = '<a href="' + target.href + '" data-credit="@author" data-hash="' + target.hash +
  '"><img src="' + target.src + '" width="640" height="480"></a>';

test('skips a re-encoded, stretched repost and a repeat in the same batch', () => {
  const repost = { ...photo(20, 7), width: 1000, height: 200 };
  assert.deepEqual(missingPhotos(card, '123', [repost]), []);
  assert.deepEqual(missingPhotos(marker, '123', [photo(1), repost]), [photo(1)]);
  assert.deepEqual(missingPhotos(card, '456', [{ number: 9 }, { number: 10 }]), [{ number: 10 }]);
});

async function extract(t, embed, fx) {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('syndication')) return Response.json({ id_str: '123', user: { screen_name: 'x' }, ...embed });
    if (!fx) throw Error('unavailable');
    return Response.json({ tweet: { id: '123', author: { screen_name: 'x' }, ...fx } });
  });
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await handler({ method: 'GET', url: '/api/x-post?id=123' }, res);
  return res;
}

const media = Array.from({ length: 20 }, (_, i) => ({ type: 'photo', url: 'https://pbs.twimg.com/media/img' + i + '.jpg' }));

test('prefers the fullest valid photo list over a successful truncated embed', async t => {
  const res = await extract(t, { mediaDetails: media.slice(0, 4) },
    { media: { all: media.slice(0, 4), photos: media } });
  assert.equal(res.code, 200);
  assert.equal(res.body.photos.length, 20);
  assert.equal(res.body.photos[19].number, 20);
});

test('preserves mixed-media attachment positions when the second provider fails', async t => {
  const res = await extract(t, { mediaDetails: [media[0], { type: 'video' }, media[2]] });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.photos.map(p => p.number), [1, 3]);
});

test('reports incomplete upstream data instead of quietly dropping an attachment', async t => {
  const res = await extract(t, { mediaDetails: [media[0], { type: 'photo', url: 'https://example.org/oops.jpg' }] },
    { media: { all: [media[0]] } });
  assert.equal(res.code, 502);
});

function github(t, revisions) {
  const mutations = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.github.com/graphql');
    const { input } = JSON.parse(options.body).variables;
    if (!input) {
      const { oid, text } = revisions.shift();
      return Response.json({ data: { repository: { ref: { target: { oid, file: { object: { text } } } } } } });
    }
    mutations.push(input);
    if (revisions.length) return Response.json({ errors: [{ message: 'branch changed' }] });
    return Response.json({ data: { createCommitOnBranch: { commit: { url: 'https://github.com/example' } } } });
  });
  return mutations;
}

test('publishes the photo, fingerprint and source together and skips it on retry', async t => {
  const mutations = github(t, [{ oid: 'a', text: marker }]);
  const post = { id: '123', handle: 'name' };
  const result = await publish('test', post, [photo(20), photo(21, 5)]);
  assert.deepEqual(result.numbers, [20]);
  const { additions } = mutations[0].fileChanges;
  assert.deepEqual(additions.map(f => f.path), [photo(20).path, 'index.html']);
  const updated = Buffer.from(additions[1].contents, 'base64').toString();
  assert.deepEqual(missingPhotos(updated, '123', [{ number: 20 }]), []);
  assert.deepEqual(missingPhotos(updated, '999', [photo(8)]), []);
});

test('checks for newly published duplicates after a branch conflict', async t => {
  const edits = github(t, [{ oid: 'a', text: marker }, { oid: 'b', text: marker + card }]);
  const result = await publish('test', { id: '123', handle: 'name' }, [photo(10)]);
  assert.deepEqual(result.numbers, []);
  assert.equal(edits.length, 1);
});

test('deletion retries on the new revision, preserving other edits', async t => {
  const added = card.replace(target.src, './images/new.webp').replace(target.href, 'https://x.com/other/status/789');
  const edits = github(t, [{ oid: 'a', text: marker + card }, { oid: 'b', text: marker + card + added }]);
  await deletePhoto('test', target);
  assert.equal(edits[1].expectedHeadOid, 'b');
  const { additions, deletions } = edits[1].fileChanges;
  assert.deepEqual(deletions, [{ path: 'images/example.webp' }]);
  assert.equal(additions[0].path, 'index.html');
  const updated = Buffer.from(additions[0].contents, 'base64').toString();
  assert.equal(updated, marker + added);
});

test('deletion refuses a stale selection', async t => {
  const edits = github(t, [{ oid: 'a', text: marker + card }]);
  await assert.rejects(deletePhoto('test', { ...target, hash: photo(1, 1).hash }), /changed/);
  assert.equal(edits.length, 0);
});
