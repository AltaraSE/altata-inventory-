const $ = (s, root = document) => root.querySelector(s);
const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const state = { view: 'overview', data: null, search: '', filter: 'all', category: 'all', busy: false };
const categories = ['Permanent color', 'Demi color', 'Developer', 'Lightener', 'Treatment', 'Styling', 'Retail', 'Other'];
const today = () => new Date().toLocaleDateString('en-CA');
const number = x => Number(x || 0);
const available = p => number(p.on_hand) - number(p.reserved);
const statusOf = p => p.status === 'draft' ? 'draft' : available(p) < 0 ? 'over' : available(p) === 0 ? 'out' : available(p) <= number(p.par) ? 'low' : 'good';
const statusLabel = p => ({ draft:'Review photo', over:'Overbooked', out:'Unavailable', low:'Low stock', good:'In stock' })[statusOf(p)];
const need = p => Math.max(0, number(p.target) - available(p));
const active = () => state.data?.products.filter(p => p.status === 'active') || [];
const toBuy = () => active().filter(p => statusOf(p) !== 'good' && need(p) > 0).sort((a,b) => ({ over:0, out:1, low:2 })[statusOf(a)] - ({ over:0, out:1, low:2 })[statusOf(b)] || a.brand.localeCompare(b.brand));
const thumb = p => `<div class="product-thumb">${p.photo_key ? `<img loading="lazy" src="/api/photo/${encodeURIComponent(p.id)}" alt="${safe(p.name)}">` : safe((p.name || 'A')[0].toUpperCase())}</div>`;
const badge = p => `<span class="badge ${statusOf(p)}">${statusLabel(p)}</span>`;
const units = (n, p) => `${n} ${safe(p.unit)}${n === 1 ? '' : 's'}`;

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), ...(options.body && typeof options.body === 'string' ? { 'Content-Type':'application/json' } : {}) }, cache:'no-store' });
  const result = await response.json().catch(() => ({}));
  if ([401,403].includes(response.status)&&state.data&&path==='/api/state')location.reload();
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}
async function refresh() { state.data = await api('/api/state'); render(); }
let toastTimer;
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3400); }
function fail(err) { toast(err.message || 'Something went wrong. Please try again.'); }
function initials(name) { return name.split(/\s+/).slice(0,2).map(x => x[0] || '').join('').toUpperCase(); }
function header(title, subtitle, action = '') { return `<div class="heading-row"><div><div class="eyebrow">ALTARA / INVENTORY</div><h1>${title}</h1><p class="subtext">${subtitle}</p></div>${action}</div>`; }
function sampleNotice() {
  if (!state.data.products.some(p => p.sample === 1)) return '';
  return `<div class="note-box sample-note"><span><strong>Sample inventory</strong> · These products are examples. Replace them when you’re ready for your real shelf count.</span>${state.data.user.manager ? `<button data-action="clear-samples">Clear samples</button>` : ''}</div>`;
}
function summaryCards() {
  const products = active(), buy = toBuy(), over = buy.filter(p => statusOf(p) === 'over').length;
  const held = products.reduce((a,p)=>a+number(p.reserved),0);
  return `<div class="stats"><div class="stat-card"><div class="label">Products tracked</div><div class="value">${products.length}</div><div class="hint">Across the salon</div></div><div class="stat-card"><div class="label">Units reserved</div><div class="value">${held}</div><div class="hint">For upcoming services</div></div><div class="stat-card warning"><div class="label">Purchase list</div><div class="value">${buy.length}</div><div class="hint">Items needing attention</div></div><div class="stat-card critical"><div class="label">Overbooked</div><div class="value">${over}</div><div class="hint">Reservations exceed stock</div></div></div>`;
}
function reservationRow(r) {
  const d = new Date(`${r.service_date}T12:00:00`), own = state.data.user.manager || r.stylist_email === state.data.user.email;
  return `<div class="list-row reservation-row"><div class="date-square"><strong>${d.getDate()}</strong><small>${d.toLocaleString('en-US',{month:'short'})}</small></div><div class="list-row-main"><div class="row-title">${safe(r.product_name)}${r.variant ? ` · ${safe(r.variant)}` : ''}</div><div class="row-sub">${safe(r.category)} · ${safe(r.qty)} ${safe(r.unit)}</div><div class="row-sub">${safe(r.service_type)} · ${safe(r.stylist_name)}${r.note ? ` · ${safe(r.note)}` : ''}</div></div>${own ? `<div class="row-controls"><button data-action="use" data-id="${safe(r.id)}">Mark used</button><button data-action="cancel" data-id="${safe(r.id)}">Cancel</button></div>` : ''}</div>`;
}
function settings(){
  if(!state.data.user.owner)return overview()
  return header('Settings','Owner tools') + `<section class="panel archive"><h2 class="panel-title">Inventory backups</h2><p>Use the spreadsheet for shelf counts. The full ZIP also includes reservations, stock history, roles and uploaded photos. Store it privately. Restoring a ZIP requires technical help.</p><div class="backup-actions"><a class="button dark" href="/api/backup.zip">Download full backup</a><a class="button outline" href="/api/inventory.csv">Export products CSV</a></div></section><button class="text-link" data-view="overview">← Overview</button>`
}
function overview(){
  const buy=toBuy(), reservations=[...state.data.reservations].sort((a,b)=>a.service_date.localeCompare(b.service_date))
  const date=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'America/Chicago'})
  const stock=active().reduce((n,p)=>n+number(p.on_hand),0)
  return `<div class="desk">
    <section class="day"><div><div class="eyebrow">${date}</div><h1>Salon inventory</h1><button class="shelf" data-view="catalog">${stock} units on shelf · Browse products →</button></div><button class="button light" data-action="reserve">+ Reserve product</button></section>
    ${sampleNotice()}${summaryCards()}
    <div class="grid-two"><section class="panel"><div class="panel-head"><div><h2 class="panel-title">Reservations</h2><p class="panel-sub">All stylists · Earliest service first</p></div><button class="text-link" data-action="reserve">+ Add</button></div>
    ${reservations.length?reservations.slice(0,5).map(reservationRow).join(''):'<div class="empty">No products reserved.</div>'}
    ${reservations.length>5?'<details class="more"><summary>More reservations ('+(reservations.length-5)+')</summary>'+reservations.slice(5).map(reservationRow).join('')+'</details>':''}</section>
    <section class="panel"><div class="panel-head"><div><h2 class="panel-title">Restock priorities</h2><p class="panel-sub">Overbooked products first</p></div></div>
    ${buy.length?buy.slice(0,5).map(p=>`<div class="list-row">${thumb(p)}<div class="list-row-main"><div class="row-title">${safe(p.name)} ${safe(p.variant)}</div><div class="row-sub">${safe(p.brand)} · ${statusLabel(p)}</div></div><div class="row-qty"><strong>${need(p)}</strong><span>TO BUY</span></div></div>`).join(''):'<div class="empty">Nothing on the purchase list.</div>'}
    <button class="text-link full-list" data-view="purchasing">View purchase list (${buy.length}) →</button></section></div>
    ${state.data.user.owner?'<button class="text-link full-list" data-view="settings">Settings &amp; backups →</button>':''}</div>`
}
function productCard(p) {
  const draft = p.status === 'draft', manager = state.data.user.manager;
  return `<article class="product-card"><div class="card-top">${thumb(p)}<div class="card-info"><div class="brand-name">${safe(p.brand || 'PHOTO INTAKE')}</div><div class="card-title">${safe(p.name)}</div><div class="variant">${safe(p.variant || p.category)} · ${safe(p.unit)}</div></div></div><div class="card-meta">${badge(p)}${p.sample === 1 ? '<span class="mini-tag">SAMPLE</span>' : p.sample === 2 ? '<span class="mini-tag">PHOTO COUNT · VERIFY</span>' : ''}${p.sku ? `<span class="mini-tag">${safe(p.sku)}</span>` : ''}</div>
    <div class="card-numbers"><div><strong>${p.on_hand}</strong><small>ON SHELF</small></div><div><strong>${p.reserved}</strong><small>RESERVED</small></div><div><strong class="${available(p)<0?'negative':''}">${draft?'–':available(p)}</strong><small>AVAILABLE</small></div></div>
    <div class="card-actions">${draft ? (manager ? `<button class="button outline small" data-action="edit" data-id="${safe(p.id)}">Review details →</button>` : '') : `<button class="button dark small" data-action="reserve" data-id="${safe(p.id)}">Reserve</button>${manager ? `<button class="button outline small" data-action="receive" data-id="${safe(p.id)}">+ Receive</button>` : ''}`}${manager && !draft ? `<button class="button ghost small" data-action="count" data-id="${safe(p.id)}">Count</button><button class="button ghost small" data-action="edit" data-id="${safe(p.id)}" aria-label="Edit ${safe(p.name)}">Edit</button>` : ''}</div></article>`;
}
function filteredProducts() {
  const terms=state.search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return state.data.products.filter(p=>{
    const text=[p.brand,p.name,p.variant,p.sku,p.category].join(' ').toLowerCase()
    const matches=terms.every(t=>text.includes(t))
    const stock=state.filter==='all'||(state.filter==='available'&&p.status==='active'&&available(p)>0)||
      (state.filter==='attention'&&statusOf(p)!=='good')||(state.filter==='held'&&number(p.reserved)>0)||state.filter===statusOf(p)
    return matches && stock && (state.category==='all'||p.category===state.category)
  })
}
function catalogResults(){
  const items=filteredProducts()
  return `<div class="result-line"><span role="status">${items.length} of ${state.data.products.length} products</span><button type="button" class="text-link" id="reset-products">Clear filters</button></div>`+
    (items.length?`<div class="product-grid">${items.map(productCard).join('')}</div>`:'<div class="panel empty">No matching products. Try a shorter shade number or clear filters.</div>')
}
function catalog(){
  const options=(pairs,key)=>pairs.map(([value,label])=>`<option value="${safe(value)}" ${state[key]===value?'selected':''}>${safe(label)}</option>`).join('')
  const groups=[...new Set(state.data.products.map(p=>p.category).filter(Boolean))].sort()
  return `<section class="shelves">${header('Products','Search by brand, shade, category or SKU.',state.data.user.manager?'<button class="button primary" data-action="add">+ Add product</button>':'')}${sampleNotice()}
  ${state.data.products.some(p=>p.sample===2)?'<div class="note-box">Photo counts are estimates. Check each flagged shade before ordering, including obscured IGORA labels.</div>':''}
  <div class="toolbar"><div class="search-wrap"><input class="search" id="product-search" type="search" placeholder="Try IGORA 6-0" value="${safe(state.search)}" aria-label="Search products"></div>
  <select class="select" id="product-filter" aria-label="Stock filter">${options([['all','All stock'],['available','Available now'],['held','Reserved'],['attention','Needs attention'],['low','Low stock'],['out','Unavailable'],['over','Overbooked'],['draft','Photo intake']],'filter')}</select>
  <select class="select" id="category-filter" aria-label="Category">${options([['all','All categories'],...groups.map(c=>[c,c])],'category')}</select></div>
  <div id="catalog-results">${catalogResults()}</div></section>`
}
document.addEventListener('click',e=>{
  if(e.target.id!=='reset-products')return
  Object.assign(state,{search:'',filter:'all',category:'all'})
  render()
  $('#product-search').focus()
})
function purchaseRow(p) { return `<tr><td><div class="prod">${safe(p.name)} ${p.variant ? `· ${safe(p.variant)}` : ''}</div><div class="meta">${safe(p.brand)} · ${safe(p.unit)}${p.sample===1?' · SAMPLE':p.sample===2?' · PHOTO COUNT TO VERIFY':''}</div></td><td>${p.on_hand}</td><td>${p.reserved}</td><td>${available(p)}</td><td>${badge(p)}</td><td class="order">${need(p)}</td></tr>`; }
function purchaseGroup(title, subtitle, products) {
  if (!products.length) return '';
  return `<h2 class="section-label">${title} · ${products.length}</h2><section class="panel"><div class="panel-head"><p class="panel-sub">${subtitle}</p></div><table class="purchase-table"><thead><tr><th>Product</th><th>On shelf</th><th>Held</th><th>Available</th><th>Status</th><th>Buy</th></tr></thead><tbody>${products.map(purchaseRow).join('')}</tbody></table></section>`;
}
function originalPurchasing() {
  const buy = toBuy(), count = buy.reduce((total,p)=>total+need(p),0);
  return `${header('This week’s purchase list.', 'What to order, based on shelf stock minus upcoming reservations.', buy.length ? '<a class="button outline" href="/api/purchasing.csv">↓ Download CSV</a>' : '<button class="button outline" disabled>↓ Download CSV</button>')}${sampleNotice()}${buy.some(p=>p.sample===2)?'<div class="note-box">Photo counts are provisional. Confirm those shelf counts before placing the order.</div>':''}
    <div class="purchase-summary"><div><strong>${buy.length} products · ${count} units to buy</strong><p>Buy quantities refill each product to its target stock level. Adjust targets in Products.</p></div><button class="button dark small" data-action="copy" ${!buy.length?'disabled':''}>Copy list</button></div>
    ${buy.length ? `${purchaseGroup('Reserved beyond stock','Appointments need more than what is on the shelf.', buy.filter(p=>statusOf(p)==='over'))}${purchaseGroup('Unavailable','None left after reservations.', buy.filter(p=>statusOf(p)==='out'))}${purchaseGroup('Low stock','Available stock is at or below the reorder point.', buy.filter(p=>statusOf(p)==='low'))}` : `<div class="panel empty">Nothing needs purchasing right now. Reservations and receiving will update this list automatically.</div>`}`;
}
function render() {
  if (!state.data) return;
  if(state.view==='settings'&&!state.data.user.owner) state.view='overview'
  const labels = {settings:'SETTINGS',overview:'OVERVIEW',catalog:'PRODUCTS',purchasing:'PURCHASING',employees:'EMPLOYEES'};
  $('#crumb').textContent = labels[state.view]; $('#role-badge').textContent = state.data.user.owner?'OWNER':state.data.user.manager ? 'MANAGER' : 'STAFF'; $('#avatar').textContent = initials(state.data.user.name) || 'A'; $('#nav-count').textContent = toBuy().length;
  $('#role-badge').disabled = !state.data.user.manager;
  document.querySelectorAll('[data-view=employees]').forEach(el=>el.hidden=!state.data.user.manager)
  if(state.view==='employees'&&!state.data.user.manager)state.view='overview'
  document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active',el.dataset.view===state.view));
  $('#main').innerHTML = ({ settings, overview, catalog, purchasing, employees })[state.view]();
}
function view(key) { state.view = key; render(); window.scrollTo({top:0,behavior:'smooth'}); }
function closeModal() { $('#dialog-root').innerHTML = ''; document.body.style.overflow = ''; }
function modal(title, content, onSubmit, saveLabel='Save') {
  $('#dialog-root').innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div class="modal-head"><div><div class="eyebrow">ALTARA / INVENTORY</div><h2 id="dialog-title">${title}</h2></div><button class="close" type="button" aria-label="Close">×</button></div><form class="modal-body" id="modal-form">${content}<div class="modal-actions"><button class="button outline" type="button" id="modal-cancel">Cancel</button><button class="button primary" type="submit" id="modal-save">${saveLabel}</button></div></form></div></div>`;
  document.body.style.overflow='hidden';
  $('.close').onclick=closeModal; $('#modal-cancel').onclick=closeModal;
  $('.modal-backdrop').onclick=e=>{if(e.target.classList.contains('modal-backdrop'))closeModal()};
  $('#modal-form').onsubmit=async e=>{e.preventDefault();if(state.busy)return;state.busy=true;$('#modal-save').disabled=true;try{await onSubmit(new FormData(e.target));closeModal();await refresh()}catch(err){fail(err)}finally{state.busy=false;const button=$('#modal-save');if(button)button.disabled=false}};
  setTimeout(()=>$('.modal input:not([type=file]),.modal select')?.focus(),20);
}
function field(label, name, value='', extra='') { return `<div class="field"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" value="${safe(value)}" ${extra}></div>`; }
function selectField(label, name, values, selected='') { return `<div class="field"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${values.map(v=>`<option value="${safe(v)}" ${v===selected?'selected':''}>${safe(v)}</option>`).join('')}</select></div>`; }
async function compress(file) {
  if (!file) return null;
  if (file.size > 20_000_000) throw new Error('Choose a photo smaller than 20 MB.');
  const bitmap = await createImageBitmap(file), scale = Math.min(1, 1400 / Math.max(bitmap.width,bitmap.height));
  const canvas = document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));
  if (!blob) throw new Error('Could not process the photo.');
  return blob;
}
async function uploadPhoto(id, file) { const blob=await compress(file);if(blob)await api(`/api/products/${id}/photo`,{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob}); }
function productModal(p=null) {
  const editing=Boolean(p);
  modal(editing?'Edit product':'Add a product', `${!editing?'<div class="modal-hint">Start with details, a photo, or both. A photo without a name goes to the review queue before it affects stock.</div>':''}${p?.photo_key?`<img class="photo-preview" src="/api/photo/${encodeURIComponent(p.id)}" alt="Current product">`:''}
    <div class="field"><label for="product-photo">Product photo</label><input type="file" id="product-photo" name="photo" accept="image/jpeg,image/png,image/webp" capture="environment"><small>Take a shelf or package photo; confirm the details yourself before using it for stock counts.</small></div>
    <div class="field-grid">${field('Brand','brand',p?.brand||'')}${field('Product name','name',p?.status==='draft'?'':p?.name||'')}</div>${field('Shade / variant','variant',p?.variant||'')}
    <div class="field-grid">${selectField('Category','category',categories,p?.category||'Permanent color')}${field('Size / unit','unit',p?.unit||'','placeholder="60 ml tube"')}</div>
    <div class="field-grid">${field('SKU (optional)','sku',p?.sku||'')}${!editing?field('Opening stock','onHand',0,'type="text" inputmode="numeric" pattern="[0-9]*"'):''}</div>
    <div class="field-grid">${field('Reorder at / below','par',p?.par??2,'type="text" inputmode="numeric" pattern="[0-9]*"')}${field('Target stock','target',p?.target??5,'type="text" inputmode="numeric" pattern="[0-9]*"')}</div>`, async form => {
    const photo=form.get('photo'); const hasPhoto=photo instanceof File && photo.size>0;
    const b=Object.fromEntries(['brand','name','variant','category','unit','sku','par','target','onHand'].map(k=>[k,form.get(k)]));
    if (!editing && !(b.brand&&b.name) && !hasPhoto) throw new Error('Add product details or take a photo.');
    if (editing && !(b.brand&&b.name)) throw new Error('Brand and product name are required.');
    if (!editing && hasPhoto && !(b.brand&&b.name)) { b.draft=true; b.onHand=0; }
    let id=p?.id;
    if(editing) await api(`/api/products/${id}`,{method:'PATCH',body:JSON.stringify(b)});
    else {const added=await api('/api/products',{method:'POST',body:JSON.stringify(b)});id=added.id;}
    if(hasPhoto){try{await uploadPhoto(id,photo)}catch(err){toast('Product saved, but the photo did not upload. Edit it to retry.');return}}
    toast(b.draft?'Photo saved for review.':'Product saved.');
  },editing?'Save product':'Add product');
}
function reserveModal(product=null) {
  const products=active();if(!products.length){toast('Add an active product first.');return;}
  modal('Reserve for a service', `<div class="modal-hint">Reservations hold stock for upcoming services. A shortage appears in the purchase list immediately.</div>
    <div class="field"><label for="f-product">Product</label><select id="f-product" name="productId">${products.map(p=>`<option value="${safe(p.id)}" ${product?.id===p.id?'selected':''}>${safe(p.brand)} · ${safe(p.name)}${p.variant?` · ${safe(p.variant)}`:''} (${available(p)} available)</option>`).join('')}</select></div>
    <div class="field-grid">${field('Quantity','qty',1,'type="text" inputmode="numeric" pattern="[1-9][0-9]*" required')}${field('Service date','serviceDate',today(),'type="date" required')}</div>${selectField('Service','serviceType',['Color service','Lightening','Treatment','Other'],'Color service')}
    <div class="field"><label for="f-note">Note (optional)</label><textarea id="f-note" name="note" placeholder="Formula or product use; avoid client details"></textarea></div>`,async form=>{await api('/api/reservations',{method:'POST',body:JSON.stringify(Object.fromEntries(form))});toast('Reserved. Availability updated.')},'Reserve product');
}
function profileModal() {
  const user=state.data.user;
  modal('Preferred name', `<div class="modal-hint">Your new reservations will show this name. Existing reservations keep the name recorded when they were made.</div>
    ${field('Name shown to the team','preferredName',user.preferredName||'','type="text" maxlength="60" autocomplete="nickname" placeholder="Your preferred name"')}
    <button type="button" id="mobile-out" class="button outline small">Sign out</button><p class="subtext">Leave blank to use your account name: ${safe(user.accountName)}.</p>`,async form=>{
      await api('/api/profile',{method:'PUT',body:JSON.stringify({preferredName:form.get('preferredName')})});
      toast('Preferred name saved.');
    },'Save name');
  document.querySelector("#mobile-out").onclick=()=>logout.click()
}
function receiveModal(p) {
  modal('Receive stock', `<div class="modal-hint"><strong>${safe(p.brand)} · ${safe(p.name)}</strong><br>Currently ${p.on_hand} on shelf and ${p.reserved} reserved. Add the number of whole ${safe(p.unit)}s received.</div>${field('Quantity received','qty',1,'type="text" inputmode="numeric" pattern="[1-9][0-9]*" required')}`,async form=>{await api(`/api/products/${p.id}/receive`,{method:'POST',body:JSON.stringify({qty:form.get('qty')})});toast('Stock received. Purchase list updated.')},'Add stock');
}
function countModal(p) {
  modal('Confirm shelf count', `<div class="modal-hint"><strong>${safe(p.brand)} · ${safe(p.name)} · ${safe(p.variant)}</strong><br>${p.sample===2?'The photo suggests at least '+p.on_hand+' visible. Count all units physically before confirming.':'Current shelf count: '+p.on_hand+'.'} Reservations stay in place.</div>${field('Units physically on shelf','qty',p.on_hand,'type="text" inputmode="numeric" pattern="[0-9]*" required')}`,async form=>{await api(`/api/products/${p.id}/count`,{method:'POST',body:JSON.stringify({qty:form.get('qty')})});toast('Shelf count confirmed. Availability updated.')},'Save count');
}
function confirmClear() {
  modal('Clear sample products', '<div class="modal-hint">Remove all example products and any reservations tied to them. Your own products stay in place.</div><p class="subtext">You can start entering the real shelf count afterwards.</p>',async()=>{await api('/api/samples',{method:'DELETE'});toast('Samples removed.')},'Remove samples');
}
async function action(a,id) {
  const p=state.data?.products.find(item=>item.id===id);
  if(a==='reserve')return reserveModal(p);
  if(a==='receive'&&p)return receiveModal(p);
  if(a==='count'&&p)return countModal(p);
  if(a==='edit'&&p)return productModal(p);
  if(a==='add')return productModal();
  if(a==='clear-samples')return confirmClear();
  if(a==='roles')return view('employees');
  if(a==='profile')return profileModal();
  if(a==='copy'){try{await navigator.clipboard.writeText(toBuy().map(p=>`${p.brand} · ${p.name}${p.variant?` · ${p.variant}`:''}: ${need(p)} ${p.unit}${p.sample===1?' [SAMPLE]':p.sample===2?' [PHOTO COUNT TO VERIFY]':''}`).join('\n'));toast('Purchase list copied.')}catch{toast('Could not copy. Download the CSV instead.')}return}
  if(a==='cancel'||a==='use'){try{await api(`/api/reservations/${id}/${a}`,{method:'POST'});await refresh();toast(a==='use'?'Stock used; reservation closed.':'Reservation cancelled; stock released.')}catch(err){fail(err)}}
}
document.addEventListener('click',e=>{const button=e.target.closest('[data-action], [data-view]');if(!button)return;if(button.dataset.action)action(button.dataset.action,button.dataset.email||button.dataset.id);else if(button.dataset.view)view(button.dataset.view)});
// Keep the search input mounted while filtering: replacing a focused input on
// every keystroke resets the mobile keyboard from numbers to letters.
document.addEventListener('input',e=>{if(e.target.id==='product-search'){state.search=e.target.value;$('#catalog-results').innerHTML=catalogResults()}});
document.addEventListener('change',e=>{if(e.target.id==='product-filter'){state.filter=e.target.value;render()}if(e.target.id==='category-filter'){state.category=e.target.value;render()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('.modal'))closeModal()});
refresh().catch(err=>{
  const main=document.querySelector('#main')
  main.innerHTML='<form class="panel" style="max-width:430px;margin:10vh auto"><h2>Altara staff sign in</h2><label class="field">Email<input name="email" type="email" autocomplete="username" required></label><label class="field">Password<input name="password" type="password" autocomplete="current-password" required></label><button class="button dark">Sign in</button><p role="alert"></p></form>'
  main.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(e.target)))})
    if(r.ok) location.reload()
    else main.querySelector('[role=alert]').textContent=r.status===503?'Login setup incomplete.':'Unable to sign in. Check your account with the owner.'
  }
})
const logout=document.createElement('button')
logout.textContent='Sign out'
logout.className='button outline'
logout.onclick=async()=>{if((await fetch('/api/logout',{method:'POST'})).ok) location.reload()}
document.querySelector('aside').append(logout)

