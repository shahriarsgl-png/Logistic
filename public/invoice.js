'use strict';
(async function () {
  const root = document.getElementById('inv'), id = parseInt(new URLSearchParams(location.search).get('id'), 10) || 0;
  if (!custSignedIn()) { fill(root, h('div', { class: 'card', style: 'padding:24px;max-width:520px;margin:0 auto;text-align:center' }, h('h2', {}, 'Sign in to see your invoice'), h('p', { class: 'muted mt' }, 'Invoices are private to your account.'), h('a', { class: 'btn mt', href: '/account' }, 'Sign in'))); return; }
  const money = (v, cur) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(v); } catch { return cur + ' ' + Number(v).toFixed(2); } };
  const d = ms => new Date(ms).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
  let v; try { v = await custApi('/api/customer/invoices/' + id); } catch (e) { fill(root, h('div', { class: 'card', style: 'padding:24px;max-width:520px;margin:0 auto;text-align:center' }, h('h2', {}, e.status === 401 ? 'Please sign in again' : 'Invoice not found'), h('a', { class: 'btn mt', href: '/account' }, 'Go to my account'))); return; }
  document.title = 'Invoice ' + v.number + ' · SwiftRoute Logistic';
  fill(root, h('div', { class: 'invoice' }, h('div', { class: 'inv-top' }, h('div', { class: 'inv-brand' }, 'SwiftRoute', h('small', {}, 'LOGISTIC')), h('div', { class: 'inv-meta' }, h('h1', {}, 'Invoice'), h('div', { class: 'mono' }, v.number), h('span', { class: 'badge ' + (v.status === 'paid' ? 'delivered' : 'imported') }, v.status === 'paid' ? 'Paid' : 'Unpaid'))),
    h('div', { class: 'inv-grid' }, h('div', {}, h('h4', {}, 'Billed to'), h('p', {}, h('b', {}, v.billTo.name), h('br'), v.billTo.email, h('br'), v.billTo.address)), h('div', {}, h('h4', {}, 'Details'), h('dl', { class: 'info' }, h('dt', {}, 'Issued'), h('dd', {}, d(v.issuedAt)), h('dt', {}, 'Payment due'), h('dd', {}, v.dueDate ? v.dueDate + ' (at pickup)' : '-'), v.paidAt ? [h('dt', {}, 'Paid'), h('dd', {}, d(v.paidAt))] : null))),
    h('table', { class: 'tbl inv-lines' }, h('thead', {}, h('tr', {}, h('th', {}, 'Description'), h('th', { class: 'r' }, 'Amount'))), h('tbody', {}, v.lines.map(l => h('tr', {}, h('td', {}, l.description), h('td', { class: 'r' }, money(l.amount, v.currency))))), h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), h('td', { class: 'r' }, money(v.total, v.currency))))),
    h('p', { class: 'muted small mt2' }, v.seller.note + ' Payment is handled by SwiftRoute after pickup. Duties and import taxes for international parcels are not included.'),
    h('div', { class: 'row wrap noprint mt2' }, h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, icon('list', 16), 'Print or save as PDF'), h('a', { class: 'btn ghost', href: '/account#invoices' }, 'Back to my account'))));
})();
