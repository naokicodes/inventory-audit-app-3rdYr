// Step ui-shell (ADR-111): one top bar and one grouped menu on every page.
// Each page keeps an empty <nav></nav> and loads this script right after it;
// this file is the one link list. <body data-shell="login"> gets the logo only
// (no menu, no name). The name comes from one fetch of /api/auth/me; if that
// fails, the bar shows Log in and the page works as before.
//
// Everyone sees every link for now (ADR-111): following each person's roles
// comes with login-tonight. The server's refusals are unchanged.
//
// Public API (window.AppShell):
//   groups - [{ name, links: [{ label, href }] }], the same list Home builds from.
//   me     - a Promise of the logged-in user, or null (logged out or /me failed).
//   logOut() - logs out and opens the login page.
//
// Step site-picker (ADR-091, ADR-124): the restaurants a person can use, for
// the Landing, Typed sales, Stock Receipts, Allocations and Dashboard. These
// pages never fetch /api/restaurants themselves.
//   myRestaurants()        - a Promise of GET /api/restaurants' rows with
//                            can_use true; rejects when the list fails.
//   setupRestaurants(select) - fills the page's picker and returns the rows,
//                            or null after showing the page's one line (no
//                            restaurant, or the list failed). One restaurant:
//                            the picker is hidden and its name shown big.
//   restaurantOptions(rows) - <option>s for a filter or an assign box.
//   showPageLine(text)     - the page shows only its heading and this line.
//   loadFailedText(res or error) - the line for a data load that failed: a
//                            403 is "not one of yours", anything else the
//                            server's message.
//   siteText               - the page lines, word for word.

