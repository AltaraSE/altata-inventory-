import {shop,readShop,checkout,history} from './shop.js'
import {access,team,grants,audit} from './team.js'
const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
function s(value, max = 120) { return String(value ?? '').trim().slice(0, max); }
function quantity(value, max = 100000) { const n = Number(value); return Number.isInteger(n) && n >= 0 && n <= max ? n : null; }
function error(message, status = 400) { return json({ error: message }, status); }
async function bodyOf(request) { try { return await request.json(); } catch { return null; } }
async function state(db, email, displayName, accountName, preferredName, isManager, isOwner, shopping, permissions, role) {
  const [products, reservations] = await Promise.all([
    db.prepare(`SELECT p.*, COALESCE((SELECT SUM(r.qty) FROM reservations r WHERE r.product_id = p.id AND r.status = 'active'), 0) AS reserved FROM products p ORDER BY p.status DESC, p.brand, p.name, p.variant`).all(),
    db.prepare(`SELECT r.*, p.brand, p.name AS product_name, p.variant, p.category, p.unit FROM reservations r JOIN products p ON p.id = r.product_id WHERE r.status = 'active' ORDER BY r.service_date, r.created_at`).all()
  ]);
  return json({ user: { email, name: displayName, accountName, preferredName, manager: isManager, owner: isOwner, shopping, permissions, role }, products: products.results, reservations: isManager ? reservations.results : reservations.results.map(r=>r.stylist_email===email?r:{...r,stylist_email:'',note:''}) });
}
function csvCell(value) {
  let cell = String(value ?? '');
  // Prevent spreadsheet programs from evaluating user-entered product text.
  if (/^[\s]*[=+@-]/.test(cell) && !/^-?\d+(?:\.\d+)?$/.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}
async function purchasingCsv(db) {
  const result = await db.prepare(`SELECT p.brand,p.name,p.variant,p.sku,p.unit,p.on_hand,p.par,p.target,p.sample,
    COALESCE((SELECT SUM(r.qty) FROM reservations r WHERE r.product_id=p.id AND r.status='active'),0) AS reserved
    FROM products p WHERE p.status='active' ORDER BY p.brand,p.name,p.variant`).all();
  const rows = [['Brand','Product','Variant','SKU','Unit','On shelf','Reserved','Available','Reorder point','Target','Buy','Status','Count source']];
  for (const p of result.results) {
    const available = p.on_hand - p.reserved;
    const status = available < 0 ? 'Overbooked' : available === 0 ? 'Unavailable' : available <= p.par ? 'Low stock' : 'In stock';
    if (status === 'In stock' || p.target <= available) continue;
    rows.push([p.brand,p.name,p.variant,p.sku,p.unit,p.on_hand,p.reserved,available,p.par,p.target,Math.max(0,p.target-available),status,p.sample===1?'SAMPLE':p.sample===2?'PHOTO COUNT TO VERIFY':'Confirmed']);
  }
  const filename = `altara-purchasing-${new Date().toISOString().slice(0,10)}.csv`;
  return new Response('\ufeff'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n',{
    headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${filename}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
  });
}
async function inventoryCsv(db) {
  const result = await db.prepare(`SELECT p.brand,p.name,p.variant,p.category,p.unit,p.sku,p.on_hand,p.par,p.target,p.status,p.sample,
    COALESCE((SELECT SUM(r.qty) FROM reservations r WHERE r.product_id=p.id AND r.status='active'),0) AS reserved
    FROM products p ORDER BY p.brand,p.name,p.variant`).all();
  const rows=[['Brand','Product','Variant','Category','Unit','SKU','On shelf','Reserved','Available','Reorder point','Target','Status','Count source']];
  for (const p of result.results) rows.push([p.brand,p.name,p.variant,p.category,p.unit,p.sku,p.on_hand,p.reserved,p.on_hand-p.reserved,p.par,p.target,p.status,p.sample===1?'SAMPLE':p.sample===2?'PHOTO COUNT TO VERIFY':'Confirmed']);
  return new Response('\ufeff'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n',{
    headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="altara-inventory-${new Date().toISOString().slice(0,10)}.csv"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
  });
}

