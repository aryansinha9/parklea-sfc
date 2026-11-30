// Shop listing page (shop.html): product grid + collection filter chips.
import { isConfigured, fetchCatalogue, loadCart, mountCartDrawer, esc, money } from './shopify.js';

const grid = document.getElementById('shopGrid');
const filters = document.getElementById('shopFilters');

function priceLabel(p) {
  const min = p.priceRange.minVariantPrice;
  const max = p.priceRange.maxVariantPrice;
  return Number(min.amount) === Number(max.amount) ? money(min) : `From ${money(min)}`;
}

function card(p) {
  const img = p.featuredImage
    ? `<img src="${esc(p.featuredImage.url)}" alt="${esc(p.featuredImage.altText || p.title)}" loading="lazy" />`
    : '<div class="shop-card-noimg">PSFC</div>';
  const soldOut = p.availableForSale ? '' : '<span class="shop-badge">Sold out</span>';
  return `<a class="shop-card${p.availableForSale ? '' : ' is-soldout'}" href="product?handle=${encodeURIComponent(p.handle)}">
    <div class="shop-card-img">${img}${soldOut}</div>
    <div class="shop-card-body">
      ${p.productType ? `<div class="shop-card-type">${esc(p.productType)}</div>` : ''}
      <h3 class="shop-card-title">${esc(p.title)}</h3>
      <div class="shop-card-price">${priceLabel(p)}</div>
    </div>
  </a>`;
}

function message(title, text) {
  grid.innerHTML = `<div class="shop-message"><h3>${title}</h3><p>${text}</p></div>`;
}

async function init() {
  if (!isConfigured) {
    filters.hidden = true;
    message('Opening soon', 'The new Parklea SFC shop is being stocked. Check back shortly for kits, training gear and supporter merch.');
    return;
  }
  mountCartDrawer();
  loadCart();

  try {
    const { products, collections } = await fetchCatalogue();
    if (!products.length) {
      filters.hidden = true;
      message('New stock coming soon', 'There\'s nothing in the shop right now — check back soon.');
      return;
    }

    let active = new URLSearchParams(location.search).get('collection') || 'all';
    if (active !== 'all' && !collections.some((c) => c.handle === active)) active = 'all';

    const render = () => {
      const list = active === 'all' ? products
        : products.filter((p) => p.collections.nodes.some((c) => c.handle === active));
      grid.innerHTML = list.map(card).join('');
      filters.querySelectorAll('button').forEach((b) => {
        const on = b.dataset.collection === active;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on);
      });
    };

    filters.hidden = collections.length < 2;
    filters.innerHTML = [{ handle: 'all', title: 'All products' }, ...collections]
      .map((c) => `<button type="button" data-collection="${esc(c.handle)}">${esc(c.title)}</button>`).join('');
    filters.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-collection]');
      if (!b) return;
      active = b.dataset.collection;
      const url = new URL(location.href);
      if (active === 'all') url.searchParams.delete('collection'); else url.searchParams.set('collection', active);
      history.replaceState(null, '', url);
      render();
    });
    render();
  } catch (err) {
    console.error('[shop] could not load products:', err);
    message('Shop unavailable', 'We couldn\'t load the shop just now. Please refresh the page or try again later.');
  }
}

init();