function employees(){
  queueMicrotask(loadEmployees)
  return header('Employees','Manage who can use Altara Inventory.','<button id="new-person" class="button dark">+ Add employee</button>')+
    '<section class="panel team-list" aria-live="polite">Loading team…</section>'
}
const postTeam=body=>api('/api/team',{method:'POST',body:JSON.stringify(body)})
async function loadEmployees(){
  const list=$('.team-list')
  if(!list)return
  try{
    const {members,mail}=await api('/api/team')
    if(!list.isConnected)return
    const owner=state.data.user.owner
    $('#new-person').onclick=()=>editEmployee()
    list.innerHTML='<div class="team-head"><b>'+members.filter(m=>m.active).length+' enabled</b> · '+(mail?'Invitations available':'Check email setup in Cloudflare')+'</div>'+
      members.map((m,i)=>`<div class="person"><span class="monogram">${safe(initials(m.name))}</span><div class="person-name"><strong>${safe(m.name)}</strong><small>${safe(m.email)}</small></div><div>${safe(m.role)}<small class="${m.active?'enabled':''}">${m.active?'Enabled':'Disabled'}</small></div>${(m.role==='Owner'&&(!owner||!mail||m.email===state.data.user.email))||(!owner&&m.role==='Manager')?'<small class="protected">Protected</small>':'<button class="button outline small" data-person="'+i+'">Manage</button>'}</div>`).join('')+
      '<p class="team-head">Enabled staff can sign in after confirming their email. Disabling access preserves their reservations and stock history.</p>'
    list.querySelectorAll('[data-person]').forEach(btn=>btn.onclick=()=>editEmployee(members[Number(btn.dataset.person)],mail))
  }catch(err){list.textContent=err.message}
}
function editEmployee(m,mail){
  if(m?.role==='Owner'){
    modal('Owner account','<p>'+safe(m.email)+'</p><p>Full access, including backups and employee roles. Confirm this email belongs to your co-owner.</p>'+selectField('Email action','mailAction',['Send invitation','Reset password']),async f=>{
      await postTeam({action:f.get('mailAction')==='Send invitation'?'invite':'reset',email:m.email})
      toast('Request accepted. Check the recipient’s inbox and spam folder.')
    },'Send email')
    return
  }
  const role=m?.role||'Stylist'
  const button=(id,label)=>'<button type="button" class="button outline small" id="'+id+'">'+label+'</button>'
  modal(m?'Manage employee':'Add employee',
    field('Name','display',m?.name||'','required maxlength="60"')+
    field('Work email','work',m?.email||'','type="email" required maxlength="240" '+(m?'readonly':''))+
    selectField('Role','job',state.data.user.owner?['Stylist','Manager']:['Stylist'],role)+
    '<p class="modal-hint">Stylists see everyone’s reservation names and quantities. Only their own notes are visible. Managers also edit stock and manage stylists.</p>'+
    (m?'<div class="team-tools">'+button('toggle',m.active?'Disable access':'Enable access')+button('activity','Stock activity')+(mail&&m.active?button('invite','Send invitation')+button('reset','Reset password'):'')+'</div><div id="history"></div>':'<p>Save first. Then open Manage to send an invitation if email is configured.</p>'),
    async f=>{
      await postTeam({action:m?'save':'add',name:f.get('display'),email:f.get('work'),role:f.get('job')})
      toast(m?'Employee updated.':'Access enabled. No email sent yet.')
    },m?'Save changes':'Enable access')
  if(!m)return
  $('#activity').onclick=async()=>{
    try{
      const {results}=await postTeam({action:'activity',email:m.email})
      if($('#history'))$('#history').innerHTML='<h3>Last 20 stock changes</h3>'+ (results.map(r=>`<p>${safe(new Date(r.created_at).toLocaleDateString())} · ${safe(r.kind)} · ${safe(r.qty)} · ${safe(r.name)} ${safe(r.variant)}</p>`).join('')||'No stock changes yet.')
    }catch(err){fail(err)}
  }
  for(const key of ['toggle','invite','reset']){
    const btn=$('#'+key)
    if(btn)btn.onclick=async()=>{
      if(!confirm(btn.textContent+' for '+m.email+'?'))return
      btn.disabled=true
      try{
        await postTeam({email:m.email,action:key==='toggle'?(m.active?'disable':'enable'):key})
        closeModal();toast(key==='toggle'?'Access updated.':'Request accepted. Check the recipient’s inbox and spam folder.');await refresh()
      }catch(err){btn.disabled=false;fail(err)}
    }
  }
}

