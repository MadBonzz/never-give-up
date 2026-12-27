// Each image links straight to its source when JavaScript is unavailable.
const wall = document.querySelector('.wall');
const dialog = document.querySelector('#viewer');
const full = document.querySelector('#full');
const source = document.querySelector('#source');
const random = document.querySelector('#random');
const next = document.querySelector('#next');
const removal = document.querySelector('#removal');
const remove = document.querySelector('#delete');
let entries, current;
const seen = new Set();

function refreshWall() {
  entries = [...wall.querySelectorAll('a')];
  document.querySelector('#count').textContent = entries.length + (entries.length === 1 ? ' image' : ' images');
  random.hidden = !entries.length || typeof dialog.showModal !== 'function';
  next.hidden = entries.length < 2;
  seen.clear();
}

refreshWall();

if (typeof dialog.showModal === 'function') {
  function openImage(entry) {
    const thumbnail = entry.querySelector('img');
    full.src = thumbnail.src;
    full.alt = thumbnail.alt;
    source.href = entry.href;
    source.textContent = 'via ' + entry.dataset.credit + ' ↗';
    current = entry;
    seen.add(entry);
    if (!dialog.open) dialog.showModal();
  }

  function randomImage() {
    if (seen.size === entries.length) {
      seen.clear();
      if (entries.length > 1) seen.add(current);
    }
    const pool = entries.filter(entry => !seen.has(entry));
    if (pool.length) openImage(pool[Math.floor(Math.random() * pool.length)]);
  }

  wall.addEventListener('click', event => {
    const entry = event.target.closest('a');
    if (!entry || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openImage(entry);
  });

  random.addEventListener('click', randomImage);
  next.addEventListener('click', randomImage);
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight' && !next.hidden) randomImage();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });

  // Publishing requires an HTTP origin. The viewer also works from file://.
  remove.hidden = location.protocol === 'file:';
  const token = document.querySelector('#delete-token');
  const cancel = document.querySelector('#cancel');
  const confirmButton = document.querySelector('#confirm');
  const status = document.querySelector('#delete-status');
  let target;
  remove.addEventListener('click', async () => {
    target = {
      src: current.querySelector('img').getAttribute('src'),
      href: current.getAttribute('href'),
      hash: current.dataset.hash,
    };
    document.querySelector('#remove-info').textContent =
      'This removes ' + target.src.split('/').pop() + ' from the wall and commits the deletion to GitHub.';
    status.textContent = '';
    removal.showModal();
    try {
      const { storageKey } = await import('./submit/publish.js');
      if (removal.open && !token.value) token.value = localStorage.getItem(storageKey) || '';
    } catch { /* The token can also be entered manually. */ }
  });
  cancel.addEventListener('click', () => removal.close());
  removal.addEventListener('cancel', event => {
    if (confirmButton.disabled) event.preventDefault();
  });
  removal.addEventListener('close', () => { token.value = ''; });
  removal.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    if (confirmButton.disabled) return;
    if (!token.value.trim()) {
      status.textContent = 'Enter a GitHub token with publishing access.';
      token.focus();
      return;
    }
    confirmButton.disabled = cancel.disabled = true;
    status.textContent = 'Removing image…';
    try {
      const { deletePhoto } = await import('./submit/publish.js');
      const { url } = await deletePhoto(token.value.trim(), target);
      removal.close();
      dialog.close();
      current.remove();
      refreshWall();
      const notice = document.querySelector('#notice');
      const link = document.createElement('a');
      link.href = url;
      link.textContent = 'View commit ↗';
      notice.replaceChildren('Image deleted. The site will update after deployment. ', link);
      notice.hidden = false;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      confirmButton.disabled = cancel.disabled = false;
    }
  });
}
