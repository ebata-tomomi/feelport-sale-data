(() => {
  'use strict';
  const assets = 'https://ebata-tomomi.github.io/feelport-sale-data/';
  const root = document.documentElement;
  const canCommit = () => root.hasAttribute('data-fp-catalog-pending');
  const reasons = new Set(['milestone', 'rotation', 'quota_fill', 'continued']);
  const day = ago => new Date(Date.now() + 32400000 - ago * 86400000).toISOString().slice(0, 10);
  const validId = id => typeof id === 'string' && /^[0-9]+$/.test(id);
  const idOf = card => card.querySelector('a[href*="/items/"]')?.getAttribute('href')?.match(/\/items\/(\d+)/)?.[1];
  const unavailable = card => !!card.querySelector('.soldout,.auto-sold-label,.waitingForSale');
  const keyOf = card => card.querySelector('.product-title')?.textContent.normalize('NFKC')
    .replace(/【\s*[A-Z](?:\s*(?:訳あり|難あり|訳有り))?\s*】/gi, ' ')
    .trim().replace(/\s+/g, ' ').toLowerCase() || idOf(card);


  function representatives(cards) {
    const seen = new Set();
    const selected = [];
    for (const card of cards) {
      if (unavailable(card)) continue;
      const key = keyOf(card);
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(card);
      if (selected.length === 12) break;
    }
    return selected;
  }

  async function feed(timeout = 2500) {
    const response = await fetch(assets + 'daily_pickup.json', {
      cache: 'no-store', signal: AbortSignal.timeout(timeout)
    });
    if (!response.ok) return null;
    const payload = await response.json();
    if (!payload || ![day(0), day(1)].includes(payload.as_of) || !Array.isArray(payload.new)
        || payload.new.length > 12 || !payload.new.every(validId) || !Array.isArray(payload.pickup)
        || payload.pickup.length > 12 || !payload.pickup.every(row => row && validId(row.id) && reasons.has(row.reason))) return null;
    if (!Array.isArray(payload.all) || payload.all.length > 10000 || !payload.all.every(validId)
        || new Set(payload.all).size !== payload.all.length) return null;
    if (payload.reserve !== undefined && (!Array.isArray(payload.reserve)
        || !payload.reserve.every(row => row && validId(row.id) && reasons.has(row.reason)))) return null;
    const ids = [...payload.new, ...payload.pickup.map(row => row.id), ...(payload.reserve || []).map(row => row.id)];
    return new Set(ids).size === ids.length ? payload : null;
  }

  function cataloguePager(catalog) {
    const params = document.querySelector('[data-load-items-params]');
    if (!params || !/^\/my_theme_\d+\/0$/.test(params.dataset.urlParams || '')) return null;
    const endpoint = new URL(params.dataset.url, location.href);
    if (endpoint.origin !== location.origin || endpoint.pathname.replace(/\/$/, '') !== '/load_items') return null;
    const next = Number(catalog.querySelector('[data-load-items-next-page]')?.textContent);
    const max = Number(catalog.querySelector('[data-load-items-max-page]')?.textContent);
    if (max === 1) return {next: 2, max, suffix: params.dataset.urlParams, pages: new Map()};
    if (!Number.isInteger(next) || !Number.isInteger(max) || next < 2 || max < next) return null;
    return {next, max, suffix: params.dataset.urlParams, pages: new Map()};
  }

  function fetchPage(pager, page, signal) {
    if (pager.pages.has(page)) return pager.pages.get(page);
    const pending = (async () => {
      try {
        const response = await fetch('/load_items/' + page + pager.suffix, {
          signal, ...(pager.live ? {cache: 'no-store'} : {}), headers: {'X-Requested-With': 'XMLHttpRequest'}
        });
        if (!response.ok) return null;
        const template = document.createElement('template');
        template.innerHTML = await response.text();
        const cards = [...template.content.querySelectorAll('.product-card')];
        return cards.length && cards.every(idOf) ? cards : null;
      } catch {
        return null;
      }
    })();
    pager.pages.set(page, pending);
    pending.then(cards => { if (!cards) pager.pages.delete(page); });
    return pending;
  }

  function prepareCard(card) {
    card.classList.add('is-visible');
    card.querySelectorAll('img').forEach(img => { img.loading = 'lazy'; });
    card.querySelector('.product-media')?.classList.add('is-visible', 'is-loaded');
    return card;
  }

  function addUnique(known, cards) {
    for (const card of cards) {
      const id = idOf(card);
      if (id && !known.has(id)) known.set(id, card);
    }
  }

  async function pickupCards(pager, known, wanted, date, signal) {
    if (!pager || wanted.every(id => known.has(id))) return;
    const key = 'fp-pickup-card-pages:' + pager.suffix;
    let hints = {};
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved?.date === date) hints = saved.pages || {};
    } catch {}
    const found = {};
    const candidatePages = [...new Set(wanted.filter(id => !known.has(id)).map(id => hints[id]))]
      .filter(page => Number.isInteger(page) && page >= pager.next && page <= pager.max);
    const tried = new Set();
    async function scan(pages) {
      const batches = await Promise.all(pages.map(page => fetchPage(pager, page, signal)));
      batches.forEach((cards, index) => {
        if (!cards) return;
        const page = pages[index];
        tried.add(page);
        for (const card of cards) if (wanted.includes(idOf(card))) found[idOf(card)] = page;
        addUnique(known, cards);
      });
    }
    for (let offset = 0; offset < candidatePages.length && !wanted.every(id => known.has(id)); offset += 3) {
      await scan(candidatePages.slice(offset, offset + 3));
    }
    for (let page = pager.next; page <= pager.max && !signal.aborted && !wanted.every(id => known.has(id));) {
      const size = Math.min(page === pager.next ? 3 : 6, pager.max - page + 1);
      const batch = Array.from({length: size}, (_, offset) => page + offset).filter(n => !tried.has(n));
      await scan(batch);
      page += size;
    }
    try { sessionStorage.setItem(key, JSON.stringify({date, pages: {...hints, ...found}})); } catch {}
  }

  function showFirstRow() {
    const query = new URLSearchParams(location.search);
    const order = query.get('feelport_sort');
    if (location.pathname !== '/' || location.hash !== '#catalog'
        || query.get('feelport_all') !== '1' || (order && order !== 'newest')
        || !canCommit()) return;

    const catalog = document.getElementById('catalog');
    const grid = catalog?.querySelector('[data-load-items-grid]');
    const first = grid?.firstElementChild;
    if (!first?.matches('.product-card')) return;

    // Read the existing layout once before setting any reveal classes.
    const firstTop = first.offsetTop;
    const seen = new Set();
    const photos = [];
    for (const card of grid.children) {
      if (!card.matches('.product-card') || card.offsetTop !== firstTop) break;
      const id = idOf(card);
      if (!id || seen.has(id) || unavailable(card)) break;
      seen.add(id);
      const media = card.querySelector('.product-media');
      const photo = media?.querySelector(':scope > img[data-fp-photo]');
      if (photo) photos.push({card, id, media, photo});
    }
    if (!photos.length) return;

    const style = document.createElement('style');
    style.textContent = `
      #catalog[data-fp-first-row][data-hd-reveal] {
        opacity: 1;
        transition-property: transform;
      }
      #catalog[data-fp-first-row] .fp-first-photo,
      #catalog[data-fp-first-row] .fp-first-photo .product-media > img[data-fp-photo] {
        transition: none;
      }
      #catalog[data-fp-first-row] .fp-sort-status { opacity: 1 !important; }
      #catalog[data-fp-first-row]:has(.fp-first-photo-ready) .fp-sort-status { opacity: 0 !important; }
    `;
    document.head.append(style);
    catalog.setAttribute('data-fp-first-row', '');

    for (const {card, id, media, photo} of photos) {
      const reveal = () => {
        if (card.parentElement !== grid || idOf(card) !== id || unavailable(card) || !photo.naturalWidth) return;
        card.classList.add('fpv', 'fp-first-photo', 'fp-first-photo-ready', 'is-visible');
        media.classList.add('is-visible', 'is-loaded');
        requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove('fp-first-photo')));
      };
      if (photo.complete) reveal();
      else photo.addEventListener('load', reveal, {once: true});
    }
  }

  async function newestItems(catalog) {
    const grid = catalog.querySelector('[data-load-items-grid]');
    const more = catalog.querySelector('[data-load-items-root]');
    const button = more?.querySelector('[data-load-items-trigger]');
    const pager = cataloguePager(catalog);
    if (!grid || !button || !pager) return false;
    const seen = new Set();
    const queue = [];
    function buffer(cards, fromPage = false) {
      for (const card of cards) {
        const id = idOf(card);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (!unavailable(card)) queue.push(fromPage ? prepareCard(card) : card);
      }
    }
    buffer(grid.querySelectorAll(':scope > .product-card'));
    const pageSize = Math.min(24, seen.size) || 24;
    let next = pager.next;
    async function fill(count) {
      const signal = AbortSignal.timeout(10500);
      while (queue.length < count && next <= pager.max) {
        // The BASE list starts with up to 24 cards. When another page alone
        // cannot fill the requested prefix, load two pages concurrently.
        const pages = [next];
        if (next < pager.max && count - queue.length > pageSize) pages.push(next + 1);
        const pending = pages.map(page => fetchPage(pager, page, signal));
        for (const response of pending) {
          if (queue.length >= count) break;
          const cards = await response;
          if (!cards) return false;
          const size = seen.size;
          buffer(cards, true);
          // Do not advance past an entirely repeated page.
          if (seen.size === size) {
            pager.pages.delete(next);
            return false;
          }
          pager.pages.delete(next++);
        }
      }
      return true;
    }
    if (!await fill(72) || !canCommit()) return false;
    const message = document.createElement('p');
    message.hidden = true;
    message.setAttribute('role', 'status');
    more.after(message);
    function append(count) {
      grid.append(...queue.splice(0, count));
      more.hidden = !queue.length && next > pager.max;
    }
    let busy = false;
    more.addEventListener('click', async event => {
      if (!event.target.closest('[data-load-items-trigger]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (busy) return;
      busy = true;
      button.disabled = true;
      message.hidden = true;
      try {
        if (await fill(24)) append(24);
        else {
          message.textContent = '商品を取得できませんでした。「もっと見る」で再試行できます。';
          message.hidden = false;
        }
      } finally {
        busy = false;
        button.disabled = false;
      }
    }, true);
    let retained = 0;
    if (catalog.hasAttribute('data-fp-first-row')) {
      const current = [...grid.children];
      while (retained < 72 && current[retained] && current[retained] === queue[retained]) retained++;
      if (retained) {
        current.slice(retained).forEach(card => card.remove());
        queue.splice(0, retained);
      }
    }
    if (!retained) grid.replaceChildren();
    append(72 - retained);
    return true;
  }

  async function loadAllCards(catalog, known, live = false) {
    const pager = cataloguePager(catalog);
    if (!pager) return false;
    pager.live = live;
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10500)]);
    let next = pager.next;
    async function fillLane() {
      while (next <= pager.max && !signal.aborted) {
        const page = next++;
        if (!await fetchPage(pager, page, signal)) {
          abort.abort();
          return;
        }
      }
    }
    await Promise.all(Array.from({length: Math.min(6, pager.max - pager.next + 1)}, fillLane));
    if (signal.aborted) return false;
    // Request completion order must not affect BASE order or price ties.
    for (let page = pager.next; page <= pager.max; page++) {
      addUnique(known, (await pager.pages.get(page)).map(prepareCard));
    }
    return true;
  }

  async function home(catalog) {
    const grid = catalog.querySelector('[data-load-items-grid]');
    const pickup = catalog.querySelector('#daily-pickup');
    if (!grid || !pickup) return;
    const groups = pickup.querySelector('.product-grid');
    groups.className = grid.className;
    const known = new Map();
    addUnique(known, grid.querySelectorAll(':scope > .product-card'));
    const pager = cataloguePager(catalog);
    const signal = AbortSignal.timeout(16500);
    const native = () => representatives(known.values());
    const initial = native();
    const current = [...grid.querySelectorAll(':scope > .product-card')];
    if (initial.some((card, index) => card !== current[index])) grid.replaceChildren(...initial);
    else current.slice(initial.length).forEach(card => card.remove());

    const arrivals = (async () => {
      if (!pager) return initial;
      for (let page = pager.next; page <= pager.max && native().length < 12; page++) {
        const cards = await fetchPage(pager, page, signal);
        if (!cards) break;
        addUnique(known, cards);
      }
      const fresh = native();
      grid.append(...fresh.slice(initial.length).map(prepareCard));
      return fresh;
    })();
    const payload = await feed(6000).catch(() => null);
    const pickupKnown = new Map(known);
    if (payload) await pickupCards(pager, pickupKnown, payload.pickup.map(item => item.id), payload.as_of, signal);
    const fresh = await arrivals;
    addUnique(pickupKnown, known.values());
    const used = new Set(fresh.map(keyOf));
    const ids = new Set(fresh.map(idOf));
    const selected = [];
    let continued = 0;
    function pick(item) {
      const card = pickupKnown.get(item.id);
      if (selected.length === 12 || !card || unavailable(card) || ids.has(item.id)
          || used.has(keyOf(card)) || (item.reason === 'continued' && continued >= 2)) return;
      used.add(keyOf(card));
      ids.add(item.id);
      if (item.reason === 'continued') continued++;
      prepareCard(card);
      card.dataset.fpPlacementReason = item.reason;
      selected.push(card);
    }
    for (const item of payload?.pickup || []) pick(item);
    // The normal 12-card path does not make extra requests. Only fill gaps
    // from the pre-ranked eligible reserve, sharing the existing page cache.
    const reserve = payload?.reserve || [];
    for (let i = 0; i < reserve.length && selected.length < 12 && !signal.aborted;) {
      const batch = reserve.slice(i, i + (12 - selected.length));
      i += batch.length;
      const wanted = batch.filter(item => !pickupKnown.has(item.id)
        && !(item.reason === 'continued' && continued >= 2)).map(item => item.id);
      if (wanted.length) await pickupCards(pager, pickupKnown, wanted, payload.as_of, signal);
      batch.forEach(pick);
    }
    groups.replaceChildren(...selected);
    pickup.hidden = selected.length === 0;
    if (payload) catalog.dataset.fpPickupDate = payload.as_of;
  }

  const sortModes = {newest: 'newest_first', recommended: 'priority_order',
    'price-low': 'price_low', 'price-high': 'price_high'};

  function salePrice(card) {
    const price = card.querySelector('.product-price .sale') || card.querySelector('.product-price .proper');
    const label = price?.textContent.normalize('NFKC').trim();
    if (!label || !/^(?:¥ *)?[0-9][0-9,]*(?: *円)?$/.test(label)) return null;
    return Number(label.replace(/[^0-9]/g, ''));
  }

  async function recommendations() {
    const response = await fetch(assets + 'reorder_priority.json', {
      cache: 'no-store', signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) return null;
    const data = await response.json();
    return [day(0), day(1)].includes(data.as_of) && Array.isArray(data.priority_ids)
      && data.priority_ids.every(validId) && new Set(data.priority_ids).size === data.priority_ids.length ? data : null;
  }

  async function allItems(catalog, mode) {
    const grid = catalog.querySelector('[data-load-items-grid]');
    const more = catalog.querySelector('[data-load-items-root]');
    if (!grid || !more) return false;
    const metadata = feed();
    const known = new Map([...grid.querySelectorAll(':scope > .product-card')].filter(idOf).map(card => [idOf(card), card]));
    const [complete, payload] = await Promise.all([
      loadAllCards(catalog, known), metadata.catch(() => null)
    ]);
    // Leave BASE's native paginator available when any requested page is missing.
    if (!canCommit() || !complete) return false;
    let ordered = [...known.values()].filter(card => !unavailable(card));
    const byDate = new Map((payload?.all || []).map((id, index) => [id, index]));
    const dateOrder = (a, b) => (byDate.get(idOf(a)) ?? Infinity) - (byDate.get(idOf(b)) ?? Infinity);
    if (mode === 'price-low' || mode === 'price-high') {
      const prices = new Map(ordered.map(card => [card, salePrice(card)]));
      ordered.sort((a, b) => {
        const left = prices.get(a);
        const right = prices.get(b);
        if (left === null || right === null) return Number(left === null) - Number(right === null) || dateOrder(a, b);
        return (mode === 'price-low' ? left - right : right - left) || dateOrder(a, b);
      });
    }
    let shown = 0;
    function appendPage(count = 24) {
      const batch = ordered.slice(shown, shown + count);
      grid.append(...batch);
      shown += batch.length;
      more.hidden = shown >= ordered.length;
    }
    more.addEventListener('click', event => {
      if (!event.target.closest('[data-load-items-trigger]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      appendPage();
    }, true);
    grid.replaceChildren();
    appendPage(72);
    return true;
  }

  function displayCards(snapshot) {
    if (snapshot?.version !== 1 || !Array.isArray(snapshot.cards)
        || !snapshot.cards.length || snapshot.cards.length > 72
        ) return null;
    const ids = new Set();
    const cards = [];
    const template = document.createElement('template');
    const allowed = {article: ['class'], a: ['class', 'href'], div: ['class'],
      img: ['alt', 'class', 'src', 'loading'], h3: ['class'], p: ['class'], span: ['class'], del: ['class']};
    for (const row of snapshot.cards) {
      if (!Array.isArray(row) || !validId(row[0]) || ids.has(row[0])
          || typeof row[1] !== 'string' || row[1].length > 12000) return null;
      template.innerHTML = row[1];
      const card = template.content.firstElementChild;
      if (template.content.childElementCount !== 1 || !card?.matches('article.product-card')
          || idOf(card) !== row[0] || unavailable(card)) return null;
      for (const element of [card, ...card.querySelectorAll('*')]) {
        const tag = element.localName;
        if (!Object.hasOwn(allowed, tag) || element.getAttributeNames().some(name => !allowed[tag].includes(name))) return null;
        if (tag === 'a' && element.getAttribute('href') !== 'https://www.feelport.shop/items/' + row[0]) return null;
        if (tag === 'img' && !/^https:\/\/(?:baseec-img-mng|basefile|base-ec2)\.akamaized\.net\//.test(element.getAttribute('src'))) return null;
      }
      // Older daily snapshots may contain a localized BASE conversion.
      card.querySelectorAll('.product-price > :is(.proper,.sale,.list)').forEach(price => {
        const match = price.textContent.normalize('NFKC')
          .match(/^\s*JPY\s+([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\s*\([^()]+\))?\s*$/);
        if (match && !price.childElementCount) {
          price.textContent = '¥' + Number(match[1].replace(/,/g, '')).toLocaleString('ja-JP');
        }
      });
      cards.push(card);
      ids.add(row[0]);
    }
    return {cards, ids};
  }

  async function recommendedItems(catalog) {
    const payload = await recommendations().catch(() => null);
    const grid = catalog.querySelector('[data-load-items-grid]');
    const more = catalog.querySelector('[data-load-items-root]');
    const button = more?.querySelector('[data-load-items-trigger]');
    const pager = cataloguePager(catalog);
    if (!grid || !button || !pager || ![day(0), day(1)].includes(payload?.recommendation?.as_of)
        || payload.recommendation?.theme !== pager.suffix || !canCommit()) return false;
    const result = displayCards(payload.recommendation);
    if (!result) return false;
    const {cards, ids} = result;
    pager.live = true;
    const publishedIds = new Set(ids);
    const notice = document.createElement('p');
    notice.hidden = true;
    notice.setAttribute('role', 'status');
    more.after(notice);
    grid.replaceChildren(...cards.map(prepareCard));
    catalog.dataset.fpSnapshotRecommendation = 'true';
    catalog.dataset.fpPriorityDate = payload.as_of;
    catalog.dataset.fpPriorityIds = JSON.stringify(payload.priority_ids);
    let page = 1;
    const queue = [];
    more.addEventListener('click', async event => {
      if (!event.target.closest('[data-load-items-trigger]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (button.disabled) return;
      button.disabled = true;
      notice.hidden = true;
      try {
        const signal = AbortSignal.timeout(9000);
        while (queue.length < 24 && page <= pager.max) {
          const live = await fetchPage(pager, page, signal);
          if (!live) throw new Error('Could not load BASE cards');
          for (const card of live) {
            const id = idOf(card);
            if (publishedIds.has(id) || unavailable(card)) continue;
            publishedIds.add(id);
            queue.push(card);
          }
          pager.pages.delete(page++);
        }
        grid.append(...queue.splice(0, 24).map(prepareCard));
        more.hidden = !queue.length && page > pager.max;
      } catch {
        notice.textContent = '商品を取得できませんでした。「もっと見る」で再試行できます。';
        notice.hidden = false;
      } finally {
        button.disabled = false;
      }
    }, true);
    return true;
  }

  async function fillNative(catalog) {
    const grid = catalog.querySelector('[data-load-items-grid]');
    const more = catalog.querySelector('[data-load-items-root]');
    const button = more?.querySelector('[data-load-items-trigger]');
    if (!grid || !button) return;
    const count = () => grid.querySelectorAll(':scope > .product-card').length;
    for (let attempt = 0; attempt < 12 && count() < 72; attempt++) {
      if (!button.isConnected || button.disabled || button.getClientRects().length === 0) break;
      const before = count();
      const grew = await new Promise(resolve => {
        const observer = new MutationObserver(() => { if (count() > before) finish(true); });
        const timer = setTimeout(() => finish(false), 2500);
        function finish(changed) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(changed);
        }
        observer.observe(grid, {childList: true});
        button.click();
      });
      if (!grew) break;
    }
  }

  const sortMessages = {
    newest: '新着順に並び替えています…',
    recommended: 'おすすめ順に並び替えています…',
    'price-low': '価格の低い順に並び替えています…',
    'price-high': '価格の高い順に並び替えています…'
  };

  async function withSortStatus(catalog, mode, sortItems) {
    const grid = catalog.querySelector('[data-load-items-grid]');
    if (!grid) return sortItems();
    if (!document.querySelector('#fp-sort-loader-style')) {
      const style = document.createElement('style');
      style.id = 'fp-sort-loader-style';
      style.textContent = `#catalog .fp-sort-status {
  position: relative;
  height: 0;
  z-index: 1;
  pointer-events: none;
}
#catalog .fp-sort-status-message {
  position: absolute;
  inset-inline: 0;
  inset-block-start: clamp(26px, 7vw, 92px);
  display: grid;
  justify-items: center;
  gap: 12px;
  padding-inline: 12px;
  color: #8A5F68;
  text-align: center;
  font-size: 14px;
  line-height: 1.5;
}
#catalog .fp-sort-status-message::before {
  content: "";
  box-sizing: border-box;
  width: 28px;
  height: 28px;
  border: 2px solid #eee5e7;
  border-top-color: #8A5F68;
  border-radius: 50%;
  animation: fp-sort-spin .8s linear infinite;
}
@keyframes fp-sort-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  #catalog .fp-sort-status-message::before { animation: none; }
}
`;
      document.head.append(style);
    }
    const status = document.createElement('div');
    status.className = 'fp-sort-status';
    status.setAttribute('role', 'status');
    const message = document.createElement('span');
    message.className = 'fp-sort-status-message';
    status.append(message);
    let deadline = 0;
    const show = setTimeout(() => {
      grid.before(status);
      message.textContent = sortMessages[mode];
      deadline = setTimeout(() => status.remove(), 12000);
    }, 250);
    try {
      return await sortItems();
    } finally {
      clearTimeout(show);
      clearTimeout(deadline);
      status.remove();
    }
  }

  async function run() {
    const catalog = document.querySelector('#catalog');
    const query = new URLSearchParams(location.search);
    if (!catalog || location.pathname !== '/' || query.has('q') || query.has('feelport_continue') || query.has('page')) return;
    if (query.get('feelport_all') === '1') {
      const heading = catalog.querySelector('#feelport-arrival-title');
      if (heading) {
        heading.firstChild.textContent = 'All Item ';
        heading.querySelector('span').textContent = 'すべての商品';
      }
      const order = query.get('feelport_sort');
      const mode = Object.hasOwn(sortModes, order) ? order : 'newest';
      const sort = catalog.querySelector('#feelport-sort');
      if (sort) {
        sort.hidden = false;
        const select = sort.querySelector('select');
        select.value = mode;
        select.addEventListener('change', () => {
          const target = new URL(location.href);
          if (select.value === 'newest') target.searchParams.delete('feelport_sort');
          else target.searchParams.set('feelport_sort', select.value);
          target.hash = 'catalog';
          location.assign(target);
        });
      }
      const sorted = await withSortStatus(catalog, mode, () =>
        mode === 'newest' ? newestItems(catalog)
          : mode === 'recommended' ? recommendedItems(catalog) : allItems(catalog, mode)
      ).catch(() => false);
      root.removeAttribute('data-fp-catalog-pending');
      if (!sorted) {
        if (mode !== 'recommended') await fillNative(catalog);
        if (sort) {
          const message = document.createElement('p');
          message.textContent = '並び替えを適用できませんでした。標準の一覧を表示しています。';
          message.setAttribute('role', 'status');
          sort.after(message);
        }
      }
      catalog.dataset.fpAllMode = sorted ? sortModes[mode] : 'base_order';
      catalog.dataset.fpReorderStatus = sorted && mode === 'recommended' ? 'applied' : 'normal';
    } else if (catalog.hasAttribute('data-home-new')) {
      try {
        await home(catalog);
      } finally {
        if (canCommit() && !catalog.dataset.fpPickupDate) {
          const grid = catalog.querySelector('[data-load-items-grid]');
          const cards = [...grid.querySelectorAll(':scope > .product-card')];
          const first = new Set(representatives(cards));
          cards.forEach(card => { if (!first.has(card)) card.remove(); });
        }
        catalog.dataset.fpHomeMode = 'daily_pickup';
        root.removeAttribute('data-fp-catalog-pending');
        catalog.dataset.fpReorderStatus = 'normal';
      }
    }
  }
  showFirstRow();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, {once: true});
  else run();
})();
