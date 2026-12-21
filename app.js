{
const $=s=>document.querySelector(s);
const GAP=48;
let zip=null,book=null,cur=0,page=0,pages=1,urls={},key='';
const prefs=load('epubPrefs')||{fs:19,font:'serif',paper:'paper'};

function load(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}}
function save(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function msg(t){$('#msg').textContent=t}
function dirOf(p){return p.includes('/')?p.slice(0,p.lastIndexOf('/')+1):''}
function dec(s){try{return decodeURIComponent(s)}catch(e){return s}}
function resolve(base,rel){
  rel=dec(rel.split('#')[0]);if(!rel)return base;
  const out=[];for(const x of (dirOf(base)+rel).split('/')){if(x==='..')out.pop();else if(x&&x!=='.')out.push(x)}
  return out.join('/');
}
function file(p){return zip.file(p)||zip.file(dec(p))||Object.values(zip.files).find(f=>f.name.toLowerCase()===p.toLowerCase())}
async function text(p){const f=file(p);if(!f)throw new Error('Missing '+p);return f.async('string')}
function xml(s,type){return new DOMParser().parseFromString(s,type||'application/xml')}
const tags=(n,t)=>Array.from(n.getElementsByTagNameNS('*',t));
async function blobUrl(p){
  if(urls[p])return urls[p];const f=file(p);if(!f)return '';
  const ext=p.split('.').pop().toLowerCase();
  const mime={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',svg:'image/svg+xml',webp:'image/webp'}[ext]||'application/octet-stream';
  return urls[p]=URL.createObjectURL(new Blob([await f.async('arraybuffer')],{type:mime}));
}

/* ---------- open a book ---------- */
/* mode: 'file' = add/refresh in library, 'lib' = opened from library, 'sample' = not stored */
async function openBook(data,mode='file'){
  openSeq++;laidOut=false;
  try{
    busy('Opening book…');
    Object.values(urls).forEach(URL.revokeObjectURL);urls={};
    const buf=data instanceof ArrayBuffer?data:await data.arrayBuffer();
    busy('Unpacking book ('+mb(buf.byteLength)+')…');
    zip=await JSZip.loadAsync(buf);
    const cont=xml(await text('META-INF/container.xml'));
    const opfPath=tags(cont,'rootfile')[0].getAttribute('full-path');
    const opf=xml(await text(opfPath));
    const items={};
    for(const it of tags(opf,'item'))items[it.getAttribute('id')]={path:resolve(opfPath,it.getAttribute('href')),type:it.getAttribute('media-type')||'',props:it.getAttribute('properties')||''};
    const spineEl=tags(opf,'spine')[0];
    const spine=tags(opf,'itemref').filter(r=>r.getAttribute('linear')!=='no').map(r=>items[r.getAttribute('idref')]?.path).filter(Boolean);
    if(!spine.length)throw new Error('No chapters found');
    const title=(tags(opf,'title')[0]?.textContent||'Untitled').trim();
    const author=(tags(opf,'creator')[0]?.textContent||'').trim();
    let toc=[];
    const nav=Object.values(items).find(i=>i.props.split(' ').includes('nav'));
    const ncx=items[spineEl?.getAttribute('toc')]||Object.values(items).find(i=>i.type==='application/x-dtbncx+xml');
    if(nav){
      const d=xml(await text(nav.path),'text/html');
      const n=Array.from(d.querySelectorAll('nav')).find(x=>/toc/.test(x.getAttribute('epub:type')||''))||d.querySelector('nav');
      if(n)for(const a of n.querySelectorAll('a[href]')){let lv=0,p=a;while((p=p.parentElement)&&p!==n)if(p.tagName==='OL'||p.tagName==='UL')lv++;toc.push({label:a.textContent.trim(),href:resolve(nav.path,a.getAttribute('href')),hash:a.getAttribute('href').split('#')[1]||'',lv:Math.max(0,lv-1)})}
    }
    if(!toc.length&&ncx){
      const d=xml(await text(ncx.path));
      const walk=(el,lv)=>{for(const np of Array.from(el.children).filter(c=>c.localName==='navPoint')){const src=tags(np,'content')[0]?.getAttribute('src')||'';toc.push({label:(tags(np,'text')[0]?.textContent||'').trim(),href:resolve(ncx.path,src),hash:src.split('#')[1]||'',lv});walk(np,lv+1)}};
      const map=tags(d,'navMap')[0];if(map)walk(map,0);
    }
    if(!toc.length)toc=spine.map((p,i)=>({label:'Section '+(i+1),href:p,hash:'',lv:0}));
    book={title,author,spine,toc};
    key=mode==='sample'?'':'epubPos:'+title+'|'+author;
    $('#title').innerHTML='';$('#title').append(title);
    if(author){const s=document.createElement('small');s.textContent=author;$('#title').append(s)}
    document.title=title;$('#wtitle').textContent=$('#dockT').textContent=title+(author?' · '+author:'');
    marks=key?(load('epubMarks:'+key)||{t:0,bm:[],hl:[]}):{t:0,bm:[],hl:[]};sCache=null;
    buildToc();
    $('#drop').classList.add('hide');document.body.classList.remove('home');msg('');$('#libMsg').textContent='';
    if(mode!=='sample'){
      save('epubLastKey',key);save('epubLastT',Date.now());
      const old=await idbGet('books',key);
      let cover=old?.cover||null;
      if(mode==='file'||!old){
        let ci=Object.values(items).find(i=>i.props.split(' ').includes('cover-image'));
        if(!ci){const m=tags(opf,'meta').find(m=>m.getAttribute('name')==='cover');if(m)ci=items[m.getAttribute('content')]}
        if(!ci)ci=Object.values(items).find(i=>/^image\//.test(i.type)&&/cover/i.test(i.path));
        if(ci&&/^image\//.test(ci.type)&&file(ci.path))cover=new Blob([await file(ci.path).async('arraybuffer')],{type:ci.type});
      }
      busy('Saving to your library…');
      const fileOk=(mode==='file'||!old||!(await getFile(key)))?await putFile(key,buf):true;
      const ok=fileOk&&await putBook({key,title,author,n:spine.length,cover,added:old?.added||Date.now(),opened:Date.now(),od:odPending||old?.od||cloud.odOf(key)||null});odPending=null;cloud.dirty();
      if(!ok)$('#libMsg').textContent='This book could not be saved to the library (browser storage may be full or blocked).';
    }
    busy('Preparing pages…');
    const pos=key?load(key):null;
    await render(pos&&pos.c<spine.length?pos.c:0,pos?pos.f:0);
    busy(false);
  }catch(e){console.error(e);busy(false);$('#drop').classList.remove('hide');msg('');fail('Could not open this book:\n'+(e.message||e))}
}

/* ---------- render a chapter ---------- */
async function render(i,at,hash){
  cur=i;const path=book.spine[i];
  const src=await text(path);
  let d=xml(src,'application/xhtml+xml');
  if(d.getElementsByTagName('parsererror').length)d=xml(src,'text/html');
  const body=d.body||tags(d,'body')[0];
  // books are untrusted: drop anything that could run code, load outside content or track you
  body.querySelectorAll('script,style,link,iframe,frame,frameset,object,embed,applet,portal,form,input,button,textarea,select,meta,base,audio,video,source,track,animate,set,animateMotion,animateTransform,foreignObject').forEach(n=>n.remove());
  const bad=v=>/^(javascript|vbscript|data:text\/html|data:image\/svg)/i.test(String(v).replace(/[\s\u0000-\u001f]/g,''));
  for(const el of body.querySelectorAll('*')){
    for(const a of Array.from(el.attributes)){
      const n=a.name.toLowerCase();
      if(/^on/.test(n)||['style','srcset','formaction','action','ping','background','poster','lowsrc','dynsrc'].includes(n)||bad(a.value))el.removeAttribute(a.name);
      else if((n==='href'||n==='xlink:href'||n==='src')&&el.localName!=='a'&&/^[a-z][a-z0-9+.-]*:/i.test(a.value.trim()))el.removeAttribute(a.name);
    }
  }
  for(const img of body.querySelectorAll('img')){const s=img.getAttribute('src');if(s)img.setAttribute('src',await blobUrl(resolve(path,s)))}
  for(const im of tags(body,'image')){const XL='http://www.w3.org/1999/xlink';const s=im.getAttributeNS(XL,'href')||im.getAttribute('href');if(s){const u=await blobUrl(resolve(path,s));im.setAttributeNS(XL,'href',u);im.setAttribute('href',u)}}
  for(const a of body.querySelectorAll('a[href]')){const h=a.getAttribute('href');if(/^[a-z][a-z0-9+.-]*:/i.test(h)){if(/^(https?|mailto):/i.test(h)){a.target='_blank';a.rel='noopener noreferrer'}else a.removeAttribute('href')}else{a.dataset.go=resolve(path,h);a.dataset.hash=h.split('#')[1]||'';a.setAttribute('href','#')}}
  const c=$('#content');
  c.replaceChildren(...Array.from(body.childNodes).map(n=>document.importNode(n,true)));
  for(const h of marks.hl)if(h.c===i)wrapText(c,h.text,h.occ||0,'hl '+(h.color||'y'),h.id);
  if(hit&&hit.i===i){if(wrapText(c,hit.q,hit.k,'hit','hit',true))hash='hit-0';hit=null}
  layout(at,hash);laidOut=true;
  c.querySelectorAll('img').forEach(im=>{if(!im.complete)im.addEventListener('load',()=>layout(page/pages),{once:true})});
  markToc();
}

function layout(frac,hash){
  const v=$('#view'),c=$('#content');
  const w=v.clientWidth,h=v.clientHeight;
  c.style.setProperty('--h',h+'px');
  c.style.columnWidth=w+'px';c.style.columnGap=GAP+'px';c.style.width=w+'px';
  c.style.transition='none';
  pages=Math.max(1,Math.round((c.scrollWidth+GAP)/(w+GAP)));
  if(hash){const t=c.querySelector('[id="'+CSS.escape(hash)+'"]');if(t)page=Math.floor(t.offsetLeft/(w+GAP))}
  else if(frac==='end')page=pages-1;
  else page=Math.min(pages-1,Math.round((frac||0)*pages));
  show();
  requestAnimationFrame(()=>c.style.transition='');
}
function show(){
  const w=$('#view').clientWidth;
  $('#content').style.transform='translateX('+(-page*(w+GAP))+'px)';
  const n=book.spine.length,pr=(cur+(page+1)/pages)/n;
  $('#pg').textContent='Page '+(page+1)+' of '+pages;
  $('#chap').textContent=chapName[cur]||('Chapter '+(cur+1));
  $('#pct').textContent=Math.floor(pr*100)+'% of book'+(n>1?' · chapter '+(cur+1)+' of '+n:'');
  $('#left').textContent=leftText();
  if(!seeking)$('#seek').value=Math.round(pr*1000);
  tick();markBm();
  // only a real page change counts as "newer": just opening a book or resizing must not overwrite a newer page from another device
  if(key){const o=load(key);if(!o||o.c!==cur||Math.abs((o.f||0)-page/pages)>.5/pages){save(key,{c:cur,f:page/pages,n:book.spine.length,pr:(cur+(page+1)/pages)/book.spine.length,t:Date.now()});cloud.dirty()}}
}
async function next(){if(!book)return;if(page<pages-1){page++;show()}else if(cur<book.spine.length-1)await render(cur+1,0)}
async function prev(){if(!book)return;if(page>0){page--;show()}else if(cur>0)await render(cur-1,'end')}

/* ---------- contents ---------- */
function buildToc(){
  chapName=book.spine.map(()=>'');
  for(const x of book.toc){const i=book.spine.indexOf(x.href);if(i>=0&&!chapName[i])chapName[i]=x.label}
  let last='';chapName=chapName.map((nm,i)=>nm?(last=nm):(last||'Chapter '+(i+1)));
  $('#tocQ').value='';$('#tocGo').hidden=true;
  const t=$('#toc');t.innerHTML='';
  book.toc.forEach((x,i)=>{const b=document.createElement('button');b.textContent=x.label||'—';b.style.paddingInlineStart=(12+x.lv*16)+'px';b.dataset.i=i;t.append(b)});
}
function markToc(){
  const p=book.spine[cur];let on=null;
  $('#toc').querySelectorAll('button').forEach(b=>{b.classList.remove('on');if(!on&&book.toc[b.dataset.i].href===p)on=b});
  if(on)on.classList.add('on');
}
async function go(href,hash){const i=book.spine.indexOf(href);if(i<0)return;closeAll();await render(i,0,hash)}

/* ---------- settings ---------- */
function applyPrefs(){
  document.documentElement.style.setProperty('--fs',prefs.fs+'px');
  $('#content').style.setProperty('--fs',prefs.fs+'px');
  $('#fsVal').textContent=prefs.fs;
  document.body.classList.toggle('sans',prefs.font==='sans');
  for(const c of ['sepia','night','mint','gray','black'])document.body.classList.toggle(c,prefs.paper===c);
  prefs.lh=prefs.lh||'1.65';prefs.mg=prefs.mg||'m';
  document.documentElement.style.setProperty('--lh',prefs.lh);
  document.documentElement.style.setProperty('--mg',{s:'clamp(10px,3vw,32px)',m:'clamp(18px,6vw,72px)',l:'clamp(28px,11vw,160px)'}[prefs.mg]);
  document.querySelectorAll('[data-lh]').forEach(b=>b.classList.toggle('on',b.dataset.lh===prefs.lh));
  document.querySelectorAll('[data-mg]').forEach(b=>b.classList.toggle('on',b.dataset.mg===prefs.mg));
  document.querySelectorAll('[data-font]').forEach(b=>b.classList.toggle('on',b.dataset.font===prefs.font));
  document.querySelectorAll('[data-paper]').forEach(b=>b.classList.toggle('on',b.dataset.paper===prefs.paper));
  save('epubPrefs',prefs);
  if(book)layout(page/pages);
}

/* ---------- library storage (IndexedDB) ---------- */
let dbp=null;
function idb(){return dbp||(dbp=new Promise((res,rej)=>{
  let r;try{r=indexedDB.open('epubReader',3)}catch(e){dbp=null;return rej(e)}
  r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('b'))d.createObjectStore('b');if(!d.objectStoreNames.contains('books'))d.createObjectStore('books',{keyPath:'key'});if(!d.objectStoreNames.contains('files'))d.createObjectStore('files')};
  r.onsuccess=()=>{const d=r.result;d.onversionchange=()=>{d.close();location.reload()};blockedNote(false);res(d)};
  r.onerror=()=>{dbp=null;rej(r.error||new Error('storage is not available'))};
  r.onblocked=()=>blockedNote(true);
}))}
// an older copy of the reader open in another tab or window can hold up a storage update
function blockedNote(on){if(on)busy('Finishing an update of your library…\nClose any other EPUB reader tabs or app windows, and it will continue by itself.')}
function req(store,mode,fn){return idb().then(d=>new Promise((res,rej)=>{const t=d.transaction(store,mode),q=fn(t.objectStore(store));t.oncomplete=()=>res(q.result===undefined?true:q.result);t.onerror=t.onabort=()=>rej(t.error)}))}
const idbGet=(s,k)=>req(s,'readonly',o=>o.get(k)).then(r=>r===true?null:r).catch(()=>null);
// List the library one book at a time (with progress). Books saved by older versions still carry their whole file;
// those files are moved to the 'files' store once, in the background, so later loads only read the small card details.
let moving=null;
async function allBooks(prog){
  const d=await idb();
  const n=await new Promise((res,rej)=>{const q=d.transaction('books').objectStore('books').count();q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)});
  const out=[],old=[];
  await new Promise((res,rej)=>{
    const t=d.transaction('books'),c=t.objectStore('books').openCursor();
    c.onsuccess=()=>{const cur=c.result;if(!cur)return;const {data,...m}=cur.value;if(data)old.push(m.key);out.push(m);prog&&prog(out.length,n);cur.continue()};
    t.oncomplete=()=>res();t.onerror=t.onabort=()=>rej(t.error);
  });
  if(old.length&&!moving)moving=(async()=>{for(const k of old){const r=await idbGet('books',k);if(r&&r.data&&await putFile(k,r.data)){delete r.data;await putBook(r)}}moving=null})().catch(()=>{moving=null});
  return out;
}
const putBook=r=>req('books','readwrite',o=>o.put(r)).then(()=>true).catch(()=>false);
const putFile=(k,buf)=>req('files','readwrite',o=>o.put(buf,k)).then(()=>true).catch(()=>false);
async function getFile(k){
  const f=await idbGet('files',k);if(f)return f;
  const r=await idbGet('books',k);if(!r||!r.data)return null;      // saved by an older version: move it to the files store in the background
  const data=r.data;putFile(k,data).then(ok=>{if(ok){delete r.data;putBook(r)}});
  return data;
}
const delBook=k=>Promise.all([req('books','readwrite',o=>o.delete(k)).catch(()=>{}),req('files','readwrite',o=>o.delete(k)).catch(()=>{})]);

/* ---------- loading and error screen ---------- */
function busy(t,frac){
  const o=$('#ovl');
  if(t===false){if(!o.classList.contains('err'))o.hidden=true;return}
  o.classList.remove('err');o.hidden=false;$('#ovlT').textContent=t;$('#ovlBtns').innerHTML='';
  $('#ovlB').parentElement.classList.toggle('on',frac!=null);if(frac!=null)$('#ovlB').style.width=Math.round(frac*100)+'%';
}
function fail(t,retry){
  const o=$('#ovl');o.hidden=false;o.classList.add('err');$('#ovlT').textContent=t;$('#ovlB').parentElement.classList.remove('on');
  const bs=$('#ovlBtns');bs.innerHTML='';
  const mk=(label,fn,g)=>{const b=document.createElement('button');b.textContent=label;if(g)b.className='g';b.onclick=()=>{o.classList.remove('err');o.hidden=true;fn&&fn()};bs.append(b)};
  if(retry)mk('Try again',retry);mk('Close',null,!!retry);bs.querySelector('button').focus();
}
const mb=n=>(n/1048576).toFixed(1)+' MB';
addEventListener('error',e=>{if(e.message&&!/ResizeObserver/.test(e.message))fail('Something went wrong:\n'+e.message)});
addEventListener('unhandledrejection',e=>{const m=e.reason?.message||String(e.reason||'');if(m)fail('Something went wrong:\n'+m)});

/* ---------- library view ---------- */
let covUrls=[];
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
function progressOf(r){const p=load(r.key);if(!p||(!p.c&&!(p.f>0)))return 0;const v=p.pr!=null?p.pr:(p.c+(p.f||0))/(p.n||r.n||1);return Math.max(0,Math.min(1,v))}
function ago(t){const m=(Date.now()-t)/6e4;if(m<1)return 'just now';if(m<60)return Math.floor(m)+' min ago';const h=m/60;if(h<24)return Math.floor(h)+' h ago';const d=Math.floor(h/24);if(d<30)return d+(d<2?' day':' days')+' ago';return new Date(t).toLocaleDateString()}
const hues=['#1b3470','#5a2a6e','#0f5b55','#7a3b1d','#2d4a1e','#6b1f3a'];
let openSeq=0;
async function showHome(){
  const seq=openSeq;
  if(!book){document.body.classList.add('home');$('#title').innerHTML='Your library'}
  let local;
  let shown=false;const slow=setTimeout(()=>{shown=true;busy('Loading your library…')},250);
  try{local=await allBooks((i,n)=>{if((shown||!$('#ovl').hidden)&&n)busy('Loading your library… '+Math.round(i/n*100)+'%\n'+i+' of '+n+' books',i/n)})}catch(e){clearTimeout(slow);console.error(e);if(seq===openSeq){$('#drop').classList.remove('hide');fail('Could not load your library:\n'+(e.message||e),showHome)}return}
  clearTimeout(slow);busy(false);
  const have=new Set(local.map(r=>r.key));
  const list=local.concat(cloud.only(have)).sort((a,b)=>b.opened-a.opened);
  cloud.status();
  if(seq!==openSeq)return;
  const d=$('#drop');d.classList.remove('hide');d.classList.toggle('has',list.length>0);
  covUrls.forEach(URL.revokeObjectURL);covUrls=[];
  const fin=list.filter(r=>progressOf(r)>=.995).length,started=list.filter(r=>{const p=progressOf(r);return p>0&&p<.995}).length;
  $('#libSum').textContent=list.length+(list.length===1?' book':' books')+(started?' · '+started+' reading':'')+(fin?' · '+fin+' finished':'');
  const q=($('#libQ').value||'').trim().toLowerCase(),so=$('#libSort').value;
  let shownList=list.filter(r=>!q||(r.title+' '+(r.author||'')).toLowerCase().includes(q));
  if(so==='title')shownList.sort((a,b)=>a.title.localeCompare(b.title));
  else if(so==='author')shownList.sort((a,b)=>(a.author||'').localeCompare(b.author||'')||a.title.localeCompare(b.title));
  else if(so==='progress')shownList.sort((a,b)=>progressOf(b)-progressOf(a));
  $('#libMsg').textContent=q&&!shownList.length?'No books match “'+$('#libQ').value.trim()+'”.':'';
  $('#grid').innerHTML=shownList.map((r,i)=>{
    const p=progressOf(r),pc=Math.round(p*100),done=p>=.995;
    let cv;if(r.cover){const u=URL.createObjectURL(r.cover);covUrls.push(u);cv='<img src="'+u+'" alt="">'}else cv='<div class="ph" style="background:'+hues[i%hues.length]+';width:100%;height:100%;display:grid;place-items:center">'+esc(r.title)+'</div>';
    return '<div class="card'+(book&&key===r.key?' now':'')+(r.cloud?' cloud':'')+'"><button class="rm" data-rm="'+esc(r.key)+'" aria-label="Remove '+esc(r.title)+' from library">✕</button>'+
      '<span class="odbadge">'+(r.cloud?'In OneDrive':'On this device')+'</span>'+
      '<button class="open" data-key="'+esc(r.key)+'"><div class="cv">'+cv+'</div>'+
      '<div class="nm">'+esc(r.title)+'</div>'+(r.author?'<div class="au">'+esc(r.author)+'</div>':'')+
      '<div class="pb"><i class="'+(done?'done':'')+'" style="width:'+pc+'%"></i></div>'+
      '<div class="meta"><b>'+(done?'Finished':pc+'%')+'</b><span>'+(r.cloud?'In OneDrive':p>0?ago(r.opened):'Not started')+'</span></div></button></div>';
  }).join('');
}
async function openFromLib(k){
  await cloud.pull();   // get the newest page from your other devices first (gives up after a few seconds offline)
  $('#libMsg').textContent='';busy('Loading book…');let f;try{f=await getFile(k)}catch(e){return fail('Could not read this book from your library:\n'+(e.message||e))}if(f)return openBook(f,'lib');busy(false);const c=cloud.meta(k);if(c&&c.od)cloud.download(c.od,c.title)}
async function removeBook(k){await delBook(k);cloud.gone(k);try{localStorage.removeItem(k);if(load('epubLastKey')===k)localStorage.removeItem('epubLastKey')}catch(e){}showHome()}

/* ---------- sample book ---------- */
async function sample(){
  const z=new JSZip();
  z.file('mimetype','application/epub+zip');
  z.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const ch=[
    ['Welcome','<p>This little book was made inside the reader so you can try it before opening one of your own.</p><p>Tap the right side of the page, press the right arrow key, or swipe left to turn the page. Go back with the left side, the left arrow key, or a swipe right.</p><p>Everything happens in your browser. Your book is never uploaded anywhere.</p>'],
    ['Finding your way','<p>The button at the top left opens the contents. Pick any chapter to jump straight to it.</p><p>The bar at the bottom shows how far you are through the whole book, with the chapter and page beside it.</p>'+'<p>Longer chapters flow across several pages. The page count changes when you change the text size, because more or fewer words fit on each page.</p>'.repeat(4)],
    ['Making it comfortable','<p>The <b>Aa</b> button at the top right sets the text size, switches between serif and sans type, and changes the page between paper, sepia and night.</p><p>Your choices are kept for next time, and so is your place in each book.</p><blockquote>Close the page and come back later: the reader opens your last book where you left off.</blockquote>'],
  ];
  ch.forEach(([t,b],i)=>z.file('OEBPS/c'+i+'.xhtml','<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+t+'</title></head><body><h1>'+t+'</h1>'+b+'</body></html>'));
  z.file('OEBPS/nav.xhtml','<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>'+ch.map((c,i)=>'<li><a href="c'+i+'.xhtml">'+c[0]+'</a></li>').join('')+'</ol></nav></body></html>');
  z.file('OEBPS/content.opf','<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Short Guide to This Reader</dc:title><dc:creator>Sample book</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'+ch.map((c,i)=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+ch.map((c,i)=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>');
  openBook(await z.generateAsync({type:'arraybuffer'}),'sample');
}

/* ---------- events ---------- */
function closeAll(){$('#searchPanel').classList.remove('open');hidePop();$('#odPanel').classList.remove('open');$('#tocPanel').classList.remove('open');$('#settings').classList.remove('open');$('#shade').classList.remove('open')}
async function addFiles(fs){
  fs=Array.from(fs).filter(f=>/\.epub$/i.test(f.name)||f.type==='application/epub+zip');
  if(!fs.length)return;
  if(fs.length===1)return openBook(fs[0]);
  for(const f of fs){$('#libMsg').textContent='Adding '+f.name+'…';await openBook(f)}
  $('#libMsg').textContent='';showHome();
}
const pick=e=>{addFiles(e.target.files);e.target.value=''};
$('#file').addEventListener('change',pick);$('#file2').addEventListener('change',pick);$('#file3').addEventListener('change',pick);
$('#sample').addEventListener('click',sample);$('#sample2').addEventListener('click',sample);
function closeBook(){
  book=null;key='';zip=null;cur=0;page=0;pages=1;
  Object.values(urls).forEach(URL.revokeObjectURL);urls={};
  $('#content').replaceChildren();$('#content').style.transform='';
  $('#title').innerHTML='Your library';
  document.title='EPUB reader';
  const wt=document.querySelector('#wtitle'),dk=document.querySelector('#dockT');if(wt)wt.textContent='EPUB reader';if(dk)dk.textContent='EPUB reader';
  document.body.classList.add('home');document.body.classList.remove('immersive');
  marks={t:0,bm:[],hl:[]};sCache=null;hidePop();
}
$('#libBtn').addEventListener('click',()=>{closeAll();closeBook();showHome()});
$('#grid').addEventListener('click',e=>{
  const rm=e.target.closest('[data-rm]');
  if(rm){if(rm.classList.contains('sure'))removeBook(rm.dataset.rm);else{rm.classList.add('sure');rm.textContent='Remove?';setTimeout(()=>{if(rm.isConnected){rm.classList.remove('sure');rm.textContent='✕'}},3000)}return}
  const o=e.target.closest('[data-key]');if(o&&!o.closest('.card').classList.contains('busy')){o.closest('.card').classList.add('busy');const m=o.querySelector('.meta span');if(m)m.textContent='Opening…';openFromLib(o.dataset.key).finally(()=>o.closest('.card')?.classList.remove('busy'))}
});
$('#next').addEventListener('click',next);$('#prev').addEventListener('click',prev);
$('#main').addEventListener('click',e=>{
  if(!book||e.target.closest('a[data-go],#drop,mark.hl'))return;
  const sel=getSelection();if(sel&&!sel.isCollapsed)return;
  const r=$('#main').getBoundingClientRect(),x=(e.clientX-r.left)/r.width;
  if(x<.28)prev();else if(x>.72)next();else toggleBars();
});
$('#tocBtn').addEventListener('click',()=>{if(!book)return;closeAll();$('#tocPanel').classList.add('open');$('#shade').classList.add('open')});
$('#tocClose').addEventListener('click',closeAll);$('#shade').addEventListener('click',closeAll);
$('#toc').addEventListener('click',e=>{const b=e.target.closest('button');if(b){const x=book.toc[b.dataset.i];go(x.href,x.hash)}});
$('#content').addEventListener('click',e=>{const a=e.target.closest('a[data-go]');if(a){e.preventDefault();go(a.dataset.go,a.dataset.hash)}});
$('#setBtn').addEventListener('click',e=>{e.stopPropagation();const o=$('#settings').classList.toggle('open');$('#shade').classList.toggle('open',o)});
$('#fsDown').addEventListener('click',()=>{prefs.fs=Math.max(13,prefs.fs-1);applyPrefs()});
$('#fsUp').addEventListener('click',()=>{prefs.fs=Math.min(32,prefs.fs+1);applyPrefs()});
document.querySelectorAll('[data-font]').forEach(b=>b.addEventListener('click',()=>{prefs.font=b.dataset.font;applyPrefs()}));
document.querySelectorAll('[data-paper]').forEach(b=>b.addEventListener('click',()=>{prefs.paper=b.dataset.paper;applyPrefs()}));
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){closeAll();$('#noteDlg').hidden=true;document.body.classList.remove('immersive')}
  if(!book||e.target.closest('input'))return;
  if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown'){e.preventDefault();next()}
  if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();prev()}
});
// mouse wheel / trackpad: one page per scroll gesture
let wAcc=0,wLock=0;
$('#main').addEventListener('wheel',e=>{
  if(!book||e.ctrlKey)return;
  e.preventDefault();
  const d=Math.abs(e.deltaY)>=Math.abs(e.deltaX)?e.deltaY:e.deltaX;
  const now=Date.now();if(now<wLock){wAcc=0;return}
  wAcc+=e.deltaMode===1?d*30:d;
  if(Math.abs(wAcc)>=40){const fwd=wAcc>0;wAcc=0;wLock=now+300;fwd?next():prev()}
},{passive:false});
let sx=null;
$('#main').addEventListener('touchstart',e=>{sx=e.touches[0].clientX},{passive:true});
$('#main').addEventListener('touchend',e=>{if(sx===null)return;{const sl=getSelection();if(sl&&!sl.isCollapsed){sx=null;return}}const dx=e.changedTouches[0].clientX-sx;sx=null;if(Math.abs(dx)>50)dx<0?next():prev()});
const drop=$('#drop');
['dragenter','dragover'].forEach(t=>addEventListener(t,e=>{e.preventDefault();if(document.body.classList.contains('min'))setMode('float');drop.classList.remove('hide');drop.classList.add('over')}));
addEventListener('dragleave',e=>{if(!e.relatedTarget)drop.classList.remove('over')});
addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('over');addFiles(e.dataTransfer.files)});
let laidOut=false;   // only re-flow (and save the position) once the book's first page is really on screen
const ro=new ResizeObserver(()=>{if(book&&laidOut)layout(page/pages)});ro.observe($('#view'));

