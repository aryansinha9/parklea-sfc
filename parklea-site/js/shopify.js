// Shopify Storefront API client + cart drawer for the club shop.
//
// The site stays a static site: the shop and product pages read products from
// the club's Shopify store in the browser, keep a Shopify cart, and send the
// buyer to Shopify's hosted checkout. Products, stock, payments and orders all
// live in Shopify — admins never touch this code to sell something new.
//
// Configure in .env (local) and Vercel → Settings → Environment Variables:
//   VITE_SHOPIFY_STORE_DOMAIN       e.g. parklea-sfc.myshopify.com
//   VITE_SHOPIFY_STOREFRONT_TOKEN   public Storefront API token from the
//                                   Headless sales channel (safe to expose —
//                                   it can only read products and build carts)
// Setting the domain to "mock.shop" points at Shopify's public demo catalogue,
// handy for local development before the club's store exists.

const DOMAIN = (import.meta.env.VITE_SHOPIFY_STORE_DOMAIN || '').trim();
const TOKEN = (import.meta.env.VITE_SHOPIFY_STOREFRONT_TOKEN || '').trim();
const API_VERSION = '2026-10';
const IS_MOCK = DOMAIN === 'mock.shop';
const ENDPOINT = IS_MOCK ? 'https://mock.shop/api' : `https://${DOMAIN}/api/${API_VERSION}/graphql.json`;
const CART_KEY = 'psfc_cart_id';

export const isConfigured = Boolean(DOMAIN && (TOKEN || IS_MOCK));

// ---------- helpers ----------

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export function money(m) {
  if (!m) return '';
  const n = Number(m.amount);
  return new Intl.NumberFormat('en-AU', {
    style: 'currency', currency: m.currencyCode || 'AUD',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
  }).format(n);
}

// Product descriptions come from the club's own Shopify admin, but strip
// anything active before it goes into the page anyway.
export function safeHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,link,meta').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    [...el.attributes].forEach((a) => {
      const name = a.name.toLowerCase();
      if (name.startsWith('on') || name === 'style' ||
          ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(a.value))) {
        el.removeAttribute(a.name);
      }
    });
  });
  return doc.body.firstChild.innerHTML;
}

const store = {
  get() { try { return localStorage.getItem(CART_KEY); } catch { return null; } },
  set(id) { try { id ? localStorage.setItem(CART_KEY, id) : localStorage.removeItem(CART_KEY); } catch { /* private mode */ } },
};

