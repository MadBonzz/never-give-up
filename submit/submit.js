import { parsePost, missingPhotos, publish, latest, storageKey } from './publish.js';
import { fingerprint } from './fingerprint.js';

const $ = id => document.getElementById(id);
const form = $('submission');
const button = form.querySelector('button');
// GitHub Pages serves static files. It uses the same public extractor as the Vercel site.
const api = location.hostname.endsWith('.github.io')
  ? 'https://never-give-up-red.vercel.app/api/x-post' : '../api/x-post';

function message(text, error = false) {
  $('status').textContent = text;
  $('status').toggleAttribute('data-error', error);
}

function updateSelection() {
  const number = parsePost($('post').value)?.number;
  $('selection').hidden = !number;
  $('single').checked = true;
  $('selection-label').textContent = number ? 'Only add photo ' + number + ' (uncheck for all photos)' : '';
}

$('post').addEventListener('input', updateSelection);
updateSelection();
if (location.hash === '#access') $('access').open = true;

function remember(token) {
  try {
    if (token) localStorage.setItem(storageKey, token);
    else localStorage.removeItem(storageKey);
    $('forget').hidden = !token;
  } catch { /* Publishing still works when browser storage is disabled. */ }
}

try {
  $('token').value = localStorage.getItem(storageKey) || '';
  $('remember').checked = Boolean($('token').value);
  $('forget').hidden = !$('token').value;
} catch { /* Storage is optional. */ }

$('remember').addEventListener('change', () => { if (!$('remember').checked) remember(''); });
$('forget').addEventListener('click', () => {
  remember('');
  $('token').value = '';
  $('remember').checked = false;
  message('Saved access cleared.');
});

async function preparePhoto(post, photo) {
  const res = await fetch(api + '?file=' + encodeURIComponent(photo.file));
  if (!res.ok) throw Error('Could not download photo ' + photo.number + ' from X. Try again.');
  const url = URL.createObjectURL(await res.blob());
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 980 / img.naturalWidth, 1200 / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/webp', 0.84);
    const [mime, contents] = data.split(',');
    const ext = { 'data:image/webp;base64': 'webp', 'data:image/png;base64': 'png' }[mime];
    if (!ext || !contents) throw Error('Could not encode this photo.');
    return { ...photo, width: canvas.width, height: canvas.height, contents, hash: fingerprint(canvas),
      path: 'images/x-' + post.id + '-' + photo.number + '.' + ext };
  } finally { URL.revokeObjectURL(url); }
}

// Avoid decoding a large post's full-size images all at once. Keep the
// attachment order even if downloads finish in a different order.
async function preparePhotos(post, photos) {
  const prepared = [], failed = [];
  for (let i = 0; i < photos.length; i += 3) {
    const batch = photos.slice(i, i + 3);
    message('Preparing photos… ' + i + ' of ' + photos.length);
    const results = await Promise.allSettled(batch.map(photo => preparePhoto(post, photo)));
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') prepared.push(result.value);
      else failed.push(batch[index].number);
    });
  }
  return { prepared, failed };
}

function preview(photos, numbers, failed, published) {
  $('result').replaceChildren();
  for (const p of photos) {
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    const state = failed.includes(p.number) ? 'failed'
      : numbers.includes(p.number) ? (published ? 'added' : 'new') : 'duplicate';
    if (state !== 'failed') {
      const img = new Image();
      img.alt = p.alt || 'Photo ' + p.number;
      img.loading = 'lazy';
      img.src = api + '?file=' + encodeURIComponent(p.file);
      figure.append(img);
    } else {
      figure.className = 'failed';
    }
    caption.textContent = '#' + p.number + ' · ' + state;
    figure.append(caption);
    $('result').append(figure);
  }
}

function addLink(label, href) {
  const link = document.createElement('a');
  link.textContent = label;
  link.href = href;
  $('result').append(link);
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (button.disabled) return;
  $('result').replaceChildren();
  const link = parsePost($('post').value);
  if (!link) return message('Paste an X or Twitter post link, such as https://x.com/name/status/123.', true);
  const single = link.number && $('single').checked;
  button.disabled = true;
  try {
    message('Finding photos…');
    const response = await fetch(api + '?id=' + link.id);
    if (!response.headers.get('content-type')?.includes('application/json')) throw Error('The photo extractor is unavailable. Try again shortly.');
    const post = await response.json();
    if (!response.ok) throw Error(post.error || 'Could not read this post.');
    const photos = post.photos.filter(p => !single || p.number === link.number);
    if (!photos.length) throw Error(single ? 'That attachment is not a photo on this post.' : 'This post has no attached photos. Video and text-only posts cannot be added.');
    const token = $('token').value.trim();
    let revision;
    if (token) revision = await latest(token);
    else {
      const wall = await fetch('../index.html', { cache: 'no-store' });
      if (!wall.ok) throw Error('Could not load the wall. Please try again.');
      revision = { html: await wall.text() };
    }
    const pending = missingPhotos(revision.html, post.id, photos);
    const { prepared, failed } = await preparePhotos(post, pending);
    let numbers, url;
    if (token) {
      message('Publishing to GitHub…');
      ({ numbers, url } = await publish(token, post, prepared, revision));
      if ($('remember').checked) remember(token);
    } else {
      numbers = missingPhotos(revision.html, post.id, prepared).map(p => p.number);
    }
    preview(photos, numbers, failed, Boolean(token));
    const skipped = photos.length - numbers.length - failed.length;
    const total = post.photos.length;
    let summary = (photos.length === total ? total + (total === 1 ? ' photo found. ' : ' photos found. ')
      : 'Selected photo ' + link.number + ' from ' + total + ' photos. ') +
      numbers.length + (token ? ' added, ' : ' new, ') + skipped + (skipped === 1 ? ' duplicate skipped.' : ' duplicates skipped.');
    if (failed.length) summary += ' Failed to prepare #' + failed.join(', #') + '. Submit again to retry.';
    if (!token && numbers.length) {
      $('access').open = true;
      $('token').focus();
      summary += ' Set up publishing access, then click “add to the wall”.';
    }
    if (url) {
      summary += ' The wall will update after deployment.';
      addLink('View commit ↗', url);
      if (!failed.length) {
        form.reset();
        updateSelection();
      }
    }
    message(summary, failed.length > 0);
    addLink('View the wall ↗', '../');
  } catch (error) {
    message(error.message || 'Submission failed. Please try again.', true);
  } finally { button.disabled = false; }
});