/* ---------- OneDrive: sign-in, browsing, and syncing your place ---------- */
let odPending=null;
const cloud=(()=>{
  const CFG=window.EPUB_CONFIG||{},G='https://graph.microsoft.com/v1.0';
  const SCOPES=['User.Read','Files.Read','Files.ReadWrite.AppFolder'];
  const FILE='/me/drive/special/approot:/progress.json:/content';
  let app=null,acct=null,ready=null,timer=null,syncing=false,stack=[];
  const st=load('epubSync')||{};           // {dirty, at, err}
  let remote=load('epubCloud')||{books:{}}; // last copy of progress.json, so the library knows cloud books offline
  const gone=load('epubGone')||{};
  const keep=()=>save('epubSync',st);
  function init(){
    if(ready)return ready;
    return ready=(async()=>{
      if(!CFG.clientId||!window.msal)return null;
      try{
        app=new msal.PublicClientApplication({auth:{clientId:CFG.clientId,authority:'https://login.microsoftonline.com/common',redirectUri:location.origin+location.pathname},cache:{cacheLocation:'localStorage'}});
        await app.initialize();
        const r=await app.handleRedirectPromise().catch(e=>{console.warn(e);return null});
        acct=r?.account||app.getAllAccounts()[0]||null;
        if(r&&sessionStorage.getItem('odOpen')){sessionStorage.removeItem('odOpen');setTimeout(openPanel,0)}
        return app;
      }catch(e){console.warn(e);return null}
    })();
  }
  async function token(interactive){
    await init();if(!app)return null;
    if(!acct){if(interactive){sessionStorage.setItem('odOpen','1');await app.loginRedirect({scopes:SCOPES})}return null}
    try{return (await app.acquireTokenSilent({scopes:SCOPES,account:acct})).accessToken}
    catch(e){
      if(interactive&&navigator.onLine){sessionStorage.setItem('odOpen','1');await app.acquireTokenRedirect({scopes:SCOPES,account:acct})}
      return null;
    }
  }
  async function g(path,opt={},interactive){
    const t=await token(interactive);if(!t)throw new Error('signin');
    const r=await fetch(path.startsWith('http')?path:G+path,{...opt,headers:{Authorization:'Bearer '+t,...(opt.headers||{})}});
    if(!r.ok&&r.status!==404)throw new Error('OneDrive answered '+r.status);
    return r;
  }

  /* --- browsing --- */
  const om=t=>{$('#odMsg').textContent=t};
  function openPanel(){
    closeAll();$('#odPanel').classList.add('open');$('#shade').classList.add('open');
    if(!CFG.clientId){om('OneDrive is not set up yet. Add your app ID to config.js (see the setup guide).');$('#odSign').hidden=true;$('#odList').innerHTML='';return}
    if(!navigator.onLine){om('You are offline. Books you already opened are in your library.');return}
    list();
  }
  async function list(){
    await init();
    $('#odSign').hidden=!!acct;$('#odOut').hidden=!acct;$('#odUp').disabled=!stack.length;
    $('#odPath').textContent=['Files'].concat(stack.map(x=>x.name)).join(' / ');
    if(!acct){om('Sign in to see the books in your OneDrive.');$('#odList').innerHTML='';return}
    om('Loading…');
    try{
      const at=stack.length?'/me/drive/items/'+stack[stack.length-1].id+'/children':'/me/drive/root/children';
      let url=at+'?$select=id,name,folder,file,size,parentReference&$top=200',items=[];
      while(url){const j=await (await g(url,{},true)).json();items=items.concat(j.value||[]);url=j['@odata.nextLink']||null}
      const dirs=items.filter(i=>i.folder).sort((a,b)=>a.name.localeCompare(b.name));
      const books=items.filter(i=>i.file&&/\.epub$/i.test(i.name)).sort((a,b)=>a.name.localeCompare(b.name));
      om(dirs.length||books.length?(books.length?books.length+(books.length>1?' books':' book')+' here':'No books in this folder'):'This folder is empty');
      const fo='<svg class="ic" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
      const bk='<svg class="ic" viewBox="0 0 24 24"><path d="M12 6c-2-1.3-5-2-8-1.6v13c3-.4 6 .3 8 1.6 2-1.3 5-2 8-1.6v-13c-3-.4-6 .3-8 1.6Zm0 0v13"/></svg>';
      $('#odList').innerHTML=dirs.map(i=>'<button data-dir="'+esc(i.id)+'" data-name="'+esc(i.name)+'">'+fo+'<span>'+esc(i.name)+'</span><span class="sz">'+(i.folder.childCount??'')+'</span></button>').join('')+
        books.map(i=>'<button data-file="'+esc(i.id)+'" data-drive="'+esc(i.parentReference?.driveId||'')+'" data-name="'+esc(i.name)+'">'+bk+'<span>'+esc(i.name.replace(/\.epub$/i,''))+'</span><span class="sz">'+(i.size/1048576).toFixed(1)+' MB</span></button>').join('');
    }catch(e){if(e.message!=='signin')om('Could not list your files: '+e.message);else om('Sign in again to continue.')}
  }
  async function download(od,name){
    if(!navigator.onLine){$('#libMsg').textContent='You are offline. Connect to download this book from OneDrive.';om('You are offline.');return}
    om('Downloading '+(name||'book')+'…');busy('Connecting to OneDrive…');
    try{
      const base=(od.driveId?'/drives/'+od.driveId:'/me/drive')+'/items/'+od.id;
      const it=await (await g(base,{},true)).json();
      let buf;
      const u=it['@microsoft.graph.downloadUrl'];
      const r=u?await fetch(u):await g(base+'/content',{},true);
      if(!r.ok)throw new Error('download failed ('+r.status+')');
      const total=+r.headers.get('content-length')||it.size||0;
      if(r.body&&r.body.getReader){
        const rd=r.body.getReader(),parts=[];let got=0;
        for(;;){const {done,value}=await rd.read();if(done)break;parts.push(value);got+=value.length;busy('Downloading '+(name||'book')+'\n'+mb(got)+(total?' of '+mb(total):''),total?got/total:null)}
        const all=new Uint8Array(got);let o=0;for(const x of parts){all.set(x,o);o+=x.length}buf=all.buffer;
      }else buf=await r.arrayBuffer();
      if(!buf.byteLength)throw new Error('the file is empty');
      odPending={id:od.id,driveId:od.driveId||''};closeAll();$('#libMsg').textContent='';
      await openBook(buf,'file');
    }catch(e){const t=e.message==='signin'?'Sign in to OneDrive first.':'Could not download from OneDrive:\n'+e.message;om(t);fail(t,()=>download(od,name))}
  }

  /* --- syncing your place --- */
  function dirty(){st.dirty=true;keep();clearTimeout(timer);timer=setTimeout(sync,15000)}
  function localState(list){
    const books={};
    for(const r of list){const p=load(r.key);books[r.key]={title:r.title,author:r.author,opened:r.opened||0,od:r.od||null,pos:p||null,marks:load('epubMarks:'+r.key)||null}}
    for(const k in gone)books[k]={...(books[k]||{}),gone:gone[k]};
    return {v:1,last:{key:load('epubLastKey'),t:load('epubLastT')||0},books};
  }
  const tp=p=>p?.t||0;
  function merge(a,b){
    const out={v:1,last:tp(b.last)>tp(a.last)?b.last:a.last,books:{}};
    for(const k of new Set([...Object.keys(a.books||{}),...Object.keys(b.books||{})])){
      const x=a.books?.[k]||{},y=b.books?.[k]||{};
      out.books[k]={title:x.title||y.title,author:x.author??y.author,opened:Math.max(x.opened||0,y.opened||0),od:x.od||y.od||null,
        pos:tp(y.pos)>tp(x.pos)?y.pos:(x.pos||y.pos||null),marks:tp(y.marks)>tp(x.marks)?y.marks:(x.marks||y.marks||null),gone:Math.max(x.gone||0,y.gone||0)||undefined};
    }
    return out;
  }
  let first=true;
  async function sync(){
    if(syncing||!navigator.onLine)return status();
    await init();if(!acct)return status();
    syncing=true;status('Syncing…');
    try{
      const r=await g(FILE);const rem=r.status===404?{v:1,books:{}}:await r.json().catch(()=>({v:1,books:{}}));
      const list=await allBooks(),loc=localState(list),m=merge(loc,rem);
      let moved=false;
      for(const [k,b] of Object.entries(m.books)){
        if(b.pos&&tp(b.pos)>tp(load(k))){save(k,b.pos);if(book&&k===key)moved=true}
        if(b.marks&&tp(b.marks)>tp(load('epubMarks:'+k))){save('epubMarks:'+k,b.marks);if(book&&k===key){marks=b.marks;moved=true}}
        if(b.gone&&b.gone>(gone[k]||0)&&b.gone>b.opened){gone[k]=b.gone;if(list.some(x=>x.key===k)){await delBook(k);localStorage.removeItem(k)}}
      }
      save('epubGone',gone);
      const lastChanged=tp(m.last)>(load('epubLastT')||0);
      if(lastChanged){save('epubLastKey',m.last.key);save('epubLastT',m.last.t)}
      if(JSON.stringify(m)!==JSON.stringify(rem)){const w=await g(FILE,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(m)});if(!w.ok)throw new Error('save failed '+w.status)}
      remote=m;save('epubCloud',m);st.dirty=false;st.at=Date.now();st.err='';keep();
      if(moved){const p=load(key);await render(p.c<book.spine.length?p.c:0,p.f||0);$('#libMsg').textContent='';toast('Moved to where you stopped on your other device')}
      if(!book&&!$('#drop').classList.contains('hide'))showHome();
    }catch(e){st.err=e.message==='signin'?'Sign in to OneDrive to sync.':e.message;keep();console.warn(e)}
    syncing=false;first=false;status();
  }
  function status(t){
    const el=$('#syncSt');if(!el)return;
    if(!t&&CFG.clientId&&navigator.onLine&&!acct){el.innerHTML='<button class="linkbtn" id="sigBtn">Sign in to OneDrive</button> to sync your place, bookmarks and highlights across devices';$('#sigBtn').onclick=openPanel;return}
    el.textContent=t||(!CFG.clientId?'':!navigator.onLine?(st.dirty?'Offline · your place will sync when you are back online':'Offline'):
      st.err?'Sync problem: '+st.err:st.at?'Synced with OneDrive '+ago(st.at):'');
  }
  function only(have){
    return Object.entries(remote.books||{}).filter(([k,b])=>!have.has(k)&&b.od&&!(b.gone>b.opened)&&!gone[k])
      .map(([k,b])=>({key:k,title:b.title||'Untitled',author:b.author||'',opened:b.opened||0,n:b.pos?.n||1,cloud:true}));
  }
  $('#odList').addEventListener('click',e=>{
    const d=e.target.closest('[data-dir]');if(d){stack.push({id:d.dataset.dir,name:d.dataset.name});return list()}
    const f=e.target.closest('[data-file]');if(f)download({id:f.dataset.file,driveId:f.dataset.drive},f.dataset.name);
  });
  $('#odUp').addEventListener('click',()=>{stack.pop();list()});
  $('#odSign').addEventListener('click',()=>token(true).then(()=>list()));
  $('#odOut').addEventListener('click',async()=>{await init();if(app&&acct){const a=acct;acct=null;app.logoutRedirect({account:a,postLogoutRedirectUri:location.origin+location.pathname})}});
  $('#odClose').addEventListener('click',closeAll);
  $('#odBtn').addEventListener('click',openPanel);
  document.querySelectorAll('[data-od]').forEach(b=>b.addEventListener('click',openPanel));
  addEventListener('online',()=>{status();sync()});addEventListener('offline',()=>status());
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&st.dirty)sync();if(document.visibilityState==='visible')sync()});
  addEventListener('focus',()=>sync());
  setInterval(()=>{if(document.visibilityState==='visible')sync()},60000);
  async function pull(){
    await init();if(!acct||!navigator.onLine)return;
    busy('Checking OneDrive for your latest page…');
    await Promise.race([(async()=>{while(syncing)await new Promise(r=>setTimeout(r,150));await sync()})(),new Promise(r=>setTimeout(r,5000))]);
  }
  return {init,sync,pull,dirty,status,only,download,
    odOf:k=>remote.books?.[k]?.od||null,meta:k=>remote.books?.[k]||null,
    gone:k=>{gone[k]=Date.now();save('epubGone',gone);dirty()}};
})();