export async function gql(query, variables = {}) {
  if (!isConfigured) throw new Error('Shopify is not configured');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (TOKEN) headers['X-Shopify-Storefront-Access-Token'] = TOKEN;
  const res = await fetch(ENDPOINT, { method: 'POST', headers, body: JSON.stringify({ query, variables }) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.errors) {
    throw new Error(json.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`);
  }
  return json.data;
}

// ---------- catalogue ----------

const MONEY = 'amount currencyCode';
const CARD = `
  id handle title productType availableForSale
  featuredImage { url(transform: { maxWidth: 720 }) altText }
  priceRange { minVariantPrice { ${MONEY} } maxVariantPrice { ${MONEY} } }
  collections(first: 10) { nodes { handle } }
`;

export async function fetchCatalogue() {
  const data = await gql(`query Catalogue @inContext(country: AU) {
    collections(first: 20) { nodes { handle title } }
    products(first: 100, sortKey: TITLE) { nodes { ${CARD} } }
  }`);
  const products = data.products.nodes;
  // Only offer filter chips for collections that actually hold a product.
  const used = new Set(products.flatMap((p) => p.collections.nodes.map((c) => c.handle)));
  const collections = data.collections.nodes.filter((c) => used.has(c.handle));
  return { products, collections };
}

export async function fetchProduct(handle) {
  const data = await gql(`query Product($handle: String!) @inContext(country: AU) {
    product(handle: $handle) {
      id handle title productType descriptionHtml availableForSale
      options { name optionValues { name } }
      images(first: 12) { nodes { url(transform: { maxWidth: 1200 }) altText } }
      variants(first: 100) { nodes {
        id title availableForSale
        selectedOptions { name value }
        price { ${MONEY} } compareAtPrice { ${MONEY} }
        image { url(transform: { maxWidth: 1200 }) altText }
      } }
    }
  }`, { handle });
  return data.product;
}

// ---------- cart ----------

const CART = `
  id checkoutUrl totalQuantity
  cost { subtotalAmount { ${MONEY} } }
  lines(first: 100) { nodes {
    id quantity
    cost { totalAmount { ${MONEY} } }
    merchandise { ... on ProductVariant {
      id title
      image { url(transform: { maxWidth: 200 }) altText }
      product { title handle }
    } }
  } }
`;

let cart = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn(cart));
export const onCartChange = (fn) => { listeners.add(fn); fn(cart); return () => listeners.delete(fn); };

function takeCart(payload) {
  const errs = payload?.userErrors || [];
  if (errs.length) throw new Error(errs.map((e) => e.message).join('; '));
  cart = payload.cart;
  store.set(cart?.id);
  emit();
  return cart;
}

export async function loadCart() {
  const id = store.get();
  if (!id || !isConfigured) { emit(); return null; }
  try {
    const data = await gql(`query Cart($id: ID!) { cart(id: $id) { ${CART} } }`, { id });
    cart = data.cart; // null once the cart has been checked out or expired
    if (!cart) store.set(null);
  } catch (err) {
    console.error('[shop] could not load cart:', err);
  }
  emit();
  return cart;
}

export async function addToCart(merchandiseId, quantity = 1) {
  const lines = [{ merchandiseId, quantity }];
  if (cart?.id) {
    const d = await gql(`mutation Add($cartId: ID!, $lines: [CartLineInput!]!) {
      cartLinesAdd(cartId: $cartId, lines: $lines) { cart { ${CART} } userErrors { message } }
    }`, { cartId: cart.id, lines });
    return takeCart(d.cartLinesAdd);
  }
  const d = await gql(`mutation Create($input: CartInput!) {
    cartCreate(input: $input) { cart { ${CART} } userErrors { message } }
  }`, { input: { lines, buyerIdentity: { countryCode: 'AU' } } });
  return takeCart(d.cartCreate);
}

export async function updateLine(lineId, quantity) {
  if (quantity <= 0) {
    const d = await gql(`mutation Remove($cartId: ID!, $lineIds: [ID!]!) {
      cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { cart { ${CART} } userErrors { message } }
    }`, { cartId: cart.id, lineIds: [lineId] });
    return takeCart(d.cartLinesRemove);
  }
  const d = await gql(`mutation Update($cartId: ID!, $lines: [CartLineUpdateInput!]!) {
    cartLinesUpdate(cartId: $cartId, lines: $lines) { cart { ${CART} } userErrors { message } }
  }`, { cartId: cart.id, lines: [{ id: lineId, quantity }] });
  return takeCart(d.cartLinesUpdate);
}

// ---------- cart drawer UI ----------

function lineHtml(line) {
  const m = line.merchandise;
  const variant = m.title && m.title !== 'Default Title' ? `<div class="cart-line-variant">${esc(m.title)}</div>` : '';
  const img = m.image
    ? `<img src="${esc(m.image.url)}" alt="${esc(m.image.altText || m.product.title)}" loading="lazy" />`
    : '<div class="cart-line-noimg"></div>';
  return `<li class="cart-line" data-line="${esc(line.id)}">
    <a href="product?handle=${encodeURIComponent(m.product.handle)}" class="cart-line-img">${img}</a>
    <div class="cart-line-body">
      <a href="product?handle=${encodeURIComponent(m.product.handle)}" class="cart-line-title">${esc(m.product.title)}</a>
      ${variant}
      <div class="qty" role="group" aria-label="Quantity">
        <button type="button" data-qty="-1" aria-label="Decrease quantity">−</button>
        <span>${line.quantity}</span>
        <button type="button" data-qty="1" aria-label="Increase quantity">+</button>
      </div>
    </div>
    <div class="cart-line-end">
      <div class="cart-line-price">${money(line.cost.totalAmount)}</div>
      <button type="button" class="cart-line-remove" data-remove>Remove</button>
    </div>
  </li>`;
}

export function mountCartDrawer() {
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="cart-overlay" data-cart-close></div>
    <aside class="cart-drawer" id="cartDrawer" role="dialog" aria-modal="true" aria-labelledby="cartTitle" aria-hidden="true">
      <div class="cart-head">
        <h3 id="cartTitle">Your cart</h3>
        <button type="button" class="cart-x" data-cart-close aria-label="Close cart">×</button>
      </div>
      <div class="cart-body"><ul class="cart-lines"></ul><p class="cart-empty">Your cart is empty.</p></div>
      <div class="cart-foot">
        <div class="cart-subtotal"><span>Subtotal</span><strong data-cart-subtotal></strong></div>
        <p class="cart-note">Pickup and shipping options are chosen at checkout.</p>
        <a class="btn btn-primary cart-checkout" href="#"><span>Checkout</span><span class="btn-arrow"></span></a>
        <div class="cart-error" role="alert"></div>
      </div>
    </aside>`;
  document.body.append(...wrap.children);

  const drawer = document.getElementById('cartDrawer');
  const linesEl = drawer.querySelector('.cart-lines');
  const errEl = drawer.querySelector('.cart-error');
  const checkout = drawer.querySelector('.cart-checkout');

  const open = () => {
    document.body.classList.add('cart-is-open');
    drawer.setAttribute('aria-hidden', 'false');
    drawer.querySelector('.cart-x').focus();
  };
  const close = () => {
    document.body.classList.remove('cart-is-open');
    drawer.setAttribute('aria-hidden', 'true');
  };

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-cart-open]')) { e.preventDefault(); open(); }
    if (e.target.closest('[data-cart-close]')) close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  linesEl.addEventListener('click', async (e) => {
    const li = e.target.closest('.cart-line');
    if (!li) return;
    const line = cart.lines.nodes.find((l) => l.id === li.dataset.line);
    const step = e.target.closest('[data-qty]');
    const remove = e.target.closest('[data-remove]');
    if (!line || (!step && !remove)) return;
    const qty = remove ? 0 : line.quantity + Number(step.dataset.qty);
    li.classList.add('is-busy');
    errEl.textContent = '';
    try { await updateLine(line.id, qty); } catch (err) {
      console.error('[shop] cart update failed:', err);
      errEl.textContent = 'Couldn\'t update your cart. Please try again.';
      li.classList.remove('is-busy');
    }
  });

  onCartChange((c) => {
    const lines = c?.lines?.nodes || [];
    const count = c?.totalQuantity || 0;
    linesEl.innerHTML = lines.map(lineHtml).join('');
    drawer.classList.toggle('is-empty', lines.length === 0);
    drawer.querySelector('[data-cart-subtotal]').textContent = c ? money(c.cost.subtotalAmount) : '';
    checkout.href = c?.checkoutUrl || '#';
    document.querySelectorAll('[data-cart-count]').forEach((el) => { el.textContent = count; });
    document.querySelectorAll('[data-cart-open]').forEach((el) => el.classList.toggle('has-items', count > 0));
  });

  return { open, close };
}
