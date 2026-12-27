import { visualKey, sameImage } from './fingerprint.js';

const repository = 'MadBonzz/never-give-up';
const marker = '<!-- submissions -->';
export const storageKey = 'never-give-up:publisher';

export function parsePost(input) {
  let url;
  try {
    const raw = input.trim();
    url = new URL(raw.includes('://') ? raw : 'https://' + raw);
  } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
      !/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/.test(url.hostname)) return null;
  const match = url.pathname.match(/^\/(?:[\w]{1,15}|i\/web)\/status\/(\d{1,20})(?:\/photo\/([1-9]\d*))?\/?$/);
  if (match?.[2] && !Number.isSafeInteger(Number(match[2]))) return null;
  return match ? { id: match[1], number: Number(match[2]) || null } : null;
}

// Read the gallery's source text without instantiating a document (which
// could download every image). Keep the original markup for targeted edits.
function cards(html) {
  const result = [];
  const pattern = /(?:^[ \t]*)?<a\b([^>]*)>\s*<img\b([^>]*)>\s*<\/a>(?:\r?\n)?/gm;
  for (const [raw, anchor, img] of html.matchAll(pattern)) {
    const attrs = Object.fromEntries(Array.from((anchor + img).matchAll(/\s([\w-]+)="([^"]*)"/g),
      ([, name, value]) => [name, value]));
    if (!attrs['data-credit'] || !attrs.src) continue;
    result.push({ raw, href: attrs.href, src: attrs.src, hash: attrs['data-hash'],
      width: attrs.width, height: attrs.height });
  }
  return result;
}

export function missingPhotos(html, id, photos) {
  const saved = new Set();
  const known = [];
  for (const card of cards(html)) {
    const link = parsePost(card.href);
    if (link?.id === id) saved.add(link.number || 1);
    if (card.hash) known.push(visualKey(card));
  }
  return photos.filter(photo => {
    if (saved.has(photo.number)) return false;
    const key = visualKey(photo);
    if (key && known.some(other => sameImage(key, other))) return false;
    saved.add(photo.number);
    if (key) known.push(key);
    return true;
  });
}

function escapeAttribute(text) {
  return String(text).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function addCards(html, post, photos) {
  if (html.split(marker).length !== 2) throw Error('The gallery’s insertion point is missing or ambiguous.');
  const cards = photos.map(p => {
    const credit = '@' + post.handle;
    const alt = p.alt || 'Photo ' + p.number + ' posted by ' + credit + ' on X.';
    return '      <a href="https://x.com/' + post.handle + '/status/' + post.id + '/photo/' + p.number +
      '" data-credit="' + escapeAttribute(credit) + '" data-hash="' + escapeAttribute(p.hash) + '">\n' +
      '        <img src="./' + p.path + '" width="' + p.width + '" height="' + p.height +
      '" loading="lazy" alt="' + escapeAttribute(alt) + '">\n      </a>';
  });
  return html.replace(marker, () => marker + '\n' + cards.join('\n'));
}

async function github(token, query, variables = {}) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await response.json();
  if (response.status === 401) throw Error('GitHub rejected the token. Replace it under Publishing access.');
  if (!response.ok || json.errors?.length) {
    throw Error(json.errors?.[0]?.message || json.message || 'GitHub could not publish the photos.');
  }
  return json.data;
}

export async function latest(token) {
  const data = await github(token, `query {
    repository(owner: "MadBonzz", name: "never-give-up") {
      ref(qualifiedName: "refs/heads/main") {
        target { ... on Commit { oid file(path: "index.html") { object { ... on Blob { text } } } } }
      }
    }
  }`);
  const commit = data.repository?.ref?.target;
  if (!commit?.file?.object?.text) throw Error('Could not read the gallery on GitHub.');
  return { head: commit.oid, html: commit.file.object.text };
}

function textBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

// Rebuild the entire change on a moved branch, including duplicate and
// deletion checks. Never overwrite a concurrent addition to the wall.
async function editWall(token, build, revision) {
  revision ??= await latest(token);
  for (let attempt = 0; attempt < 3; attempt++) {
    const change = build(revision.html);
    if (!change) return { count: 0, numbers: [] };
    const { html, headline, additions = [], deletions = [], numbers } = change;
    additions.push({ path: 'index.html', contents: textBase64(html) });
    const input = {
      branch: { repositoryNameWithOwner: repository, branchName: 'main' },
      expectedHeadOid: revision.head,
      message: { headline },
      fileChanges: { additions, deletions },
    };
    try {
      const result = await github(token, `mutation($input: CreateCommitOnBranchInput!) {
        createCommitOnBranch(input: $input) { commit { url } }
      }`, { input });
      return { count: numbers?.length ?? 1, numbers, url: result.createCommitOnBranch.commit.url };
    } catch (error) {
      const next = await latest(token);
      if (next.head === revision.head) throw error;
      revision = next;
    }
  }
  throw Error('The gallery changed during publishing. Please try again.');
}

export function publish(token, post, photos, revision) {
  return editWall(token, html => {
    const fresh = missingPhotos(html, post.id, photos);
    if (!fresh.length) return;
    return {
      headline: 'Add photos from @' + post.handle + ' (' + post.id + ')',
      html: addCards(html, post, fresh),
      additions: fresh.map(({ path, contents }) => ({ path, contents })),
      numbers: fresh.map(p => p.number),
    };
  }, revision);
}

export function deletePhoto(token, target) {
  return editWall(token, html => {
    if (!/^\.\/images\/[\w-]+\.(webp|png|jpe?g|gif|avif)$/i.test(target.src)) {
      throw Error('Only local gallery images can be deleted.');
    }
    const matches = cards(html).filter(card => card.src === target.src);
    const exact = matches.filter(c => c.href === target.href && c.hash === target.hash);
    if (exact.length !== 1 || html.split(marker).length !== 2) {
      throw Error('This image changed or was already removed. Reload the wall and try again.');
    }
    const path = target.src.slice(2);
    html = html.replace(exact[0].raw, '');
    return {
      headline: 'Remove ' + path + ' from the wall',
      html,
      deletions: matches.length === 1 ? [{ path }] : [],
    };
  });
}