/* ---------- reading extras: bars, seek, time left, bookmarks, highlights, search ---------- */
let chapName=[],marks={t:0,bm:[],hl:[]},hit=null,sCache=null,seeking=false;
if(!(window.EPUB_CONFIG&&EPUB_CONFIG.clientId))document.body.classList.add('nocloud');
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
function saveMarks(){if(!key)return;marks.t=Date.now();save('epubMarks:'+key,marks);if(typeof cloud!=='undefined')cloud.dirty()}
let toastT=0;function toast(t){const el=$('#toast');el.textContent=t;el.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>el.hidden=true,2600)}

// tap the middle of the page to hide or show the bars
function toggleBars(){
  const on=document.body.classList.toggle('immersive');
  if(on&&!load('epubImmHint')){save('epubImmHint',1);toast('Tap the middle of the page to show the menu again')}
}

// time left in this chapter, from your own reading speed
const spd=load('epubSpeed')||{spp:45};let lastTurn=0;
function tick(){const now=Date.now(),dt=(now-lastTurn)/1000;lastTurn=now;if(dt>3&&dt<300){spd.spp=spd.spp*.85+dt*.15;save('epubSpeed',spd)}}
function leftText(){
  const left=pages-page-1;if(!left)return cur<book.spine.length-1?'Last page of chapter':'Last page';
  const m=Math.round(left*spd.spp/60);
  return m<1?'Under a minute left in chapter':m<60?m+' min left in chapter':Math.floor(m/60)+' h '+(m%60)+' min left in chapter';
}