function localDay(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'}).format(new Date())}
function weekEnd(){
 const d=new Date(localDay()+'T12:00Z')
 d.setUTCDate(d.getUTCDate()+6)
 return d.toISOString().slice(0,10)
}
function purchasing(){
 if(!state.data.user.manager)return originalPurchasing()
 queueMicrotask(setupShopping)
 return header('Weekly shopping','Check a product to adjust its quantity. Your checklist stays in this browser. Stock changes when you confirm receipt.')+
 `<section class="shopping">
 <details class="panel ledger"><summary>Monthly spending</summary><input class="select" aria-label="Spending month" type="month" id="period" value="${localDay().slice(0,7)}"><div id="totals"></div></details>
 <div class="toolbar"><label>Include reservations through <input type="date" class="select" id="through" value="${weekEnd()}"></label>
 <input class="search" type="search" id="find-buy" placeholder="Search brand or shade" aria-label="Search shopping list">
 <select class="select" id="scope" aria-label="Show products"><option value="buy">Suggested purchases</option><option value="urgent">Reservation shortages</option><option value="cart">Checked items</option><option value="all">All products</option></select></div>
 <p>Includes earlier open reservations. Suggested quantities refill to target when available stock reaches the reorder point. Overview and CSV include all dates.</p>
 <div class="basket"><span id="basket-count" aria-live="polite"></span><button id="review" class="button dark small">Review receipt</button></div>
 <div id="shopping-lines"></div><details><summary>All dates · Copy or download</summary>${originalPurchasing()}</details></section>`
}
function setupShopping(){
 const root=$('.shopping')
 if(!root)return
 const key='shopping-v1:'+state.data.user.email
 const products=active(), byId=new Map(products.map(p=>[p.id,p]))
 let cart=new Map()
 try{cart=new Map(JSON.parse(localStorage.getItem(key)||'[]').filter(([id,q])=>byId.has(id)&&Number.isInteger(q)&&q>0))}catch{}
 const money=n=>(n/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
 const title=p=>[p.brand,p.name,p.variant].filter(Boolean).join(' · ')
 function update(){
   const count=[...cart.values()].reduce((sum,q)=>sum+q,0)
   $('#basket-count').textContent=cart.size+' product'+(cart.size===1?'':'s')+' checked · '+count+' unit'+(count===1?'':'s')
   $('#review').disabled=!cart.size
   try{localStorage.setItem(key,JSON.stringify([...cart]))}catch{if(typeof toast==='function')toast('Checklist only available until you leave this page.')}
 }
 const lines=$('#shopping-lines')
 function draw(){
  const end=$('#through').value,scope=$('#scope').value
  const terms=$('#find-buy').value.toLowerCase().trim().split(/\s+/)
  const holds=new Map()
  for(const r of state.data.reservations)if(!end||r.service_date<=end)holds.set(r.product_id,(holds.get(r.product_id)||0)+number(r.qty))
  const rows=products.map(p=>{
    const held=holds.get(p.id)||0,left=p.on_hand-held
    return {p,held,left,q:left<=p.par?Math.max(0,p.target-left,-left):0}
  }).filter(({p,q,left})=>(scope==='all'||(scope==='cart'?cart.has(p.id):scope==='urgent'?left<0:q>0))&&terms.every(t=>(title(p)+' '+p.sku).toLowerCase().includes(t)))
  rows.sort((a,b)=>Number(b.left<0)-Number(a.left<0)||a.p.brand.localeCompare(b.p.brand)||title(a.p).localeCompare(title(b.p)))
  let last=null
  lines.innerHTML=rows.map(({p,held,left,q})=>{
    const group=(left<0?'Urgent · ':'')+(p.brand||'Other'), heading=last===group?'':'<h2 class="section-label">'+safe(group)+'</h2>'
    last=group
    const checked=cart.has(p.id), amount=cart.get(p.id)||Math.min(100000,q||1)
    return heading+`<div class="pick">
    <label><input type="checkbox" data-pick="${safe(p.id)}" ${checked?'checked':''}><span><b>${safe(p.name)} ${safe(p.variant)}</b><small>${p.on_hand} on shelf · ${held} held · ${q} suggested ${safe(p.unit)}${p.sample===2?' · Verify count':''}</small></span></label>
    <div class="pick-tools">
    <div><span>Purchasing</span><div class="stepper">
    <button type="button" data-step="-1" aria-label="Buy one fewer ${safe(title(p))}" ${!checked||amount<=1?'disabled':''}>−</button>
    <input type="number" inputmode="numeric" required min="1" max="100000" step="1" value="${amount}" ${checked?'':'disabled'} aria-label="Purchasing ${safe(title(p))}">
    <button type="button" data-step="1" aria-label="Buy one more ${safe(title(p))}" ${!checked||amount>=100000?'disabled':''}>+</button>
    </div></div>
    <div class="projection">After purchase<output aria-live="polite">${checked?number(p.on_hand)+amount:'—'}</output></div></div></div>`
  }).join('')||'<div class="empty">No products match this view.</div>'
  update()
 }
 function adjust(row,step=0,commit=false){
   const box=$('[data-pick]',row),qty=$('input[type=number]',row),id=box.dataset.pick
   qty.disabled=!box.checked
   if(!box.checked){cart.delete(id);if($('#scope').value==='cart'){draw();return}}
   else{
     if(!qty.value||!qty.checkValidity()){
       if(!commit){$('output',row).textContent='—';$('#review').disabled=true;return}
       qty.value=cart.get(id)||1
       toast('Enter a whole number from 1 to 100,000.')
     }
     const amount=Math.max(1,Math.min(100000,Number(qty.value)+step))
     if(step)qty.value=amount
     cart.set(id,amount)
   }
   $('[data-step="-1"]',row).disabled=!box.checked||Number(qty.value)<=1
   $('[data-step="1"]',row).disabled=!box.checked||Number(qty.value)>=100000
   $('output',row).textContent=box.checked?number(byId.get(id).on_hand)+cart.get(id):'—'
   update()
 }
 lines.onclick=e=>{
   const btn=e.target.closest('[data-step]')
   if(btn&&!btn.disabled)adjust(btn.closest('.pick'),Number(btn.dataset.step),true)
 }
 lines.oninput=e=>{if(e.target.type==='number')adjust(e.target.closest('.pick'))}
 lines.onchange=e=>adjust(e.target.closest('.pick'),0,true)
 $('#find-buy').oninput=draw
 $('#scope').onchange=$('#through').onchange=draw
 $('#review').onclick=()=>{
   const entries=[...cart]
   modal('Confirm received items',`<p>Check actual quantities before saving. This adds stock and records one purchase.</p>`+
   entries.map(([id,q],i)=>field(safe(title(byId.get(id))),'line'+i,q,'type="number" min="1" max="100000" required')).join('')+
   selectField('Supplier','store',['SalonCentric','Armstrong McCall'])+
   field('Purchase date','date',localDay(),'type="date" required')+
   field('Receipt number (letters, digits or hyphens)','ref','','maxlength="48" required')+
   field('Inventory total including tax ($)','total','','type="number" min="0" max="999999.99" step="0.01" required')+
   '<p id="receipt-error" role="alert"></p>',async f=>{
     const items=entries.map(([id],i)=>({id,stock:byId.get(id).on_hand,qty:Number(f.get('line'+i))}))
     try{await api('/api/receipts',{method:'POST',body:JSON.stringify({store:f.get('store'),date:f.get('date'),ref:f.get('ref').trim(),cents:Math.round(Number(f.get('total'))*100),items})})}
     catch(e){if($('#receipt-error'))$('#receipt-error').textContent=e.message;throw e}
     cart.clear();try{localStorage.removeItem(key)}catch{}
     toast('Stock and spending recorded.')
   },'Confirm & add stock')
 }
 const period=$('#period'),totals=$('#totals')
 period.onchange=async()=>{
   const month=period.value
   totals.textContent='Loading…'
   try{
    const records=await api('/api/receipts?month='+encodeURIComponent(month))
    if(period.value!==month)return
    const sum=store=>money(records.reduce((n,r)=>n+(!store||r.store===store?r.cents:0),0))
    totals.innerHTML='<h2>'+sum()+'</h2><p>SalonCentric '+sum('SalonCentric')+' · Armstrong McCall '+sum('Armstrong McCall')+'</p>Only confirmed receipts appear here.'+records.map(r=>'<p>'+safe(r.date)+' · '+safe(r.store)+' #'+safe(r.ref)+' · '+money(r.cents)+'</p>').join('')
   }catch(e){totals.textContent=e.message}
 }
 $('.ledger').ontoggle=()=>{if($('.ledger')?.open)period.onchange()}
 draw()
}