(function () {
  const groups = [
    { name: 'Kitchen', links: [
      { label: 'Landing', href: 'daily-audit.html' },
      { label: 'Kitchen Sales', href: 'kitchen-sales.html' },
      { label: 'Allocations', href: 'allocations.html' },
      { label: 'Stock Receipts', href: 'stock-receipts.html' },
    ] },
    { name: 'Commissary', links: [
      { label: 'Commissary', href: 'commissary.html' },
      { label: 'Shipments', href: 'commissary-shipments.html' },
      { label: 'Terminal', href: 'terminal.html' },
    ] },
    // Step roster-stations (ADR-132); roster-week adds Roster after Staff.
    { name: 'Roster', links: [
      { label: 'Staff', href: 'staff.html' },
      { label: 'Roster', href: 'roster.html' },
    ] },
    { name: 'Management', links: [
      { label: 'Dashboard', href: 'dashboard.html' },
    ] },
    // Step suppliers (ADR-119, ADR-143): Buying sits between Management and Admin.
    // Step po-lines (ADR-143): Order, the day's order per restaurant.
    // Step purchaser-run (ADR-122): Purchases, the purchaser's run.
    { name: 'Buying', links: [
      { label: 'Suppliers', href: 'suppliers.html' },
      { label: 'Order', href: 'po.html' },
      { label: 'Purchases', href: 'purchases.html' },
    ] },
    { name: 'Admin', links: [
      { label: 'Settings', href: 'settings.html' },
      { label: 'Roles', href: 'roles.html' },
      { label: 'History', href: 'history.html' },
      { label: 'Typed sales', href: 'sales.html' },
      { label: 'Photo import', href: 'photo-import.html' },
    ] },
  ];

  const me = fetch('/api/auth/me')
    .then((res) => (res.ok ? res.json() : { user: null }))
    .then((body) => (body && body.user) || null)
    .catch(() => null);

  async function logOut() {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (err) { /* open login anyway */ }
    location.href = 'login.html';
  }

  // --- Step site-picker: the restaurants this person can use ---
  const RESTAURANT_KEY = 'inventory.lastRestaurantId';
  const siteText = {
    none: "You're not set up for a restaurant yet. Ask a supervisor to add you.",
    listFailed: 'Could not load the restaurants. Try again.',
    refused: "This restaurant isn't one of yours. Pick another.",
    failed: (message) => `Could not load: ${String(message || 'no answer from the server').replace(/[.!?\s]+$/, '')}. Try again.`,
  };

  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let usable = null;
  function myRestaurants() {
    if (!usable) {
      usable = fetch('/api/restaurants')
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((rows) => {
          if (!Array.isArray(rows)) throw new Error('not a list');
          return rows.filter((r) => r.can_use === true);
        });
      usable.catch(() => { usable = null; }); // a later call asks again
    }
    return usable;
  }

  // Every read and write of the remembered pick is wrapped: storage can be
  // unavailable (private mode, blocked site data) and the page still works.
  function rememberedRestaurant() {
    try { return localStorage.getItem(RESTAURANT_KEY); } catch (e) { return null; }
  }
  function rememberRestaurant(id) {
    try { localStorage.setItem(RESTAURANT_KEY, String(id)); } catch (e) { /* not remembered */ }
  }

  function restaurantOptions(rows) {
    return rows.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join('');
  }

  let styled = false;
  function addStyles() {
    if (styled) return;
    styled = true;
    const style = document.createElement('style');
    style.textContent =
      'body.shell-page-blocked > :not(nav):not(h1):not(.shell-page-line):not(script) { display: none !important; }' +
      '.shell-page-line { font-size: 1.05rem; margin: 1rem 0; }' +
      '.shell-site-name { font-weight: bold; margin: 0 0 0.25rem; line-height: 1.2; }';
    document.head.appendChild(style);
  }

  // The page's heading and one line, nothing else (the menu bar stays).
  function showPageLine(text) {
    addStyles();
    let line = document.querySelector('.shell-page-line');
    if (!line) {
      line = document.createElement('p');
      line.className = 'shell-page-line';
      const h1 = document.querySelector('h1');
      if (h1) h1.after(line);
      else document.body.appendChild(line);
    }
    line.textContent = text;
    document.body.classList.add('shell-page-blocked');
  }

  // Fills the picker with the usable rows and opens on the remembered one when
  // it is still usable, else the first. One restaurant: the picker's label is
  // hidden and the name shown in its place at the page's heading size.
  function fillPicker(select, rows) {
    select.innerHTML = restaurantOptions(rows);
    const saved = rememberedRestaurant();
    const pick = rows.find((r) => String(r.id) === saved) || rows[0];
    select.value = String(pick.id);
    select.addEventListener('change', () => rememberRestaurant(select.value));
    if (rows.length !== 1) return;
    addStyles();
    const holder = select.closest('label') || select;
    const name = document.createElement('div');
    name.className = 'shell-site-name';
    name.textContent = pick.name;
    const h1 = document.querySelector('h1');
    name.style.fontSize = h1 ? getComputedStyle(h1).fontSize : '2em';
    holder.before(name);
    holder.hidden = true;
    holder.style.display = 'none';
  }

  async function setupRestaurants(select) {
    let rows;
    try {
      rows = await myRestaurants();
    } catch (e) {
      showPageLine(siteText.listFailed);
      return null;
    }
    if (rows.length === 0) {
      showPageLine(siteText.none);
      return null;
    }
    if (select) fillPicker(select, rows);
    return rows;
  }

  // The line for a failed data load: a Response that is not ok, or a thrown
  // error (no answer at all).
  async function loadFailedText(resOrError) {
    if (resOrError instanceof Error || !resOrError || typeof resOrError.status !== 'number') {
      return siteText.failed(resOrError && resOrError.message);
    }
    if (resOrError.status === 403) return siteText.refused;
    let body = null;
    try { body = await resOrError.json(); } catch (e) { /* not JSON */ }
    return siteText.failed((body && body.error) || `HTTP ${resOrError.status}`);
  }

  window.AppShell = {
    groups, me, logOut,
    myRestaurants, setupRestaurants, restaurantOptions, showPageLine, loadFailedText, siteText,
  };

  const nav = document.querySelector('nav');
  if (!nav) return;
  const loginOnly = document.body && document.body.dataset.shell === 'login';
  const here = location.pathname.split('/').pop() || 'index.html';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  nav.className = 'app-shell';
  const bar = el('div', 'shell-bar');
  const brand = el('a', 'shell-brand');
  brand.href = 'index.html';
  const logo = el('img');
  logo.src = 'icons/icon-192.png';
  logo.alt = '';
  logo.width = 32;
  logo.height = 32;
  brand.append(logo, el('span', null, 'Inventory'));
  bar.appendChild(brand);
  nav.appendChild(bar);
  if (loginOnly) return;

  const right = el('div', 'shell-right');
  const who = el('div', 'shell-who');
  const menuBtn = el('button', 'shell-menu-btn', 'Menu');
  menuBtn.type = 'button';
  menuBtn.setAttribute('aria-expanded', 'false');
  menuBtn.setAttribute('aria-controls', 'shell-menu');
  right.append(who, menuBtn);
  bar.appendChild(right);

  const menu = el('div', 'shell-menu');
  menu.id = 'shell-menu';
  for (const group of groups) {
    const box = el('div', 'shell-group');
    box.appendChild(el('span', 'shell-group-name', group.name));
    for (const link of group.links) {
      const a = el('a', 'shell-link', link.label);
      a.href = link.href;
      if (link.href === here) a.setAttribute('aria-current', 'page');
      box.appendChild(a);
    }
    menu.appendChild(box);
  }
  nav.appendChild(menu);

  function setOpen(open) {
    nav.classList.toggle('menu-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  menuBtn.addEventListener('click', () => setOpen(!nav.classList.contains('menu-open')));
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !nav.classList.contains('menu-open')) return;
    const hadFocus = menu.contains(document.activeElement);
    setOpen(false);
    if (hadFocus) menuBtn.focus();
  });
  document.addEventListener('click', (e) => {
    if (nav.classList.contains('menu-open') && !nav.contains(e.target)) setOpen(false);
  });

  me.then((user) => {
    if (user) {
      const out = el('button', 'shell-user');
      out.type = 'button';
      out.title = 'Log out';
      out.append(el('span', 'shell-user-name', user.name), el('span', 'shell-user-out', 'Log out'));
      out.addEventListener('click', logOut);
      who.appendChild(out);
    } else {
      const login = el('a', 'shell-login', 'Log in');
      login.href = 'login.html';
      who.appendChild(login);
    }
  });
})();