// drag the bar to jump anywhere in the book
function seekTarget(v){const n=book.spine.length,x=v/1000*n,i=Math.min(n-1,Math.floor(x));return {i,f:Math.max(0,Math.min(.999,x-i))}}
$('#seek').addEventListener('input',e=>{if(!book)return;seeking=true;const {i}=seekTarget(+e.target.value);const tip=$('#seekTip');tip.hidden=false;tip.textContent=(chapName[i]||'Chapter '+(i+1))+' · '+Math.floor(e.target.value/10)+'%'});
$('#seek').addEventListener('change',async e=>{if(!book)return;$('#seekTip').hidden=true;const {i,f}=seekTarget(+e.target.value);seeking=false;await render(i,f)});

// contents: tabs, find a chapter, open at the current chapter
function tab(name){
  document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('on',b.dataset.tab===name));
  for(const t of ['toc','bm','hl'])$('#tab-'+t).hidden=t!==name;
  $('#tocH').textContent={toc:'Contents',bm:'Bookmarks',hl:'Highlights & notes'}[name];
  if(name==='bm')drawBm();if(name==='hl')drawHl();
  if(name==='toc')setTimeout(()=>$('#toc .on')?.scrollIntoView({block:'center'}),30);
}
document.querySelectorAll('.tabs button').forEach(b=>b.addEventListener('click',()=>tab(b.dataset.tab)));
$('#tocBtn').addEventListener('click',()=>setTimeout(()=>tab(document.querySelector('.tabs button.on')?.dataset.tab||'toc'),0));
$('#tocQ').addEventListener('input',()=>{
  const q=$('#tocQ').value.trim().toLowerCase(),num=/^\d+$/.test(q)?+q:0;
  $('#toc').querySelectorAll('button').forEach(b=>b.hidden=!!q&&!b.textContent.toLowerCase().includes(q));
  const g=$('#tocGo');g.hidden=!(num>=1&&num<=book.spine.length);if(!g.hidden){g.textContent='Go to chapter '+num+(chapName[num-1]?' · '+chapName[num-1]:'');g.dataset.i=num-1}
});
$('#tocGo').addEventListener('click',()=>{closeAll();render(+$('#tocGo').dataset.i,0)});

