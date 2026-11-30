// Product page (product.html?handle=...): gallery, size/variant picker, add to cart.
import {
  isConfigured, fetchProduct, loadCart, mountCartDrawer, addToCart, esc, money, safeHtml,
} from './shopify.js';

const root = document.getElementById('product');
const handle = new URLSearchParams(location.search).get('handle');

function notFound(text) {
  root.innerHTML = `<div class="shop-message"><h3>Product not found</h3><p>${text}</p>
    <a href="shop" class="btn btn-primary on-light"><span>Back to the shop</span><span class="btn-arrow"></span></a></div>`;
}

function render(p, drawer) {
  document.title = `${p.title} — Parklea SFC Shop`;
  const variants = p.variants.nodes;
  // Shopify gives single-variant products one "Title: Default Title" option — hide it.
  const options = p.options.filter((o) => !(o.optionValues.length === 1 && o.optionValues[0].name === 'Default Title'));

  // Start on the first in-stock variant.
  const first = variants.find((v) => v.availableForSale) || variants[0];
  const selected = Object.fromEntries(first.selectedOptions.map((o) => [o.name, o.value]));
  const images = p.images.nodes;

  const optionHtml = options.map((o) => `
    <fieldset class="pd-option" data-option="${esc(o.name)}">
      <legend>${esc(o.name)}<span class="pd-option-value"></span></legend>
      <div class="pd-pills">
        ${o.optionValues.map((v) => `<button type="button" class="pd-pill" data-value="${esc(v.name)}">${esc(v.name)}</button>`).join('')}
      </div>
    </fieldset>`).join('');

  root.innerHTML = `
    <div class="pd-crumbs">
      <a href="shop" class="pd-back">← Back to shop</a>
      <button type="button" class="cart-open" data-cart-open>Cart <span data-cart-count>0</span></button>
    </div>
    <div class="pd-grid">
      <div class="pd-gallery">
        <div class="pd-main">${images[0] ? `<img src="${esc(images[0].url)}" alt="${esc(images[0].altText || p.title)}" />` : '<div class="shop-card-noimg">PSFC</div>'}</div>
        ${images.length > 1 ? `<div class="pd-thumbs">${images.map((im, i) => `
          <button type="button" class="pd-thumb${i === 0 ? ' is-active' : ''}" data-src="${esc(im.url)}" data-alt="${esc(im.altText || p.title)}" aria-label="Show image ${i + 1}">
            <img src="${esc(im.url)}" alt="" loading="lazy" />
          </button>`).join('')}</div>` : ''}
      </div>
      <div class="pd-info">
        ${p.productType ? `<div class="pd-type">${esc(p.productType)}</div>` : ''}
        <h1 class="pd-title">${esc(p.title)}</h1>
        <div class="pd-price"><span class="pd-now"></span><s class="pd-was"></s></div>
        ${optionHtml}
        <div class="pd-buy">
          <div class="qty qty-lg" role="group" aria-label="Quantity">
            <button type="button" data-step="-1" aria-label="Decrease quantity">−</button>
            <span class="pd-qty">1</span>
            <button type="button" data-step="1" aria-label="Increase quantity">+</button>
          </div>
          <button type="button" class="btn btn-primary on-light pd-add"><span>Add to cart</span><span class="btn-arrow"></span></button>
        </div>
        <div class="pd-status" role="status" aria-live="polite"></div>
        <div class="pd-desc">${safeHtml(p.descriptionHtml)}</div>
      </div>
    </div>`;

  const mainImg = () => root.querySelector('.pd-main img');
  const addBtn = root.querySelector('.pd-add');
  const addLabel = addBtn.querySelector('span');
  const status = root.querySelector('.pd-status');
  let qty = 1;

  const current = () => variants.find((v) => v.selectedOptions.every((o) => selected[o.name] === o.value));

  // Would picking `value` for `name` (keeping the other choices) give an in-stock variant?
  const inStock = (name, value) => variants.some((v) => v.availableForSale &&
    v.selectedOptions.every((o) => (o.name === name ? o.value === value : selected[o.name] === o.value)));

  const update = () => {
    const v = current();
    root.querySelectorAll('.pd-option').forEach((fs) => {
      const name = fs.dataset.option;
      fs.querySelector('.pd-option-value').textContent = `: ${selected[name]}`;
      fs.querySelectorAll('.pd-pill').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.value === selected[name]);
        b.setAttribute('aria-pressed', b.dataset.value === selected[name]);
        b.classList.toggle('is-unavailable', !inStock(name, b.dataset.value));
      });
    });
    root.querySelector('.pd-now').textContent = v ? money(v.price) : '';
    const was = v?.compareAtPrice && Number(v.compareAtPrice.amount) > Number(v.price.amount);
    root.querySelector('.pd-was').textContent = was ? money(v.compareAtPrice) : '';
    const ok = Boolean(v && v.availableForSale);
    addBtn.disabled = !ok;
    addBtn.classList.toggle('is-disabled', !ok);
    addLabel.textContent = !v ? 'Unavailable' : ok ? 'Add to cart' : 'Sold out';
    if (v?.image && mainImg()) { mainImg().src = v.image.url; mainImg().alt = v.image.altText || p.title; }
  };

  root.addEventListener('click', async (e) => {
    const pill = e.target.closest('.pd-pill');
    if (pill) {
      selected[pill.closest('.pd-option').dataset.option] = pill.dataset.value;
      status.textContent = '';
      update();
      return;
    }
    const thumb = e.target.closest('.pd-thumb');
    if (thumb && mainImg()) {
      mainImg().src = thumb.dataset.src;
      mainImg().alt = thumb.dataset.alt;
      root.querySelectorAll('.pd-thumb').forEach((t) => t.classList.toggle('is-active', t === thumb));
      return;
    }
    const step = e.target.closest('[data-step]');
    if (step) {
      qty = Math.min(20, Math.max(1, qty + Number(step.dataset.step)));
      root.querySelector('.pd-qty').textContent = qty;
      return;
    }
    if (e.target.closest('.pd-add')) {
      const v = current();
      if (!v?.availableForSale) return;
      addBtn.disabled = true;
      addLabel.textContent = 'Adding…';
      status.textContent = '';
      try {
        await addToCart(v.id, qty);
        drawer.open();
      } catch (err) {
        console.error('[shop] add to cart failed:', err);
        status.textContent = 'Couldn\'t add that to your cart. Please try again.';
      }
      update();
    }
  });

  update();
}

async function init() {
  if (!isConfigured) { notFound('The shop is opening soon.'); return; }
  if (!handle) { notFound('No product was selected.'); return; }
  const drawer = mountCartDrawer();
  loadCart();
  try {
    const p = await fetchProduct(handle);
    if (!p) { notFound('That product may have sold out or been removed.'); return; }
    render(p, drawer);
  } catch (err) {
    console.error('[shop] could not load product:', err);
    notFound('We couldn\'t load this product just now. Please refresh the page or try again later.');
  }
}

init();
