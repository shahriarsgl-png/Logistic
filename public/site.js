'use strict';
// Shared public-site header, footer and image helper. Requires common.js.
(function () {
  const NAV = [['/', 'Home'], ['/ship', 'Book a Pickup'], ['/rates', 'Calculate Rates'], ['/#track', 'Track Shipment'], ['/domestic', 'Domestic'], ['/international', 'International'], ['/business', 'Business'], ['/#contact', 'Contact']];
  const here = location.pathname.replace(/\/+$/, '') || '/';
  const hdr = document.getElementById('site-header');
  if (hdr) {
    const toggle = h('button', { class: 'iconbtn nav-toggle', 'aria-label': 'Open menu', 'aria-expanded': 'false', onclick: () => { const o = hdr.classList.toggle('open'); toggle.setAttribute('aria-expanded', o); } }, icon('menu', 22));
    hdr.className = 'topnav ' + (hdr.className || '');
    hdr.append(h('div', { class: 'tn-in' }, brand(''), h('nav', { 'aria-label': 'Main' }, NAV.map(([href, label]) => h('a', { href, class: href === here ? 'on' : '' }, label)), h('a', { class: 'acct', href: '/account', title: custSignedIn() ? 'My account' : 'Sign in or create an account', 'aria-label': 'My account' }, icon('user', 20), h('span', { class: 't' }, custSignedIn() ? (custName().split(' ')[0] || 'My account') : 'My account')), h('a', { class: 'btn sm', href: '/dispatcher' }, 'Admin login')), toggle));
  }
  const ft = document.getElementById('site-footer');
  if (ft) {
    ft.className = 'sitefoot';
    ft.append(h('div', { class: 'sf-grid' }, h('div', {}, brand(''), h('p', { class: 'sf-about' }, 'Domestic and international shipping with doorstep pickup and real-time parcel tracking.')),
      h('div', {}, h('h4', {}, 'Ship'), h('a', { href: '/ship' }, 'Book and schedule a pickup'), h('a', { href: '/rates' }, 'Calculate rates'), h('a', { href: '/services' }, 'All services'), h('a', { href: '/domestic' }, 'Domestic shipping'), h('a', { href: '/international' }, 'International shipping')),
      h('div', {}, h('h4', {}, 'Business'), h('a', { href: '/bulk' }, 'Bulk booking from a file'), h('a', { href: '/account' }, 'My account'), h('a', { href: '/business' }, 'Bulk shipping'), h('a', { href: '/portal' }, 'Staff portal (admin and driver)'), h('a', { href: '/driver' }, 'Driver app')),
      h('div', {}, h('h4', {}, 'Support'), h('a', { href: '/#track' }, 'Track a shipment'), h('a', { href: '/#contact' }, 'Contact'), h('a', { href: '/about' }, 'About this project'))),
      h('p', { class: 'sf-copy' }, 'SwiftRoute Logistic · Cloud Computing project, Kyungsung University. Shipping prices shown on this site are indicative estimates.'));
  }
  document.querySelectorAll('[data-ic]').forEach(e => e.replaceWith(icon(e.dataset.ic, 18)));
  // Photos only: every [data-photo] slot shows /img/photos/<name>.jpg (optional data-pos sets the focal point).
  document.querySelectorAll('[data-photo]').forEach(el => {
    el.classList.add('vis');
    const p = new Image(); p.className = 'photo'; p.alt = el.dataset.alt || ''; p.decoding = 'async'; p.loading = el.hasAttribute('data-eager') ? 'eager' : 'lazy';
    if (el.dataset.pos) p.style.objectPosition = el.dataset.pos;
    p.src = '/img/photos/' + el.dataset.photo + '.jpg'; el.append(p);
  });
  // Glass header turns solid after the page scrolls
  const nav = document.getElementById('site-header'); if (nav) { const f = () => nav.classList.toggle('scrolled', window.scrollY > 24); f(); window.addEventListener('scroll', f, { passive: true }); }
})();