// bookmarks
function pageSnippet(){
  const w=$('#view').clientWidth,x0=page*(w+GAP);
  for(const el of $('#content').querySelectorAll('p,h1,h2,h3,h4,li,blockquote,div')){
    if(el.offsetLeft>=x0-2&&el.offsetLeft<x0+w&&el.textContent.trim())return el.textContent.trim().replace(/\s+/g,' ').slice(0,90);
  }
  return '';
}
function bmHere(){return marks.bm.find(b=>b.c===cur&&Math.min(pages-1,Math.round(b.f*pages))===page)}
function markBm(){const on=!!bmHere();$('#bmBtn').setAttribute('aria-pressed',on);$('#bmBtn').title=on?'Remove bookmark':'Bookmark this page'}
$('#bmBtn').addEventListener('click',()=>{
  if(!book)return;const b=bmHere();
  if(b){marks.bm=marks.bm.filter(x=>x!==b);toast('Bookmark removed')}
  else{marks.bm.push({id:uid(),c:cur,f:page/pages,name:chapName[cur]||'',snip:pageSnippet(),t:Date.now()});toast('Page bookmarked')}
  saveMarks();markBm();
});
function drawBm(){
  const l=marks.bm.slice().sort((a,b)=>a.c-b.c||a.f-b.f);
  $('#bmList').innerHTML=l.length?l.map(b=>'<div class="it"><button data-go-bm="'+b.id+'"><span>'+esc(b.name||'Chapter '+(b.c+1))+'</span>'+(b.snip?'<span class="q">'+esc(b.snip)+'</span>':'')+'<small>Chapter '+(b.c+1)+' · added '+ago(b.t)+'</small></button><button class="x" data-del-bm="'+b.id+'" aria-label="Delete bookmark">✕</button></div>').join(''):'<p class="empty">No bookmarks yet. Tap the bookmark button at the top while reading to add one.</p>';
}
$('#bmList').addEventListener('click',e=>{
  const g=e.target.closest('[data-go-bm]'),d=e.target.closest('[data-del-bm]');
  if(d){marks.bm=marks.bm.filter(b=>b.id!==d.dataset.delBm);saveMarks();drawBm();markBm();return}
  if(g){const b=marks.bm.find(x=>x.id===g.dataset.goBm);if(b){closeAll();render(b.c,b.f)}}
});