// Stream a standard, uncompressed ZIP so product photos do not all occupy
// Worker memory at once. Data descriptors carry the CRC and size after each file.
const zipText = new TextEncoder();
const zipCrcTable = Uint32Array.from({length:256},(_,i)=>{
  let n=i; for(let j=0;j<8;j++) n=(n&1)?0xedb88320^(n>>>1):n>>>1; return n>>>0;
});
function zipCrc(crc,chunk) { for (const byte of chunk) crc=zipCrcTable[(crc^byte)&255]^(crc>>>8); return crc>>>0; }
function zipHeader(length) {
  const bytes=new Uint8Array(length); return {bytes,view:new DataView(bytes.buffer)};
}
async function* zipArchive(files) {
  const directory=[]; let offset=0;
  for (const file of files) {
    const name=zipText.encode(file.name), local=zipHeader(30+name.length);
    local.view.setUint32(0,0x04034b50,true); local.view.setUint16(4,20,true); local.view.setUint16(6,8,true);
    local.view.setUint16(26,name.length,true); local.bytes.set(name,30);
    const start=offset; offset+=local.bytes.length; yield local.bytes;
    let crc=0xffffffff,size=0;
    const reader=(file.body || await file.getBody()).getReader();
    try {
      while (true) {
        const {value,done}=await reader.read(); if(done)break;
        const chunk=value instanceof Uint8Array?value:new Uint8Array(value);
        size+=chunk.length; if(size>0xffffffff)throw new Error('One backup file exceeds ZIP size limits.');
        crc=zipCrc(crc,chunk); offset+=chunk.length; yield chunk;
      }
    } finally {reader.releaseLock();}
    crc=(crc^0xffffffff)>>>0;
    const descriptor=zipHeader(16);
    descriptor.view.setUint32(0,0x08074b50,true); descriptor.view.setUint32(4,crc,true);
    descriptor.view.setUint32(8,size,true); descriptor.view.setUint32(12,size,true);
    offset+=16; yield descriptor.bytes;
    directory.push({name,crc,size,start});
  }
  const directoryStart=offset;
  for (const file of directory) {
    const central=zipHeader(46+file.name.length);
    central.view.setUint32(0,0x02014b50,true); central.view.setUint16(4,20,true); central.view.setUint16(6,20,true);
    central.view.setUint16(8,8,true); central.view.setUint32(16,file.crc,true);
    central.view.setUint32(20,file.size,true); central.view.setUint32(24,file.size,true);
    central.view.setUint16(28,file.name.length,true); central.view.setUint32(42,file.start,true);
    central.bytes.set(file.name,46); offset+=central.bytes.length; yield central.bytes;
  }
  if (offset>0xffffffff || directory.length>65535)throw new Error('Backup exceeds ZIP size limits.');
  const end=zipHeader(22);
  end.view.setUint32(0,0x06054b50,true); end.view.setUint16(8,directory.length,true);
  end.view.setUint16(10,directory.length,true); end.view.setUint32(12,offset-directoryStart,true);
  end.view.setUint32(16,directoryStart,true); yield end.bytes;
}
async function fullBackup(env) {
  const db=env.DB;
  const [products,reservations,movements,managers,settings,profiles]=await Promise.all([
    db.prepare('SELECT * FROM products ORDER BY id').all(),
    db.prepare('SELECT * FROM reservations ORDER BY id').all(),
    db.prepare('SELECT * FROM movements ORDER BY id').all(),
    db.prepare('SELECT * FROM managers ORDER BY email').all(),
    db.prepare('SELECT * FROM settings ORDER BY key').all(),
    db.prepare('SELECT * FROM profiles ORDER BY email').all()
  ]);
  const photos=products.results.filter(p=>p.photo_key).map(p=>({
    product_id:p.id,key:p.photo_key,file:`photos/${p.id.replace(/[^a-zA-Z0-9-]/g,'_')}`
  }));
  if (photos.length && !env.BUCKET) return error('Photo storage is unavailable. Backup was not started.',503);
  for (const photo of photos) {
    const info=await env.BUCKET.head(photo.key);
    if (!info) return error('A product photo is missing. Backup was not started.',503);
    photo.type=info.httpMetadata?.contentType||'application/octet-stream';
    photo.file+=photo.type==='image/png'?'.png':photo.type==='image/webp'?'.webp':'.jpg';
  }
  const backup={format:'altara-inventory-backup',version:1,exported_at:new Date().toISOString(),
    products:products.results,reservations:reservations.results,movements:movements.results,
    managers:managers.results,settings:settings.results,profiles:profiles.results,
    photos:photos.map(({product_id,file,type})=>({product_id,file,type}))};
  const files=[{name:'inventory.json',body:new Response(JSON.stringify(backup,null,2)).body}];
  for (const photo of photos) files.push({name:photo.file,getBody:async()=>{
    const object=await env.BUCKET.get(photo.key);
    if (!object) throw new Error('A product photo disappeared during backup.');
    return object.body;
  }});
  const iterator=zipArchive(files);
  const body=new ReadableStream({
    async pull(controller) {
      try {const {value,done}=await iterator.next(); if(done)controller.close(); else controller.enqueue(value);}
      catch(err){console.error('Backup stream failed',err); controller.error(err);}
    },
    async cancel(){await iterator.return?.();}
  });
  return new Response(body,{headers:{'Content-Type':'application/zip',
    'Content-Disposition':`attachment; filename="altara-full-backup-${backup.exported_at.slice(0,10)}.zip"`,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
async function route(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  return authenticate(request, env, async (email,member) => {
  if (!email) return error('Sign in to the private Site to use inventory.', 401);
  if (!env.DB) return error('Inventory storage is unavailable.', 503);
  if (request.method !== 'GET' && request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return error('Invalid request origin.', 403);

  if(url.pathname==='/api/team')return team(request,env,member)
  const isOwner=member.role==='Owner'
  const permissions=grants(member),can=k=>permissions.includes(k),isManager=can('oversee')
  const accountName=member.name||email.split('@')[0]
  const profile = await env.DB.prepare('SELECT preferred_name FROM profiles WHERE email=?').bind(email).first();
  const preferredName = profile?.preferred_name || '';
  const name = preferredName || accountName;
  const db = env.DB;
  const path = url.pathname;
  const shopping=can('basket')||can('suppliers')
  const denied=()=>error('Permission required.',403)
  if(path==='/api/audit')return isOwner&&request.method==='GET'?audit(db,url):denied()
  if(path==='/api/shop')return shopping?shop(request,db,can('suppliers'),can('basket')):denied()
  if(path==='/api/history')return can('history')?history(db,url):denied()
  if(path==='/api/receipts')return can(request.method==='GET'?'spending':'receipt')?receipts(request,db,email,!isOwner):denied()
  if (request.method === 'GET' && path === '/api/state') return state(db, email, name, accountName, preferredName, isManager, isOwner, shopping, permissions, member.role);
  if (request.method === 'PUT' && path === '/api/profile') {
    const body = await bodyOf(request);
    if (typeof body?.preferredName !== 'string') return error('Enter a preferred name or leave it blank to use your account name.');
    const preferred = body.preferredName.trim().replace(/\s+/g, ' ');
    if (preferred.length > 60 || /[\x00-\x1f\x7f]/.test(preferred)) return error('Preferred name must be 60 characters or fewer.');
    if (preferred) await db.prepare(`INSERT INTO profiles (email, preferred_name, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET preferred_name=excluded.preferred_name, updated_at=excluded.updated_at`).bind(email, preferred, new Date().toISOString()).run();
    else await db.prepare('DELETE FROM profiles WHERE email=?').bind(email).run();
    return json({ preferredName: preferred, name: preferred || accountName });
  }
  if (request.method === 'GET' && path === '/api/purchasing.csv') return purchasingCsv(db);
  if (request.method === 'GET' && path === '/api/inventory.csv') return isOwner ? inventoryCsv(db) : error('Only the owner can export inventory.',403);
  if (request.method === 'GET' && path === '/api/backup.zip') return isOwner ? fullBackup(env) : error('Only the owner can download a full backup.',403);
  if (request.method === 'GET' && path.startsWith('/api/photo/')) {
    const id = path.slice('/api/photo/'.length);
    const product = await db.prepare('SELECT photo_key FROM products WHERE id = ?').bind(id).first();
    if (!product?.photo_key || !env.BUCKET) return error('Photo not found.', 404);
    const object = await env.BUCKET.get(product.photo_key);
    if (!object) return error('Photo not found.', 404);
    return new Response(object.body, { headers: { 'Content-Type': object.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
  }
  if (request.method === 'POST' && path === '/api/products') {
    if (!can('products'))return denied()
    const b = await bodyOf(request); if (!b) return error('Invalid product.');
    const draft = Boolean(b.draft);
    const brand = s(b.brand), productName = s(b.name), variant = s(b.variant), category = s(b.category) || 'Other', unit = s(b.unit) || 'unit', sku = s(b.sku, 80);
    const par = quantity(b.par), target = quantity(b.target), onHand = quantity(b.onHand);
    if (!draft && (!brand || !productName)) return error('Brand and product name are required.');
    if ([par, target, onHand].some(x => x === null)) return error('Quantities must be whole numbers of zero or more.');
    const id = crypto.randomUUID(), now = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO products (id, brand, name, variant, category, unit, sku, par, target, on_hand, status, sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).bind(id, brand, productName || 'Photo to review', variant, category, unit, sku, par, target, onHand, draft ? 'draft' : 'active', now, now),
      db.prepare('INSERT INTO movements (id, product_id, qty, kind, actor_email, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), id, onHand, 'opening', email, now)
    ]);
    return json({ id }, 201);
  }
  const productMatch = path.match(/^\/api\/products\/([^/]+)(?:\/(receive|photo|count))?$/);
  if (productMatch) {
    if (!can(['count','receive'].includes(productMatch[2])?productMatch[2]:'products'))return denied()
    const [, id, action] = productMatch;
    const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
    if (!product) return error('Product not found.', 404);
    if (request.method === 'PATCH' && !action) {
      const b = await bodyOf(request); if (!b) return error('Invalid product.');
      const brand = s(b.brand), productName = s(b.name), variant = s(b.variant), category = s(b.category) || 'Other', unit = s(b.unit) || 'unit', sku = s(b.sku, 80);
      const par = quantity(b.par), target = quantity(b.target);
      if (!brand || !productName || par === null || target === null) return error('Add a brand, product name, and valid stock levels.');
      await db.prepare(`UPDATE products SET brand=?, name=?, variant=?, category=?, unit=?, sku=?, par=?, target=?, status='active', updated_at=? WHERE id=?`).bind(brand, productName, variant, category, unit, sku, par, target, new Date().toISOString(), id).run();
      return json({ ok: true });
    }
    if (request.method === 'POST' && action === 'receive') {
      if (product.status !== 'active') return error('Finish product details before receiving stock.');
      const b = await bodyOf(request), qty = quantity(b?.qty);
      if (!qty) return error('Enter a positive whole number.');
      const now = new Date().toISOString();
      await db.batch([
        db.prepare('UPDATE products SET on_hand = on_hand + ?, updated_at = ? WHERE id = ?').bind(qty, now, id),
        db.prepare('INSERT INTO movements (id, product_id, qty, kind, actor_email, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), id, qty, 'receive', email, now)
      ]);
      return json({ ok: true });
    }
    if (request.method === 'POST' && action === 'count') {
      const b = await bodyOf(request), qty = quantity(b?.qty);
      if (qty === null) return error('Enter a whole-number shelf count.');
      if (product.status !== 'active') return error('Finish product details first.');
      const now = new Date().toISOString();
      await db.batch([
        db.prepare('UPDATE products SET on_hand=?, sample=CASE WHEN sample=2 THEN 0 ELSE sample END, updated_at=? WHERE id=?').bind(qty,now,id),
        db.prepare('INSERT INTO movements (id,product_id,qty,kind,actor_email,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),id,qty-product.on_hand,'count',email,now)
      ]);
      return json({ok:true});
    }
    if (request.method === 'POST' && action === 'photo') {
      if (!env.BUCKET) return error('Photo storage is unavailable.', 503);
      const type = request.headers.get('content-type') || '';
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return error('Use a JPG, PNG, or WebP photo.');
      const bytes = await request.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > 5_000_000) return error('Photo must be under 5 MB.');
      const key = `products/${id}/${crypto.randomUUID()}`;
      await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
      await db.prepare('UPDATE products SET photo_key = ?, updated_at = ? WHERE id = ?').bind(key, new Date().toISOString(), id).run();
      if (product.photo_key) await env.BUCKET.delete(product.photo_key);
      return json({ ok: true });
    }
  }
  if (request.method === 'POST' && path === '/api/reservations') {
    if(!can('reserve'))return denied()
    const b = await bodyOf(request), qty = quantity(b?.qty);
    const serviceDate = s(b?.serviceDate, 10), serviceType = s(b?.serviceType, 80), note = s(b?.note, 180);
    if (!qty || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !serviceType) return error('Choose a date, service, and positive quantity.');
    const product = await db.prepare('SELECT status FROM products WHERE id = ?').bind(s(b.productId, 80)).first();
    if (!product || product.status !== 'active') return error('Choose an active product.');
    const now = new Date().toISOString();
    await db.prepare('INSERT INTO reservations (id, product_id, qty, service_date, service_type, stylist_email, stylist_name, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), s(b.productId, 80), qty, serviceDate, serviceType, email, name, note, now, now).run();
    return json({ ok: true }, 201);
  }
  const resMatch = path.match(/^\/api\/reservations\/([^/]+)\/(cancel|use)$/);
  if (request.method === 'POST' && resMatch) {
    const [, id, action] = resMatch;
    const reservation = await db.prepare('SELECT * FROM reservations WHERE id = ?').bind(id).first();
    if (!reservation || reservation.status !== 'active') return error('Reservation no longer active.', 409);
    if (!isManager && !can('reserve'))return denied()
    if (!isManager && reservation.stylist_email !== email) return error('You can only change your own reservation.', 403);
    const now = new Date().toISOString();
    if (action === 'cancel') {
      await db.batch([
        db.prepare("INSERT OR IGNORE INTO settings(key,value) SELECT ?,? FROM reservations WHERE id=? AND status='active'").bind('cancel:'+id,email,id),
        db.prepare("UPDATE reservations SET status='cancelled', updated_at=? WHERE id=? AND status='active'").bind(now,id)
      ]);
      return json({ ok: true });
    }
    const token = crypto.randomUUID();
    const result = await db.batch([
      db.prepare("UPDATE reservations SET status='used', used_token=?, updated_at=? WHERE id=? AND status='active' AND (SELECT on_hand FROM products WHERE id=product_id)>=qty").bind(token, now, id),
      db.prepare("UPDATE products SET on_hand=on_hand-?, updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM reservations WHERE id=? AND used_token=?)").bind(reservation.qty, now, reservation.product_id, id, token),
      db.prepare("INSERT INTO movements (id, product_id, qty, kind, actor_email, created_at) SELECT ?, ?, ?, 'used', ?, ? FROM reservations WHERE id=? AND used_token=?").bind(crypto.randomUUID(), reservation.product_id, -reservation.qty, email, now, id, token)
    ]);
    if (!result[0].meta.changes) return error('There is not enough physical stock, or this reservation was already used. Receive stock first.', 409);
    return json({ ok: true });
  }
  if (request.method === 'DELETE' && path === '/api/samples') {
    if (!can('samples'))return denied()
    const rows = await db.prepare('SELECT id, photo_key FROM products WHERE sample=1').all();
    const ids = rows.results.map(p => p.id);
    if (ids.length) {
      const inIds = ids.map(() => '?').join(',');
      await db.batch([
        db.prepare(`DELETE FROM reservations WHERE product_id IN (${inIds})`).bind(...ids),
        db.prepare(`DELETE FROM movements WHERE product_id IN (${inIds})`).bind(...ids),
        db.prepare(`DELETE FROM products WHERE id IN (${inIds})`).bind(...ids)
      ]);
      if (env.BUCKET) await Promise.all(rows.results.filter(p => p.photo_key).map(p => env.BUCKET.delete(p.photo_key)));
    }
    return json({ ok: true });
  }
  return error('Not found.', 404);
  });
}

 
export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (err) { console.error('Inventory request failed', err); return error('Something went wrong. Please try again.', 500); }
  }
};

async function authenticate(req, env, next) {
  const {pathname,origin}=new URL(req.url)
  if(req.method!=='GET' && req.headers.get('Origin')!==origin) return error('Origin denied',403)
  const owner=env.OWNER_EMAIL?.trim().toLowerCase()
  const cookie=(token,seconds)=>jsonCookie(token,seconds)
  function jsonCookie(token,seconds){
    return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':'__Host-altara='+token+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+seconds}})
  }
  if(pathname==='/api/logout' && req.method==='POST') return cookie('',0)
  if(!owner || !env.AUTH_KEY || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.AUTH_URL))return error('Login setup incomplete',503)
  const login=pathname==='/api/login' && req.method==='POST'
  let token=req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-altara=([^;]+)/)?.[1]
  const headers={apikey:env.AUTH_KEY}
  if(login){
    const b=await bodyOf(req)
    const email=s(b?.email,240).toLowerCase()
    if(!email||(email!==owner&&(!env.DB||!(await access(env,email))))||typeof b?.password!=='string')return error('Sign in failed',401)
    const result=await fetch(env.AUTH_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({email,password:b.password})})
    if(!result.ok)return error('Sign in failed',401)
    token=(await result.json()).access_token
  }
  const setPassword=pathname==='/api/password'&&req.method==='POST'
  let password
  if(setPassword){
    const body=await bodyOf(req)
    token=body?.token
    password=body?.password
    if(typeof token!=='string'||typeof password!=='string'||password.length<12||password.length>128)return error('Check the email link and enter 12–128 characters.')
  }
  if(!token)return error('Sign in required',401)
  const res=await fetch(env.AUTH_URL+'/auth/v1/user',{headers:{...headers,Authorization:'Bearer '+token}})
  if(!res.ok)return error('Sign in required',401)
  const user=await res.json(), email=user.email?.toLowerCase()
  if(!email||!user.email_confirmed_at)return error('Access denied',403)
  const member=await access(env,email)
  if(!member)return error('Access disabled.',403)
  if(setPassword){
    const update=await fetch(env.AUTH_URL+'/auth/v1/user',{method:'PUT',headers:{...headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({password})})
    return update.ok?cookie('',0):error('Unable to set password. Request a fresh link.')
  }
  return login?cookie(token,3600):next(email,member)
}

async function receipts(req,db,email,limited){
  if(req.method==='GET'){
    const month=new URL(req.url).searchParams.get('month')
    if(!/^\d{4}-\d{2}$/.test(month))return error('Choose a month.')
    const rows=await db.prepare("SELECT value FROM settings WHERE key LIKE ? ORDER BY key DESC").bind('receipt:'+month+'-%').all()
    return json(rows.results.map(r=>JSON.parse(r.value)))
  }
  if(req.method!=='POST'||!req.headers.get('content-type')?.startsWith('application/json'))return error('Expected a receipt.')
  const b=await bodyOf(req)
  if(!['SalonCentric','Armstrong McCall'].includes(b?.store)||!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||!Number.isFinite(Date.parse(b.date))||new Date(b.date).toISOString().slice(0,10)!==b.date||
     !/^[A-Za-z0-9-]{1,48}$/.test(b.ref)||typeof b.ref!=='string'||!Number.isSafeInteger(b.cents)||b.cents<0||b.cents>99999999||
     !Array.isArray(b.items)||!b.items.length||b.items.length>500)return error('Check the receipt details.')
  const ids=new Set()
  for(const item of b.items){
    if(typeof item?.id!=='string'||!item.id||item.id.length>160||ids.has(item.id)||!Number.isInteger(item.qty)||!quantity(item.qty))return error('Check product quantities.')
    ids.add(item.id)
  }
  const snapshot=await readShop(db)
  if((limited&&!snapshot.raw)||(snapshot.raw && (b.rev!==snapshot.data.rev||b.items.some(x=>!snapshot.data.items.some(([id])=>id===x.id)))))return error('Basket changed. Close and refresh before receiving.',409)
  const ref=b.ref.toUpperCase(), key=['receipt',b.date,b.store,ref].join(':')
  const items=b.items.map(({id,qty})=>({id,qty})), lines=JSON.stringify(items), now=new Date().toISOString()
  const record=JSON.stringify({store:b.store,date:b.date,ref,cents:b.cents,items,email,now})
  // A missing or changed stock count forces the NOT NULL constraint to abort the entire batch.
  const checked=JSON.stringify(b.items.map(({id,stock})=>({id,stock})))
  if(b.items.some(x=>!Number.isInteger(x.stock)))return error('Refresh stock first.')
  try{
    await db.batch([
      ...(snapshot.raw?[checkout(db,snapshot,b.items)]:[]),
      db.prepare(`INSERT INTO settings(key,value) SELECT ?, CASE WHEN count(*)=? THEN ? ELSE NULL END
        FROM json_each(?) j JOIN products p ON p.id=json_extract(j.value,'$.id')
        WHERE p.status='active' AND p.on_hand=json_extract(j.value,'$.stock')`).bind(key,items.length,record,checked),
      db.prepare(`INSERT INTO movements(id,product_id,qty,kind,actor_email,created_at)
        SELECT lower(hex(randomblob(16))),json_extract(value,'$.id'),json_extract(value,'$.qty'),'receive',?,? FROM json_each(?)`).bind(email,now,lines),
      db.prepare(`UPDATE products SET on_hand=on_hand+json_extract(j.value,'$.qty'), updated_at=?
        FROM json_each(?) j WHERE products.id=json_extract(j.value,'$.id')`).bind(now,lines)
    ])
    return json({ok:true})
  }catch(e){
    if((await db.prepare('SELECT key FROM settings WHERE key=?').bind(key).first()))return error('Receipt already recorded. Check monthly spending before continuing.',409)
    if(String(e).includes('NOT NULL'))return error('Stock or basket changed. Reload and review quantities.',409)
    throw e
  }
}
