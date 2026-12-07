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


  function orderVariants(cards) {
    const groups = new Map();
    cards.forEach((card, index) => {
      const title = card.querySelector('.product-title')?.textContent.normalize('NFKC').trim();
      const match = title?.match(/^(.+?)\s*【\s*([A-Z])\s*(?:(?:訳|難)\s*(?:あり|有り))?\s*】$/u);
      if (!match || !match[1].trim()) return;
      const name = match[1].trim();
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({card, index, variant: match[2]});
    });
    const result = [...cards];
    for (const group of groups.values()) {
      if (group.length < 2 || new Set(group.map(item => item.variant)).size !== group.length) continue;
      const ordered = [...group].sort((a, b) => a.variant.charCodeAt(0) - b.variant.charCodeAt(0));
      group.forEach(({index}, i) => { result[index] = ordered[i].card; });
    }
    return result;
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
    const ids = [...payload.new, ...payload.pickup.map(row => row.id)];
    return new Set(ids).size === ids.length ? payload : null;
  }

  async function loadCards(catalog, known, wanted, full = false) {
    const params = document.querySelector('[data-load-items-params]');
    if (!params || !/^\/my_theme_\d+\/0$/.test(params.dataset.urlParams || '')) return;
    const endpoint = new URL(params.dataset.url, location.href);
    if (endpoint.origin !== location.origin || endpoint.pathname.replace(/\/$/, '') !== '/load_items') return;
    const next = Number(catalog.querySelector('[data-load-items-next-page]')?.textContent);
    const max = Number(catalog.querySelector('[data-load-items-max-page]')?.textContent);
    if (max === 1 && known.size) return true;
    if (!Number.isInteger(next) || !Number.isInteger(max) || next < 2 || max < next) return false;
    const limit = max + 1;
    const signal = AbortSignal.timeout(10500);
    for (let page = next; page < limit; page += 6) {
      if (!full && wanted.every(id => known.has(id)) && [...known.values()].filter(card => !unavailable(card)).length >= 12) break;
      const batches = await Promise.all(Array.from({length: Math.min(6, limit - page)}, async (_, i) => {
        try {
          const response = await fetch('/load_items/' + (page + i) + params.dataset.urlParams, {
            signal, headers: {'X-Requested-With': 'XMLHttpRequest'}
          });
          if (!response.ok) return null;
          const template = document.createElement('template');
          template.innerHTML = await response.text();
          const cards = [...template.content.querySelectorAll('.product-card')];
          return cards.length && cards.every(idOf) ? cards : null;
        } catch {
          return null;
        }
      }));
      if (full && batches.includes(null)) return false;
      for (const card of batches.filter(Boolean).flat()) {
        const id = idOf(card);
        if (id && !known.has(id)) {
          card.classList.add('is-visible');
          card.querySelectorAll('img').forEach(img => { img.loading = 'lazy'; });
          card.querySelector('.product-media')?.classList.add('is-visible', 'is-loaded');
          known.set(id, card);
        }
      }
      if (signal.aborted) return false;
    }
    return true;
  }

  async function home(catalog) {
    const grid = catalog.querySelector('[data-load-items-grid]');
    const pickup = catalog.querySelector('#daily-pickup');
    if (!grid || !pickup) return;
    if (canCommit()) {
      const cards = [...grid.querySelectorAll(':scope > .product-card')];
      const first = cards.slice(0, 12);
      const ordered = orderVariants(first);
      if (ordered.some((card, index) => card !== first[index])) {
        grid.replaceChildren(...ordered, ...cards.slice(12));
      }
    }
    const groups = pickup.querySelector('.product-grid');
    groups.className = grid.className;
    const known = new Map();
    for (const card of grid.querySelectorAll(':scope > .product-card')) {
      const id = idOf(card);
      if (id && !known.has(id)) known.set(id, card);
    }
    const payload = await feed(6000).catch(() => null);
    await loadCards(catalog, known, payload ? [...payload.new, ...payload.pickup.map(item => item.id)] : []);
    // The first-paint deadline protects New Arrival only. Pick Up can still
    // populate its own grid when a cold request finishes after that deadline.
    const current = [...grid.querySelectorAll(':scope > .product-card')];
    const canUpdateNew = canCommit();
    const order = new Map((payload?.all || []).map((id, index) => [id, index]));
    const fresh = canUpdateNew ? orderVariants([...known.values()].filter(card => idOf(card) && !unavailable(card))
      .sort((a, b) => (order.get(idOf(a)) ?? Infinity) - (order.get(idOf(b)) ?? Infinity)).slice(0, 12))
      : current.slice(0, 12);
    const used = new Set(fresh.map(keyOf));
    const ids = new Set(fresh.map(idOf));
    const selected = [];
    for (const item of payload?.pickup || []) {
      const card = known.get(item.id);
      if (!card || unavailable(card) || ids.has(item.id) || used.has(keyOf(card))) continue;
      used.add(keyOf(card));
      card.dataset.fpPlacementReason = item.reason;
      selected.push(card);
    }
    if (canUpdateNew && fresh.some((card, index) => card !== current[index])) grid.replaceChildren(...fresh);
    else current.slice(fresh.length).forEach(card => card.remove());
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
    const metadata = mode === 'recommended' ? recommendations() : feed();
    const known = new Map([...grid.querySelectorAll(':scope > .product-card')].filter(idOf).map(card => [idOf(card), card]));
    const [complete, payload] = await Promise.all([
      loadCards(catalog, known, [], true), metadata.catch(() => null)
    ]);
    // Leave BASE's native paginator available when any requested page is missing.
    if (!canCommit() || !complete || (mode === 'newest' || mode === 'recommended') && !payload) return false;
    let ordered = [...known.values()].filter(card => !unavailable(card));
    const native = [...ordered];
    const byDate = new Map((payload?.all || []).map((id, index) => [id, index]));
    const dateOrder = (a, b) => (byDate.get(idOf(a)) ?? Infinity) - (byDate.get(idOf(b)) ?? Infinity);
    if (mode === 'newest') ordered = orderVariants(ordered.sort(dateOrder));
    if (mode === 'price-low' || mode === 'price-high') {
      const prices = new Map(ordered.map(card => [card, salePrice(card)]));
      ordered.sort((a, b) => {
        const left = prices.get(a);
        const right = prices.get(b);
        if (left === null || right === null) return Number(left === null) - Number(right === null) || dateOrder(a, b);
        return (mode === 'price-low' ? left - right : right - left) || dateOrder(a, b);
      });
    }
    if (mode === 'recommended') {
      const keys = new Set();
      const promoted = [];
      for (const id of payload.priority_ids) {
        const card = known.get(id);
        if (!card || unavailable(card) || keys.has(keyOf(card))) continue;
        keys.add(keyOf(card));
        promoted.push(card);
      }
      const already = new Set(promoted);
      ordered = [...promoted, ...native.filter(card => !already.has(card))];
      catalog.dataset.fpPriorityDate = payload.as_of;
      catalog.dataset.fpPriorityIds = JSON.stringify(payload.priority_ids);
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
      const sorted = await allItems(catalog, mode).catch(() => false);
      root.removeAttribute('data-fp-catalog-pending');
      if (!sorted) {
        await fillNative(catalog);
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
          const first = new Set(cards.filter(card => !unavailable(card)).slice(0,12));
          cards.forEach(card => { if (!first.has(card)) card.remove(); });
        }
        if (canCommit() || catalog.dataset.fpPickupDate) catalog.dataset.fpHomeMode = 'daily_pickup';
        root.removeAttribute('data-fp-catalog-pending');
        catalog.dataset.fpReorderStatus = 'normal';
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, {once: true});
  else run();
})();