// highlights and notes
function wrapText(root,text,occ,cls,id,ci){
  const tw=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];let all='',nd;
  while(nd=tw.nextNode()){nodes.push([nd,all.length]);all+=nd.nodeValue}
  const hay=ci?all.toLowerCase():all,needle=ci?text.toLowerCase():text;
  let at=-1,from=0;for(let k=0;k<=occ;k++){at=hay.indexOf(needle,from);if(at<0)return false;from=at+1}
  const end=at+needle.length;let first=true;
  for(const [n0,st] of nodes){
    const en=st+n0.nodeValue.length;if(en<=at||st>=end)continue;
    const a=Math.max(at,st)-st,b=Math.min(end,en)-st;let t=n0;
    if(b<t.nodeValue.length)t.splitText(b);if(a>0)t=t.splitText(a);
    const m=document.createElement('mark');m.className=cls;m.dataset.hl=id;if(first){m.id=cls==='hit'?'hit-0':'hl-'+id;first=false}
    t.parentNode.insertBefore(m,t);m.appendChild(t);
  }
  return true;
}
function selInfo(){
  const sel=getSelection();if(!sel||sel.isCollapsed||!sel.rangeCount)return null;
  const r=sel.getRangeAt(0),c=$('#content');if(!c.contains(r.commonAncestorContainer))return null;
  const text=sel.toString().replace(/\s+$/,'').replace(/^\s+/,'');if(!text||text.length>2000)return null;
  const pre=document.createRange();pre.setStart(c,0);pre.setEnd(r.startContainer,r.startOffset);
  // count earlier copies of the same words in this chapter, so the right one is marked again later
  const occ=countBefore(pre.toString(),text);
  return {text,occ,rect:r.getBoundingClientRect()};
}
function countBefore(before,text){let k=0,from=0;while(true){const at=before.indexOf(text,from);if(at<0)return k;k++;from=at+1}}
function hidePop(){const p=document.querySelector('#selPop');if(p)p.hidden=true}
function showPop(){
  const s=selInfo();if(!s){hidePop();return}
  const p=$('#selPop'),a=$('#app').getBoundingClientRect();p.hidden=false;
  const pw=p.offsetWidth,ph=p.offsetHeight;
  let x=s.rect.left-a.left+s.rect.width/2-pw/2,y=s.rect.top-a.top-ph-10;
  if(y<8)y=s.rect.bottom-a.top+10;
  p.style.left=Math.max(8,Math.min(a.width-pw-8,x))+'px';p.style.top=Math.max(8,Math.min(a.height-ph-8,y))+'px';
}
let popT=0;
document.addEventListener('selectionchange',()=>{clearTimeout(popT);popT=setTimeout(()=>{if(book)showPop()},250)});
function addHl(color){
  const s=selInfo();if(!s)return null;
  const h={id:uid(),c:cur,text:s.text,occ:s.occ,color,note:'',t:Date.now()};
  marks.hl.push(h);saveMarks();getSelection().removeAllRanges();hidePop();
  const keep=page/pages;render(cur,keep);
  return h;
}
$('#selPop').addEventListener('mousedown',e=>e.preventDefault());
$('#selPop').addEventListener('click',e=>{
  const b=e.target.closest('[data-hc]');if(b){addHl(b.dataset.hc);toast('Highlighted');return}
  if(e.target.closest('#selNote')){const h=addHl('y');if(h)openNote(h.id)}
});
let noteId=null;
function openNote(id){const h=marks.hl.find(x=>x.id===id);if(!h)return;noteId=id;$('#noteQ').textContent=h.text;$('#noteT').value=h.note||'';$('#noteDlg').hidden=false;$('#noteT').focus()}
$('#noteCancel').addEventListener('click',()=>{$('#noteDlg').hidden=true});
$('#noteSave').addEventListener('click',()=>{const h=marks.hl.find(x=>x.id===noteId);if(h){h.note=$('#noteT').value.trim();h.t=Date.now();saveMarks();toast(h.note?'Note saved':'Saved')}$('#noteDlg').hidden=true;if(!$('#tab-hl').hidden)drawHl()});
$('#noteDel').addEventListener('click',()=>{marks.hl=marks.hl.filter(x=>x.id!==noteId);saveMarks();$('#noteDlg').hidden=true;if(book)render(cur,page/pages);if(!$('#tab-hl').hidden)drawHl();toast('Highlight deleted')});
$('#content').addEventListener('click',e=>{const m=e.target.closest('mark.hl');if(m&&getSelection().isCollapsed){e.stopPropagation();openNote(m.dataset.hl)}});
function drawHl(){
  const l=marks.hl.slice().sort((a,b)=>a.c-b.c||a.t-b.t);
  $('#hlList').innerHTML=l.length?l.map(h=>'<div class="it"><button data-go-hl="'+h.id+'"><span class="q '+(h.color||'y')+'">'+esc(h.text)+'</span>'+(h.note?'<span class="nt">'+esc(h.note)+'</span>':'')+'<small>'+esc(chapName[h.c]||'Chapter '+(h.c+1))+'</small></button><button class="x" data-note-hl="'+h.id+'" aria-label="Edit note">✎</button></div>').join(''):'<p class="empty">No highlights yet. Select some text while reading, then pick a colour or Note.</p>';
}
$('#hlList').addEventListener('click',e=>{
  const n=e.target.closest('[data-note-hl]');if(n){openNote(n.dataset.noteHl);return}
  const g=e.target.closest('[data-go-hl]');if(g){const h=marks.hl.find(x=>x.id===g.dataset.goHl);if(h){closeAll();render(h.c,0,'hl-'+h.id)}}
});

