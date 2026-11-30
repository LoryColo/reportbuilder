// Copy deterrents for reports that are not public. None of this stops a determined viewer
// with developer tools; it makes copying awkward and makes leaks traceable to the account
// that opened the page (visible watermark, team drawn as images, invisible per-viewer marks).

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 32-bit FNV-1a, enough to tell viewers apart in a leaked text.
export function viewerMark(label) {
  let h = 0x811c9dc5;
  for (const ch of String(label)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

// Zero-width encoding of the mark: U+200D, then 32 bits as U+200B (0) / U+200C (1), then U+200D.
export function zeroWidth(mark) {
  let s = '‍';
  for (let i = 31; i >= 0; i--) s += (mark >>> i) & 1 ? '‌' : '​';
  return s + '‍';
}

export function decodeZeroWidth(text) {
  const m = /‍([​‌]{32})‍/.exec(text);
  if (!m) return null;
  let v = 0;
  for (const ch of m[1]) v = ((v << 1) | (ch === '‌' ? 1 : 0)) >>> 0;
  return v;
}

function watermarkSvg(label) {
  const t = esc(label);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="220"><text x="210" y="120" text-anchor="middle" transform="rotate(-24 210 110)" font-family="Arial,sans-serif" font-size="17" fill="#000" fill-opacity="0.11">${t}</text></svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}

const js = v => JSON.stringify(v).replace(/</g, '\\u003c');

// Script run inside the rendered report. Kept dependency-free and self-contained.
function guardScript(label, mark) {
  return `(function(){
var LABEL=${js(label)},ZW=${js(zeroWidth(mark))};
function stop(e){e.preventDefault();e.stopPropagation();return false}
['contextmenu','copy','cut','dragstart','selectstart','beforeprint'].forEach(function(t){document.addEventListener(t,stop,true)});
document.addEventListener('keydown',function(e){var k=(e.key||'').toLowerCase();if((e.ctrlKey||e.metaKey)&&['c','x','s','p','u','a'].indexOf(k)>=0)stop(e);if(k==='printscreen'){try{navigator.clipboard.writeText('')}catch(_){}}},true);
function markText(root){var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null),n,list=[];while((n=w.nextNode()))if(n.nodeValue.length>40&&!/^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName))list.push(n);
list.forEach(function(t){var i=t.nodeValue.indexOf(' ',12);if(i>0)t.nodeValue=t.nodeValue.slice(0,i)+ZW+t.nodeValue.slice(i)})}
function drawPre(pre){var cs=getComputedStyle(pre),text=pre.innerText.replace(/\\n$/,''),lines=text.split('\\n'),dpr=Math.max(2,window.devicePixelRatio||1);
var fs=parseFloat(cs.fontSize)||13,lh=Math.round(fs*1.45),pad=12,font=fs+'px '+(cs.fontFamily||'monospace');
var c=document.createElement('canvas'),x=c.getContext('2d');x.font=font;var w=0;lines.forEach(function(l){w=Math.max(w,x.measureText(l).width)});
var W=Math.ceil(w+pad*2),H=lines.length*lh+pad*2;c.width=W*dpr;c.height=H*dpr;c.style.width=W+'px';c.style.height=H+'px';c.style.maxWidth='none';c.setAttribute('aria-label','Team (image)');
x.scale(dpr,dpr);x.fillStyle=cs.backgroundColor&&cs.backgroundColor!=='rgba(0, 0, 0, 0)'?cs.backgroundColor:'#f6f8fa';x.fillRect(0,0,W,H);
x.font=font;x.fillStyle=cs.color||'#1b1b1f';x.textBaseline='top';lines.forEach(function(l,i){x.fillText(l,pad,pad+i*lh+(lh-fs)/2)});
x.save();x.globalAlpha=0.13;x.fillStyle='#000';x.font='bold 14px Arial,sans-serif';x.rotate(-0.42);for(var yy=-W;yy<H+W;yy+=90)for(var xx=-W;xx<W*2;xx+=330)x.fillText(LABEL,xx,yy);x.restore();
var box=document.createElement('div');box.style.overflowX='auto';box.style.margin=cs.margin;box.style.borderRadius=cs.borderRadius;box.appendChild(c);pre.replaceWith(box)}
function run(){document.querySelectorAll('pre').forEach(drawPre);markText(document.body);
document.querySelectorAll('img').forEach(function(i){i.draggable=false})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',run);else run();
})();`;
}

const GUARD_CSS = `*{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}
img,canvas{pointer-events:none;-webkit-user-drag:none}
@media print{html,body{display:none!important}}`;

// Returns the report HTML with deterrents and a watermark for `label` (who is viewing).
export function protect(html, label) {
  const mark = viewerMark(label);
  const head = `<style>${GUARD_CSS}
#wm-overlay{position:fixed;inset:0;pointer-events:none;z-index:2147483647;background-image:${watermarkSvg(label)};background-repeat:repeat}</style>`;
  const body = `<div id="wm-overlay" aria-hidden="true"></div><script>${guardScript(label, mark)}<\/script>`;
  let out = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `${head}</head>`) : head + html;
  out = /<\/body>/i.test(out) ? out.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${body}</body>`) : out + body;
  return out;
}
