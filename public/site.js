'use strict';
// Shared public-site header, footer and image helper. Requires common.js.
(function () {
  const NAV = [['/', 'Home'], ['/ship', 'Book a Pickup'], ['/rates', 'Calculate Rates'], ['/#track', 'Track Shipment'], ['/domestic', 'Domestic'], ['/international', 'International'], ['/business', 'Business'], ['/#contact', 'Contact']];
  const here = location.pathname.replace(/\/+$/, '') || '/';
  const hdr = document.getElementById('site-header');
  if (hdr) {
    const toggle = h('button', { class: 'iconbtn nav-toggle', 'aria-label': 'Open menu', 'aria-expanded': 'false', onclick: () => { const o = hdr.classList.toggle('open'); toggle.setAttribute('aria-expanded', o); } }, icon('menu', 22));
    hdr.className = 'topnav ' + (hdr.className || '');
    hdr.append(h('div', { class: 'tn-in' }, brand(''), h('nav', { 'aria-label': 'Main' }, NAV.map(([href, label]) => h('a', { href, class: href === here ? 'on' : '' }, label)), h('a', { class: 'btn sm', href: '/dispatcher' }, 'Staff sign in')), toggle));
  }
  const ft = document.getElementById('site-footer');
  if (ft) {
    ft.className = 'sitefoot';
    ft.append(h('div', { class: 'sf-grid' }, h('div', {}, brand(''), h('p', { class: 'sf-about' }, 'Domestic and international shipping with doorstep pickup and real-time parcel tracking.')),
      h('div', {}, h('h4', {}, 'Ship'), h('a', { href: '/ship' }, 'Book and schedule a pickup'), h('a', { href: '/rates' }, 'Calculate rates'), h('a', { href: '/services' }, 'All services'), h('a', { href: '/domestic' }, 'Domestic shipping'), h('a', { href: '/international' }, 'International shipping')),
      h('div', {}, h('h4', {}, 'Business'), h('a', { href: '/business' }, 'Bulk shipping'), h('a', { href: '/dispatcher' }, 'Dispatcher sign in'), h('a', { href: '/driver' }, 'Driver app')),
      h('div', {}, h('h4', {}, 'Support'), h('a', { href: '/#track' }, 'Track a shipment'), h('a', { href: '/#contact' }, 'Contact'), h('a', { href: '/about' }, 'About this project'))),
      h('p', { class: 'sf-copy' }, 'SwiftRoute Logistic · Cloud Computing project, Kyungsung University. Shipping prices shown on this site are indicative estimates.'));
  }
  document.querySelectorAll('[data-ic]').forEach(e => e.replaceWith(icon(e.dataset.ic, 18)));
  // Image slot: an original illustration always loads; a real photo at /img/photos/<name>.jpg is layered on top when present.
  const slots = [...document.querySelectorAll('[data-ill]')];
  slots.forEach(el => {
    el.classList.add('vis');
    el.append(h('img', { class: 'ill', src: `/img/ill/${el.dataset.ill}.svg`, alt: el.dataset.alt || '', loading: el.hasAttribute('data-eager') ? 'eager' : 'lazy', decoding: 'async' }));
  });
  fetch('/api/photos').then(r => r.json()).then(list => {
    const have = new Map(list.map(f => [f.replace(/\.[^.]+$/, ''), f]));
    slots.forEach(el => { const f = el.dataset.photo && have.get(el.dataset.photo); if (!f) return; const p = new Image(); p.className = 'photo'; p.alt = el.dataset.alt || ''; p.decoding = 'async'; if (!el.hasAttribute('data-eager')) p.loading = 'lazy'; p.onload = () => el.append(p); p.src = '/img/photos/' + f; });
  }).catch(() => {});
})();