// search inside the book
let sRun=0;
async function chapterText(i){
  sCache=sCache||new Map();if(sCache.has(i))return sCache.get(i);
  const src=await text(book.spine[i]);let d=xml(src,'application/xhtml+xml');if(d.getElementsByTagName('parsererror').length)d=xml(src,'text/html');
  const body=d.body||tags(d,'body')[0];if(!body){sCache.set(i,'');return ''}
  body.querySelectorAll('script,style').forEach(n=>n.remove());
  const t=body.textContent||'';sCache.set(i,t);return t;
}
async function runSearch(q){
  const my=++sRun;q=q.trim();const out=$('#sRes'),msgEl=$('#sMsg');out.innerHTML='';
  if(q.length<2){msgEl.textContent='Type at least 2 letters.';return}
  const n=book.spine.length,ql=q.toLowerCase();let found=0,html='';
  for(let i=0;i<n;i++){
    if(my!==sRun)return;
    if(i%25===0){msgEl.textContent='Searching… '+Math.round(i/n*100)+'% · '+found+' found';if(html){out.insertAdjacentHTML('beforeend',html);html=''}await new Promise(r=>setTimeout(r))}
    let t;try{t=await chapterText(i)}catch(e){continue}
    const low=t.toLowerCase();let from=0,k=0,at;
    while((at=low.indexOf(ql,from))>=0){
      const a=Math.max(0,at-50),pre=t.slice(a,at).replace(/\s+/g,' '),mid=t.slice(at,at+q.length),post=t.slice(at+q.length,at+q.length+70).replace(/\s+/g,' ');
      html+='<div class="it"><button data-si="'+i+'" data-sk="'+k+'"><span>'+(a>0?'…':'')+esc(pre)+'<b>'+esc(mid)+'</b>'+esc(post)+'…</span><small>'+esc(chapName[i]||'Chapter '+(i+1))+'</small></button></div>';
      found++;k++;from=at+ql.length;if(found>=500)break;
    }
    if(found>=500)break;
  }
  if(html)out.insertAdjacentHTML('beforeend',html);
  msgEl.textContent=found?(found>=500?'Showing the first 500 matches':found+(found===1?' match':' matches')):'No matches for “'+q+'”.';
}
$('#srchBtn').addEventListener('click',()=>{if(!book)return;closeAll();$('#searchPanel').classList.add('open');$('#shade').classList.add('open');setTimeout(()=>$('#sQ').focus(),50)});
$('#sClose').addEventListener('click',closeAll);
$('#sForm').addEventListener('submit',e=>{e.preventDefault();runSearch($('#sQ').value)});
$('#sRes').addEventListener('click',e=>{const b=e.target.closest('[data-si]');if(!b)return;hit={i:+b.dataset.si,k:+b.dataset.sk,q:$('#sQ').value.trim()};closeAll();render(hit.i,0)});

// settings: line spacing and margins
document.querySelectorAll('[data-lh]').forEach(b=>b.addEventListener('click',()=>{prefs.lh=b.dataset.lh;applyPrefs()}));
document.querySelectorAll('[data-mg]').forEach(b=>b.addEventListener('click',()=>{prefs.mg=b.dataset.mg;applyPrefs()}));

// library search and sort
$('#libSort').value=load('epubSort')||'recent';
$('#libQ').addEventListener('input',()=>{clearTimeout(window.__lq);window.__lq=setTimeout(showHome,150)});
$('#libSort').addEventListener('change',()=>{save('epubSort',$('#libSort').value);showHome()});

// ---- floating window: drag, resize, minimize, maximize ----
const app=$('#app'),B=document.body,MINW=320,MINH=260;
let win=load('epubWin')||{};
function vw(){return innerWidth}function vh(){return innerHeight}
function fit(){
  if(!(win.w>0)){win.w=Math.round(Math.min(980,vw()*.82));win.h=Math.round(Math.min(820,vh()*.86))}
  win.w=Math.max(MINW,Math.min(win.w,vw()));win.h=Math.max(MINH,Math.min(win.h,vh()));
  if(win.x==null){win.x=(vw()-win.w)/2;win.y=(vh()-win.h)/2}
  win.x=Math.max(60-win.w,Math.min(win.x,vw()-60));win.y=Math.max(0,Math.min(win.y,vh()-40));
  Object.assign(app.style,{left:win.x+'px',top:win.y+'px',width:win.w+'px',height:win.h+'px'});
}
function setMode(m){
  if(m!=='min')win.mode=m;win.shown=m;
  const touch=matchMedia('(pointer: coarse)').matches;B.classList.toggle('narrow',touch||vw()<700);
  B.classList.toggle('max',m==='max'||(m==='float'&&(touch||vw()<700)));B.classList.toggle('min',m==='min');
  const mx=B.classList.contains('max');$('#wMax').title=$('#wMax').ariaLabel=mx?'Restore size':'Maximize';
  $('#wMax').innerHTML=mx?'<svg class="ic" viewBox="0 0 24 24"><rect x="5" y="8" width="11" height="11" rx="1.5"/><path d="M8 8V5h11v11h-3"/></svg>':'<svg class="ic" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="1.5"/></svg>';
  fit();save('epubWin',win);if(m==='min')$('#wRestore').focus();
}
$('#wMin').addEventListener('click',()=>{closeAll();setMode('min')});
$('#wMax').addEventListener('click',()=>setMode(B.classList.contains('max')&&vw()>=700?'float':'max'));
$('#wRestore').addEventListener('click',()=>setMode(win.mode==='max'?'max':'float'));
$('#wbar').addEventListener('dblclick',e=>{if(!e.target.closest('button'))$('#wMax').click()});
function drag(e,d){
  if(B.classList.contains('max')||e.button>0)return;
  e.preventDefault();const t=e.currentTarget;t.setPointerCapture(e.pointerId);B.classList.add('moving');
  B.style.cursor=getComputedStyle(t).cursor;
  const s={px:e.clientX,py:e.clientY,x:win.x,y:win.y,w:win.w,h:win.h};
  const mv=ev=>{
    const dx=ev.clientX-s.px,dy=ev.clientY-s.py;
    if(!d){win.x=s.x+dx;win.y=s.y+dy}
    else{
      if(d.includes('e'))win.w=Math.max(MINW,s.w+dx);
      if(d.includes('s'))win.h=Math.max(MINH,s.h+dy);
      if(d.includes('w')){win.w=Math.max(MINW,s.w-dx);win.x=s.x+s.w-win.w}
      if(d.includes('n')){win.h=Math.max(MINH,s.h-dy);win.y=s.y+s.h-win.h}
    }
    Object.assign(app.style,{left:win.x+'px',top:win.y+'px',width:win.w+'px',height:win.h+'px'});
  };
  const up=()=>{t.removeEventListener('pointermove',mv);t.removeEventListener('pointerup',up);t.removeEventListener('pointercancel',up);B.classList.remove('moving');B.style.cursor='';fit();save('epubWin',win)};
  t.addEventListener('pointermove',mv);t.addEventListener('pointerup',up);t.addEventListener('pointercancel',up);
}
$('#wbar').addEventListener('pointerdown',e=>{if(!e.target.closest('button'))drag(e)});
document.querySelectorAll('.rz').forEach(r=>r.addEventListener('pointerdown',e=>drag(e,r.dataset.d)));
addEventListener('resize',()=>{setMode(win.shown||'float')});
if(matchMedia('(display-mode: standalone)').matches||navigator.standalone){B.classList.add('pwa');win.shown=win.mode='max'}
setMode(win.shown||win.mode||'float');

applyPrefs();
(async()=>{
  busy('Loading your library…');
  const count=await idb().then(d=>new Promise(r=>{const q=d.transaction('books').objectStore('books').count();q.onsuccess=()=>r(q.result);q.onerror=()=>r(-1)})).catch(()=>-1);
  if(count===0){const old=await idbGet('b','last');if(old){msg('Opening your last book…');await openBook(old,'file');req('b','readwrite',o=>o.delete('last')).catch(()=>{});return}}
  await showHome();   // always start on the library; each book still reopens at its own page
  cloud.sync();
})();
if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('sw.js').catch(e=>console.warn(e));
}
