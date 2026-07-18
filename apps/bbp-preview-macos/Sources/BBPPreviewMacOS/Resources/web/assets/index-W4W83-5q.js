(function(){var e=class extends Error{code;constructor(e,t,n){super(e,n),this.code=t,this.name=`BbpDecodeError`}},t=class extends e{constructor(e,t,n){super(`CBOR: ${e}`,t,n),this.name=`CborDecodeError`}},n=class extends e{constructor(e,t,n){super(`BBP container: ${e}`,t,n),this.name=`BbpContainerDecodeError`}},r=class extends e{constructor(e,t){super(`BBP: ${e}`,`TYPE_MISMATCH`,t),this.name=`BbpStructureError`}},i=0,a=1,o=2,s=3,c=4,ee=5,te=20*1024*1024,ne=1e4,re=64;function l(e,t){return u(e,t,4),e[t]*16777216+(e[t+1]<<16|e[t+2]<<8|e[t+3])}function u(e,n,r){if(n<0||r<0||n>e.length-r)throw new t(`unexpected end of input`,`TRUNCATED`)}function d(e,n,r=0){if(r>re)throw new t(`nesting exceeds practical depth limit`,`LENGTH_LIMIT`);if(n>=e.length)throw new t(`unexpected end of input`,`TRUNCATED`);let f=e[n],p=f>>5,m=f&31;if(n+=1,p===7){if(m===20)return[!1,n];if(m===21)return[!0,n];if(m===22||m===23)return[null,n];if(m===26)return u(e,n,4),[new DataView(e.buffer,e.byteOffset+n,4).getFloat32(0,!1),n+4];if(m===27)return u(e,n,8),[new DataView(e.buffer,e.byteOffset+n,8).getFloat64(0,!1),n+8];throw new t(`unsupported simple value ${m}`,`MALFORMED`)}let h;if(m<24)h=m;else if(m===24)u(e,n,1),h=e[n],n+=1;else if(m===25)u(e,n,2),h=e[n]<<8|e[n+1],n+=2;else if(m===26)u(e,n,4),h=l(e,n),n+=4;else if(m===27)u(e,n,8),h=l(e,n)*4294967296+l(e,n+4),n+=8;else throw new t(`unsupported additional-info ${m}`,`MALFORMED`);if(m===24&&h<24||m===25&&h<=255||m===26&&h<=65535||m===27&&h<=4294967295)throw new t(`argument does not use its shortest head`,`NON_CANONICAL`);if(!Number.isSafeInteger(h))throw new t(`integer or length exceeds safe-integer range`,`UNSAFE_INTEGER`);if((p===o||p===s)&&h>te)throw new t(`byte or text string exceeds practical length limit`,`LENGTH_LIMIT`);if((p===c||p===ee)&&h>ne)throw new t(`collection exceeds practical item limit`,`LENGTH_LIMIT`);switch(p){case i:return[h,n];case a:if(h===2**53-1)throw new t(`negative integer exceeds safe-integer range`,`UNSAFE_INTEGER`);return[-1-h,n];case o:{let r=n+h;if(r>e.length)throw new t(`byte string overruns input`,`TRUNCATED`);return[e.slice(n,r),r]}case s:{let r=n+h;if(r>e.length)throw new t(`text string overruns input`,`TRUNCATED`);try{return[new TextDecoder(`utf-8`,{fatal:!0}).decode(e.slice(n,r)),r]}catch(e){throw new t(`invalid UTF-8 text string`,`MALFORMED`,{cause:e})}}case c:{let t=[];for(let i=0;i<h;i++){let[i,a]=d(e,n,r+1);t.push(i),n=a}return[t,n]}case ee:{let i={};for(let a=0;a<h;a++){let[a,o]=d(e,n,r+1);if(typeof a!=`string`)throw new t(`non-string map key`,`TYPE_MISMATCH`);if(Object.hasOwn(i,a))throw new t(`duplicate map key ${JSON.stringify(a)}`,`DUPLICATE_KEY`);let[s,c]=d(e,o,r+1);Object.defineProperty(i,a,{value:s,enumerable:!0,writable:!0,configurable:!0}),n=c}return[i,n]}default:throw new t(`unsupported major type ${p}`,`MALFORMED`)}}function f(e){try{if(e.length>te)throw new t(`input exceeds practical length limit`,`LENGTH_LIMIT`);let[n,r]=d(e,0);if(r!==e.length)throw new t(`trailing bytes after value`,`MALFORMED`);return n}catch(e){throw e instanceof t?e:new t(`decode failed`,e instanceof RangeError?`TRUNCATED`:`MALFORMED`,{cause:e})}}var p=new TextEncoder,m=new Uint8Array([98,98,112,45,66,66,80,49,156,29,78,122,165,51,0,1]),h=`JUMB`,g=32*1024*1024;function _(e,t,r){if(t<0||r<0||t>e.length-r)throw new n(`unexpected end of fixed-width field`,`TRUNCATED`)}function v(e,t){return _(e,t,4),e[t]*16777216+(e[t+1]<<16|e[t+2]<<8|e[t+3])}function ie(e,t){return _(e,t,4),(e[t]|e[t+1]<<8|e[t+2]<<16)+e[t+3]*16777216}function ae(e,t,n){e[t]=n&255,e[t+1]=n>>>8&255,e[t+2]=n>>>16&255,e[t+3]=Math.floor(n/16777216)&255}function y(e,t){return _(e,t,4),String.fromCharCode(e[t],e[t+1],e[t+2],e[t+3])}function b(e){let t=0;for(let n of e)t+=n.length;let n=new Uint8Array(t),r=0;for(let t of e)n.set(t,r),r+=t.length;return n}function x(e,t){if(e.length!==t.length)return!1;for(let n=0;n<e.length;n++)if(e[n]!==t[n])return!1;return!0}function oe(e){if(e.length<12||e.length>g||y(e,0)!==`RIFF`||y(e,8)!==`WEBP`)return null;let t=8+ie(e,4);if(t!==e.length)return null;let n=[],r=12;for(;r+8<=t;){let i=y(e,r),a=ie(e,r+4),o=r+8;if(o+a>t)return null;n.push({fourCC:i,payloadStart:o,payloadLen:a}),r=o+a+(a&1)}return r===t?n:null}function se(e,t){let n=t.length&1,r=new Uint8Array(8+t.length+n);return r.set(p.encode(e),0),ae(r,4,t.length),r.set(t,8),r}function ce(e){let t=e.map(e=>se(e.fourCC,e.payload)),n=4;for(let e of t)n+=e.length;let r=new Uint8Array(8+n);r.set(p.encode(`RIFF`),0),ae(r,4,n),r.set(p.encode(`WEBP`),8);let i=12;for(let e of t)r.set(e,i),i+=e.length;return r}function le(e,t){if(t+8>e.length)return null;let n=v(e,t);return n<8||t+n>e.length?null:{type:y(e,t+4),content:e.slice(t+8,t+n),end:t+n}}function S(e){let t=le(e,0);if(!t||t.type!==`jumb`)return null;let n=!1,r=null,i=0;for(;i+8<=t.content.length;){let e=le(t.content,i);if(!e)break;e.type===`jumd`?n=e.content.length>=16&&x(e.content.slice(0,16),m):e.type===`cbor`&&(r=e.content),i=e.end}return n?r:null}function C(e,t){return _(e,t,2),e[t]<<8|e[t+1]}function ue(e,t,n){e[t]=n>>>24&255,e[t+1]=n>>>16&255,e[t+2]=n>>>8&255,e[t+3]=n&255}var w=Uint8Array.from([137,80,78,71,13,10,26,10]),T=`bBPj`;function E(e){if(e.length<w.length||!x(e.slice(0,8),w))return null;let t=[],n=w.length,r=!1;for(;n+12<=e.length;){let i=v(e,n),a=n+8,o=a+i,s=o+4;if(i>g||o>e.length-4||s>e.length)return null;let c={type:y(e,n+4),start:n,dataStart:a,dataEnd:o,end:s};if(t.push(c),n=s,c.type===`IEND`){r=!0;break}}return r&&n===e.length?t:null}function de(e){let t=4294967295;for(let n of e){t^=n;for(let e=0;e<8;e++)t=t&1?t>>>1^3988292384:t>>>1}return(t^4294967295)>>>0}function fe(e,t){let n=p.encode(e),r=b([n,t]),i=new Uint8Array(12+t.length);return ue(i,0,t.length),i.set(n,4),i.set(t,8),ue(i,8+t.length,de(r)),i}function pe(e){return e===1||e>=208&&e<=217}function D(e){if(e.length<2||e[0]!==255||e[1]!==216)return null;let t=[],n=2;for(;n<e.length;){if(e[n]!==255)return null;let r=n;for(;n<e.length&&e[n]===255;)n++;if(n>=e.length)return null;let i=e[n++];if(i===218||i===217)return{segments:t};if(pe(i)){t.push({start:r,end:n,marker:i,payloadStart:n,payloadEnd:n});continue}if(n+2>e.length)return null;let a=C(e,n);if(a<2||n+a>e.length)return null;let o=n+2,s=n+a;if(t.push({start:r,end:s,marker:i,payloadStart:o,payloadEnd:s}),n=s,i===218)return{segments:t}}return null}var me=p.encode(`BBPJ`),he=9;function ge(e,t){if(t.marker!==235)return null;let n=e.slice(t.payloadStart,t.payloadEnd);return n.length<he||!x(n.slice(0,4),me)||n[4]!==1?null:{sequence:C(n,5),count:C(n,7),data:n.slice(he)}}function _e(e,t){let n=[],r=[],i=null;for(let a of t.segments){if(a.marker!==235)continue;let t=e.slice(a.payloadStart,a.payloadEnd);if(S(t))return{superbox:t,segments:[a]};let o=ge(e,a);!o||o.count===0||o.sequence>=o.count||(i===null&&(i=o.count),o.count===i&&(n[o.sequence]=o,r.push(a)))}if(i===null||n.length!==i)return null;let a=Array.from({length:i},(e,t)=>n[t]);return a.some(e=>e==null)?null:{superbox:b(a.map(e=>e.data)),segments:r}}var ve=new Set([`heic`,`heix`,`hevc`,`hevx`,`mif1`,`msf1`]);function ye(e,t){_(e,t,8);let n=v(e,t),r=v(e,t+4),i=n*4294967296+r;return Number.isSafeInteger(i)?i:null}function be(e,t){if(t.type!==`ftyp`||t.contentEnd-t.contentStart<8)return!1;if(ve.has(y(e,t.contentStart)))return!0;for(let n=t.contentStart+8;n+4<=t.contentEnd;n+=4)if(ve.has(y(e,n)))return!0;return!1}function O(e){if(e.length<16||e.length>g)return null;let t=[],n=0;for(;n+8<=e.length;){let r=n,i=v(e,n),a=y(e,n+4),o=8,s;if(i===1){if(n+16>e.length)return null;let t=ye(e,n+8);if(t===null||t<16)return null;o=16,s=n+t}else if(i===0)s=e.length;else{if(i<8)return null;s=n+i}if(s>e.length||s<=n)return null;if(t.push({type:a,start:r,end:s,contentStart:n+o,contentEnd:s}),n=s,i===0)break}return n===e.length&&t.length>0&&be(e,t[0])?{boxes:t}:null}function xe(e,t){for(let n of t.boxes){if(n.type===`uuid`&&n.contentEnd-n.contentStart>=16){let t=e.slice(n.contentStart,n.contentStart+16),r=e.slice(n.contentStart+16,n.contentEnd);if(x(t,m)&&S(r))return{superbox:r,box:n}}if(n.type===`jumb`){let t=e.slice(n.start,n.end);if(S(t))return{superbox:t,box:n}}}return null}function k(e){return oe(e)?`webp`:D(e)?`jpeg`:E(e)?`png`:O(e)?`heif`:null}function Se(e){let t=k(e);if(t===`webp`){let t=oe(e);for(let n of t){if(n.fourCC!==h)continue;let t=S(e.slice(n.payloadStart,n.payloadStart+n.payloadLen));if(t)return t}}if(t===`jpeg`){let t=_e(e,D(e));return t?S(t.superbox):null}if(t===`png`)for(let t of E(e)){if(t.type!==T)continue;let n=S(e.slice(t.dataStart,t.dataEnd));if(n)return n}if(t===`heif`){let t=xe(e,O(e));return t?S(t.superbox):null}return null}function Ce(e){let t=k(e);if(t===`webp`)return ce(oe(e).filter(t=>t.fourCC===h?S(e.slice(t.payloadStart,t.payloadStart+t.payloadLen))===null:!0).map(t=>({fourCC:t.fourCC,payload:e.slice(t.payloadStart,t.payloadStart+t.payloadLen)})));if(t===`jpeg`){let t=_e(e,D(e));if(!t)return e.slice();let n=new Set(t.segments.map(e=>e.start)),r=[],i=0;for(let a of t.segments)n.has(a.start)&&(r.push(e.slice(i,a.start)),i=a.end);return r.push(e.slice(i)),b(r)}if(t===`png`){let t=E(e);if(!t.some(t=>t.type===T&&S(e.slice(t.dataStart,t.dataEnd))!==null)||!t.find(e=>e.type===`IEND`))return e.slice();let n=t.filter(t=>t.type!==T||S(e.slice(t.dataStart,t.dataEnd))===null);return b([e.slice(0,8),...n.map(t=>fe(t.type,e.slice(t.dataStart,t.dataEnd)))])}if(t===`heif`){let t=xe(e,O(e));if(!t)return e.slice();let n=t.box;return b([e.slice(0,n.start),e.slice(n.end)])}return e.slice()}var we=function(e,t,n){let r=Promise.resolve();function i(e){let t=new Event(`vite:preloadError`,{cancelable:!0});if(t.payload=e,window.dispatchEvent(t),!t.defaultPrevented)throw e}return r.then(t=>{for(let e of t||[])e.status===`rejected`&&i(e.reason);return e().catch(i)})};function Te(e,t){let n=N(e,L.__wbindgen_malloc),r=I,i=N(t,L.__wbindgen_malloc),a=I,o=L.bbp_decrypt_content(n,r,i,a);if(o[3])throw je(o[2]);var s=A(o[0],o[1]).slice();return L.__wbindgen_free(o[0],o[1]*1,1),s}function Ee(e,t){let n=N(e,L.__wbindgen_malloc),r=I,i=N(t,L.__wbindgen_malloc),a=I,o=L.bbp_decrypt_wrap(n,r,i,a);if(o[3])throw je(o[2]);var s=A(o[0],o[1]).slice();return L.__wbindgen_free(o[0],o[1]*1,1),s}function De(){return{__proto__:null,"./bbp_crypto_bg.js":{__proto__:null,__wbg___wbindgen_throw_344f42d3211c4765:function(e,t){throw Error(ke(e,t))},__wbg_getRandomValues_cc7f052a444bb2ce:function(){return Ae(function(e,t){globalThis.crypto.getRandomValues(A(e,t))},arguments)},__wbindgen_cast_0000000000000001:function(e,t){return ke(e,t)},__wbindgen_init_externref_table:function(){let e=L.__wbindgen_externrefs,t=e.grow(4);e.set(0,void 0),e.set(t+0,void 0),e.set(t+1,null),e.set(t+2,!0),e.set(t+3,!1)}}}}function Oe(e){let t=L.__externref_table_alloc();return L.__wbindgen_externrefs.set(t,e),t}function A(e,t){return e>>>=0,M().subarray(e/1,e/1+t)}function ke(e,t){return Ne(e>>>0,t)}var j=null;function M(){return(j===null||j.byteLength===0)&&(j=new Uint8Array(L.memory.buffer)),j}function Ae(e,t){try{return e.apply(this,t)}catch(e){let t=Oe(e);L.__wbindgen_exn_store(t)}}function N(e,t){let n=t(e.length*1,1)>>>0;return M().set(e,n/1),I=e.length,n}function je(e){let t=L.__wbindgen_externrefs.get(e);return L.__externref_table_dealloc(e),t}var P=new TextDecoder(`utf-8`,{ignoreBOM:!0,fatal:!0});P.decode();var Me=2146435072,F=0;function Ne(e,t){return F+=t,F>=Me&&(P=new TextDecoder(`utf-8`,{ignoreBOM:!0,fatal:!0}),P.decode(),F=t),P.decode(M().subarray(e,e+t))}var I=0,L;function Pe(e,t){return L=e.exports,j=null,L.__wbindgen_start(),L}async function Fe(e,t){if(typeof Response==`function`&&e instanceof Response){if(typeof WebAssembly.instantiateStreaming==`function`)try{return await WebAssembly.instantiateStreaming(e,t)}catch(t){if(e.ok&&n(e.type)&&e.headers.get(`Content-Type`)!==`application/wasm`)console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n",t);else throw t}let r=await e.arrayBuffer();return await WebAssembly.instantiate(r,t)}else{let n=await WebAssembly.instantiate(e,t);return n instanceof WebAssembly.Instance?{instance:n,module:e}:n}function n(e){switch(e){case`basic`:case`cors`:case`default`:return!0}return!1}}async function Ie(e){if(L!==void 0)return L;e!==void 0&&(Object.getPrototypeOf(e)===Object.prototype?{module_or_path:e}=e:console.warn(`using deprecated parameters for the initialization function; pass a single object instead`)),e===void 0&&(e=new URL(`bbp_crypto_bg.wasm`,``+{}.url));let t=De();(typeof e==`string`||typeof Request==`function`&&e instanceof Request||typeof URL==`function`&&e instanceof URL)&&(e=fetch(e));let{instance:n,module:r}=await Fe(await e,t);return Pe(n,r)}var Le=new URL(``+new URL(`bbp_crypto_bg-DnuG33Mp.wasm`,document.currentScript&&document.currentScript.tagName.toUpperCase()===`SCRIPT`&&document.currentScript.src||document.baseURI).href,``+{}.url),Re=globalThis.process?.versions?.node?(async()=>{let{readFile:e}=await we(async()=>{let{readFile:e}=await import(`node:fs/promises`);return{readFile:e}},void 0,{}.url);await Ie(await e(Le))})():Ie(Le).then(()=>void 0);async function ze(e,t){return await Re,Te(e,t)}async function Be(e,t){return await Re,Ee(e,t)}var Ve=32;async function He(e,t){return ze(e,t)}async function Ue(e,t,n){if(n===void 0)return Be(e,t);let r=await Be(t,n);try{return await ze(e,r)}finally{r.fill(0)}}function We(e){if(e.length<2)throw Error(`An intersection requires at least two key shares`);let t=new Uint8Array(Ve);for(let n of e){if(n.byteLength!==Ve)throw Error(`Intersection share must be exactly 32 bytes`);for(let e=0;e<t.length;e++)t[e]^=n[e]}return t}function R(e){if(typeof e!=`object`||!e||e instanceof Uint8Array||Array.isArray(e))throw new r(`expected a CBOR map`);return e}function z(e){if(!Array.isArray(e))throw new r(`expected a CBOR array`);return e}function B(e){if(!(e instanceof Uint8Array))throw new r(`expected a CBOR byte string`);return e}function V(e){if(typeof e!=`number`||!Number.isFinite(e))throw new r(`expected a finite CBOR number`);return e}function Ge(e){if(typeof e!=`string`)throw new r(`expected a CBOR text string`);return e}function Ke(e){let t=R(f(e)),n=R(t.bbox),r={bbox:{x:V(n.x),y:V(n.y),width:V(n.width),height:V(n.height)},epoch:V(t.epoch),pixels:B(t.pixels)};return t.landmarks!==void 0&&(r.landmarks=B(t.landmarks)),r}function qe(e,t){let n=R(f(e)),i=R(n.bbox),a=z(n.epochs).map(V);if(a.length<2||a.length!==t)throw new r(`intersection epoch count must match its wraps`);return{bbox:{x:V(i.x),y:V(i.y),width:V(i.width),height:V(i.height)},epochs:a,pixels:B(n.pixels)}}async function Je(e,t){for(let n of t)try{return await Ue(e,n)}catch{}return null}async function Ye(e,t,n){for(let r of t)for(let t of n)try{return await Ue(e,r,t)}catch{}return null}async function Xe(e,t,n){if(t.length<2)return null;let r=[];for(let e of t){let t=await Je(e,n);if(!t){for(let e of r)e.fill(0);return null}r.push(t)}let i=We(r);try{return await He(e,i)}finally{i.fill(0);for(let e of r)e.fill(0)}}function H(e){return Se(e)!==null}async function Ze(e,t){let n=Se(e);if(!n)throw new r(`not a BBP container (no JUMBF box)`);let i=R(f(n)),a=V(i.v),o=z(i.entities),s=[],c=[];for(let e of o){let n=R(e),r=Ge(n.kind),i=B(n.body),a=z(n.wraps).map(B);if(r===`region`){let e=await Ye(i,a,t);e&&s.push({kind:r,...Ke(e)})}else if(r===`intersection`){let e=await Xe(i,a,t);e&&c.push({kind:r,...qe(e,a.length)})}}return{format:`bbp`,version:a,baseImageBytes:Ce(e),regions:s,intersections:c}}async function Qe(t,n){try{return await Ze(t,n)}catch(t){throw t instanceof e?t:new r(`container decode failed`,{cause:t})}}var $e=[],et=new Set;function U(e){if(typeof e==`string`)return e;if(e instanceof Uint8Array)return new Uint8Array(e);if(e instanceof ArrayBuffer)return e.slice(0);throw TypeError(`Private keys must be strings, Uint8Arrays, or ArrayBuffers`)}function tt(){return $e.map(U)}function nt(e){return et.add(e),()=>et.delete(e)}var W=32;function rt(e){let t=e.trim().replace(/\s+/g,``),n=t.replace(/^0x/i,``);if(RegExp(`^[0-9a-f]{${W*2}}$`,`i`).test(n)){let e=new Uint8Array(W);for(let t=0;t<e.length;t++)e[t]=Number.parseInt(n.slice(t*2,t*2+2),16);return e}let r=t.replace(/-/g,`+`).replace(/_/g,`/`);if(!/^[A-Za-z0-9+/]*={0,2}$/.test(r))throw Error(`Private key must be 64 hex characters or base64`);try{let e=r.padEnd(Math.ceil(r.length/4)*4,`=`),t=Uint8Array.from(atob(e),e=>e.charCodeAt(0));if(t.length!==W)throw Error(`wrong length`);return t}catch{throw Error(`Private key must decode to exactly 32 bytes`)}}function it(e){if(typeof e==`string`)return rt(e);if(e instanceof Uint8Array){if(e.byteLength!==W)throw Error(`Private key must be exactly 32 bytes`);return new Uint8Array(e)}if(e instanceof ArrayBuffer){if(e.byteLength!==W)throw Error(`Private key must be exactly 32 bytes`);return new Uint8Array(e.slice(0))}throw TypeError(`Private keys must be strings, Uint8Arrays, or ArrayBuffers`)}function at(e){if(!e?.trim())return[];let t;try{t=JSON.parse(e)}catch{throw Error(`private-keys must be a JSON array of encoded private keys`)}if(!Array.isArray(t)||t.some(e=>typeof e!=`string`))throw Error(`private-keys must be a JSON array of encoded private keys`);return t}async function ot(e){if(e instanceof Uint8Array)return new Uint8Array(e);if(e instanceof ArrayBuffer)return new Uint8Array(e.slice(0));if(e instanceof Blob)return new Uint8Array(await e.arrayBuffer());let t=await fetch(e instanceof URL?e.href:e);if(!t.ok)throw Error(`Could not load BBP image (${t.status})`);return new Uint8Array(await t.arrayBuffer())}function st(e){switch(k(e)){case`jpeg`:return`image/jpeg`;case`png`:return`image/png`;case`webp`:return`image/webp`;case`heif`:return`image/heif`;default:return`application/octet-stream`}}async function G(e){let t=new Blob([e],{type:st(e)});if(`createImageBitmap`in globalThis){let e=await createImageBitmap(t);return{source:e,width:e.width,height:e.height,close:()=>e.close()}}let n=URL.createObjectURL(t);try{let e=new Image;return e.src=n,await e.decode(),{source:e,width:e.naturalWidth,height:e.naturalHeight,close:()=>{}}}finally{URL.revokeObjectURL(n)}}var ct=`
	:host {
		display: block;
		color: var(--ink, #111111);
		font-family: var(--font-sans, ui-sans-serif, system-ui, sans-serif);
		font-optical-sizing: auto;
	}

	.viewer {
		display: grid;
		gap: 12px;
		padding: 12px;
		background: var(--paper2, #f4f4f4);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 12px;
	}

	.stage {
		display: grid;
		gap: 12px;
	}

	.panel {
		display: grid;
		gap: 8px;
		padding: 8px;
		background: var(--paper, #ffffff);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
	}

	.label,
	.status {
		font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
		font-size: 11px;
		text-transform: uppercase;
	}

	.label {
		color: var(--ink3, #8a8a8a);
	}

	canvas {
		display: block;
		width: 100%;
		height: auto;
		background: var(--paper3, #eaeaea);
		border-radius: 6px;
	}

	.empty {
		margin: 0;
		padding: 24px 16px;
		background: var(--paper, #ffffff);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
		color: var(--ink2, #444444);
		font-size: 14px;
	}

	.status {
		margin: 0;
		padding: 10px 12px;
		background: var(--paper, #ffffff);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
		color: var(--ink2, #444444);
		text-transform: none;
	}

	.status[data-kind="success"] { color: var(--ink, #111111); }
	.status[data-kind="error"] {
		border-color: var(--danger-border, #fecaca);
		background: var(--danger-bg, #fef2f2);
		color: var(--danger, #dc2626);
	}

	.comparison { display: none; }

	:host([compare]) .stage {
		position: relative;
		isolation: isolate;
		display: grid;
		overflow: hidden;
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
		background: var(--paper3, #eaeaea);
	}

	:host([compare]) .panel {
		grid-area: 1 / 1;
		gap: 0;
		padding: 0;
		overflow: hidden;
		border: 0;
		border-radius: 0;
	}

	:host([compare]) .panel:first-of-type {
		z-index: 2;
		clip-path: inset(0 calc(100% - var(--bbp-reveal-position, 50%)) 0 0);
	}

	:host([compare]) .panel:last-of-type { z-index: 1; }
	:host([compare]) .panel .label { display: none; }
	:host([compare]) canvas { border-radius: 0; }

	:host([compare]) .comparison {
		position: relative;
		z-index: 3;
		display: block;
		grid-area: 1 / 1;
		pointer-events: none;
	}

	.comparison-label {
		position: absolute;
		top: 10px;
		z-index: 1;
		padding: 4px 7px;
		border-radius: 4px;
		background: rgb(17 17 17 / 78%);
		color: #ffffff;
		font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
		font-size: 10px;
		text-transform: uppercase;
	}

	.comparison-label:first-of-type { left: 10px; }
	.comparison-label:nth-of-type(2) { right: 10px; }

	.comparison-handle {
		position: absolute;
		top: 0;
		bottom: 0;
		left: var(--bbp-reveal-position, 50%);
		width: 2px;
		transform: translateX(-1px);
		background: #ffffff;
		box-shadow: 0 0 0 1px rgb(17 17 17 / 35%);
	}

	.comparison-grip {
		position: absolute;
		top: 50%;
		left: 50%;
		display: grid;
		width: 36px;
		height: 36px;
		place-items: center;
		transform: translate(-50%, -50%);
		border: 2px solid #ffffff;
		border-radius: 999px;
		background: var(--ink, #111111);
		color: #ffffff;
		font: 16px/1 var(--font-sans, ui-sans-serif, system-ui, sans-serif);
		box-shadow: 0 2px 10px rgb(17 17 17 / 30%);
	}

	.comparison input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: ew-resize;
		pointer-events: auto;
	}

	.comparison:focus-within .comparison-grip {
		outline: 3px solid var(--ink, #111111);
		outline-offset: 3px;
	}

	:host([mask-only]:not([compare])) .panel:first-of-type { display: none; }
	:host([reveal-only]:not([compare])) .panel:last-of-type { display: none; }
`,lt=class extends HTMLElement{static observedAttributes=[`src`,`private-keys`,`mask-only`];sourceValue=null;privateKeyValues=[];privateKeyAttributeValues=[];privateKeysOrigin=`shared`;privateKeyAttributeError=null;unsubscribeSharedPrivateKeys=null;renderGeneration=0;availableCanvas;baseCanvas;comparisonRange;emptyMessage;statusNode;constructor(){super();let e=this.attachShadow({mode:`open`});e.innerHTML=`
			<style>${ct}</style>
			<div class="viewer" role="group" aria-label="BBP image previews">
				<p class="empty">Choose a BBP image to begin.</p>
				<div class="stage">
					<div class="panel">
						<div class="label">With available keys</div>
						<canvas aria-label="BBP image preview with available keys"></canvas>
					</div>
					<div class="panel">
						<div class="label">Undeciphered image</div>
						<canvas aria-label="Undeciphered BBP image"></canvas>
					</div>
					<div class="comparison">
						<span class="comparison-label" aria-hidden="true">Decrypted</span>
						<span class="comparison-label" aria-hidden="true">Safe base</span>
						<span class="comparison-handle" aria-hidden="true"><span class="comparison-grip">↔</span></span>
						<input type="range" min="0" max="100" value="50" aria-label="Reveal decrypted image" aria-valuetext="50% decrypted" />
					</div>
				</div>
				<p class="status" role="status" aria-live="polite">Choose a BBP image to begin.</p>
			</div>
		`,this.availableCanvas=e.querySelectorAll(`canvas`)[0],this.baseCanvas=e.querySelectorAll(`canvas`)[1],this.comparisonRange=e.querySelector(`.comparison input`),this.emptyMessage=e.querySelector(`.empty`),this.statusNode=e.querySelector(`.status`),this.comparisonRange.addEventListener(`input`,()=>{let e=Number(this.comparisonRange.value);this.style.setProperty(`--bbp-reveal-position`,`${e}%`),this.comparisonRange.setAttribute(`aria-valuetext`,`${e}% decrypted`)})}connectedCallback(){this.unsubscribeSharedPrivateKeys??=nt(()=>{this.privateKeysOrigin===`shared`&&this.requestRender()}),this.requestRender()}disconnectedCallback(){this.unsubscribeSharedPrivateKeys?.(),this.unsubscribeSharedPrivateKeys=null}attributeChangedCallback(e,t,n){if(e===`src`&&(this.sourceValue=n||null),e===`private-keys`)if(n===null)this.privateKeyAttributeValues=[],this.privateKeyAttributeError=null,this.privateKeysOrigin=`shared`;else{try{this.privateKeyAttributeValues=at(n),this.privateKeyAttributeError=null}catch(e){this.privateKeyAttributeValues=[],this.privateKeyAttributeError=e instanceof Error?e:Error(`Invalid private-keys attribute`)}this.privateKeysOrigin=`attribute`}this.requestRender()}get src(){return this.sourceValue}set src(e){this.sourceValue=e,this.requestRender()}get source(){return this.src}set source(e){this.src=e}get privateKeys(){return this.privateKeysOrigin===`shared`?tt():(this.privateKeysOrigin===`property`?this.privateKeyValues:this.privateKeyAttributeValues).map(U)}set privateKeys(e){for(let e of this.privateKeyValues)e instanceof Uint8Array&&e.fill(0),e instanceof ArrayBuffer&&new Uint8Array(e).fill(0);this.privateKeyValues=e.map(U),this.privateKeysOrigin=`property`,this.requestRender()}clearKeys(){this.privateKeys=[]}useSharedPrivateKeys(){for(let e of this.privateKeyValues)e instanceof Uint8Array&&e.fill(0),e instanceof ArrayBuffer&&new Uint8Array(e).fill(0);this.privateKeyValues=[],this.privateKeyAttributeValues=[],this.privateKeyAttributeError=null,this.privateKeysOrigin=`shared`,this.removeAttribute(`private-keys`),this.requestRender()}requestRender(){this.isConnected&&this.render()}setStatus(e,t){this.statusNode.textContent=e,this.statusNode.dataset.kind=t}clearCanvases(){this.availableCanvas.width=0,this.availableCanvas.height=0,this.baseCanvas.width=0,this.baseCanvas.height=0,this.emptyMessage.hidden=!1}async render(){let e=++this.renderGeneration,t=this.sourceValue;if(!t){this.clearCanvases(),this.setStatus(`Choose a BBP image to begin.`,`neutral`);return}this.emptyMessage.hidden=!0,this.setStatus(`Loading BBP image…`,`neutral`),this.setAttribute(`aria-busy`,`true`);try{if(this.privateKeyAttributeError&&this.privateKeysOrigin===`attribute`)throw this.privateKeyAttributeError;let n=await ot(t);if(e!==this.renderGeneration)return;if(!H(n)){if(await this.renderPlainImage(n,e),e!==this.renderGeneration)return;this.setStatus(`Plain image · no encrypted regions`,`neutral`),this.dispatchEvent(new CustomEvent(`bbp-rendered`,{bubbles:!0,composed:!0,detail:{kind:`normal`,openedEntities:0,entityCount:0,entities:[]}}));return}let r=this.privateKeys.map(it),i=await Qe(n,r);if(e!==this.renderGeneration||(await this.renderDecoded(i,e),e!==this.renderGeneration))return;let a=[...i.regions,...i.intersections],o=a.length,s=o===1?`entity`:`entities`,c=r.length?` · ${o} encrypted ${s} opened`:` · safe base only`;this.setStatus(`BBP v${i.version}${c}`,r.length?`success`:`neutral`),this.dispatchEvent(new CustomEvent(`bbp-rendered`,{bubbles:!0,composed:!0,detail:{version:i.version,openedEntities:o,entityCount:i.regions.length+i.intersections.length,entities:a.map(e=>e.kind===`region`?{kind:e.kind,bbox:e.bbox,epoch:e.epoch}:{kind:e.kind,bbox:e.bbox,epochs:e.epochs})}}))}catch(t){if(e!==this.renderGeneration)return;this.clearCanvases();let n=t instanceof Error?t.message:`Could not render this BBP image`;this.setStatus(n,`error`),this.dispatchEvent(new CustomEvent(`bbp-error`,{bubbles:!0,composed:!0,detail:{error:t}}))}finally{e===this.renderGeneration&&this.removeAttribute(`aria-busy`)}}async renderPlainImage(e,t){let n=await G(e);if(t!==this.renderGeneration){n.close();return}for(let e of[this.availableCanvas,this.baseCanvas])e.width=n.width,e.height=n.height,e.getContext(`2d`).drawImage(n.source,0,0);this.emptyMessage.hidden=!0,n.close()}async renderDecoded(e,t){let n=await G(e.baseImageBytes);if(t!==this.renderGeneration){n.close();return}this.baseCanvas.width=n.width,this.baseCanvas.height=n.height,this.baseCanvas.getContext(`2d`).drawImage(n.source,0,0),this.availableCanvas.width=n.width,this.availableCanvas.height=n.height;let r=this.availableCanvas.getContext(`2d`);r.drawImage(n.source,0,0),this.emptyMessage.hidden=!0,n.close();for(let n of[...e.regions,...e.intersections]){let e=await G(n.pixels);if(t!==this.renderGeneration){e.close();return}this.drawEntity(r,e,n),e.close()}}drawEntity(e,t,n){e.drawImage(t.source,n.bbox.x*this.availableCanvas.width,n.bbox.y*this.availableCanvas.height,n.bbox.width*this.availableCanvas.width,n.bbox.height*this.availableCanvas.height)}};customElements.get(`bbp-viewer`)||customElements.define(`bbp-viewer`,lt);var ut=document.querySelector(`#mainView`),dt=document.querySelector(`#maskedView`),K=document.querySelector(`#mainViewer`),q=document.querySelector(`#maskedViewer`),ft=document.querySelector(`#mainImage`),pt=document.querySelector(`#maskedImage`),J=new URLSearchParams(location.search).get(`role`)===`masked`?`masked`:`main`,Y=null,X=[],Z=``,Q=``;document.body.dataset.role=J;function $(e){window.webkit?.messageHandlers?.bbpState?.postMessage(e)}function mt(e){return Uint8Array.from(atob(e),e=>e.charCodeAt(0))}function ht(e){K.hidden=!e,q.hidden=!e,ft.hidden=e,pt.hidden=e}function gt(e){let t=k(e),n=new Blob([e],{type:t===`jpeg`?`image/jpeg`:t===`png`?`image/png`:t===`webp`?`image/webp`:t===`heif`?`image/heif`:`application/octet-stream`});Z&&URL.revokeObjectURL(Z),Q&&URL.revokeObjectURL(Q),Z=URL.createObjectURL(n),Q=URL.createObjectURL(n),ft.src=Z,pt.src=Q,ht(!1),$({kind:`normal`,message:`Plain image loaded`})}function _t(e){ht(!0),K.src=e,q.src=e,q.privateKeys=[],K.privateKeys=X}function vt(e){try{Y=mt(e),H(Y)?_t(Y):gt(Y)}catch(e){$({kind:`error`,message:e instanceof Error?e.message:`Could not load image`})}}function yt(e){X=[...e],Y&&H(Y)&&(K.privateKeys=X)}K.addEventListener(`bbp-rendered`,e=>{let t=e.detail;$({kind:`bbp`,...t})}),K.addEventListener(`bbp-error`,e=>{let t=e.detail;$({kind:`error`,message:t.error?.message??`Could not render BBP image`})}),window.bbpPreview={setImage:vt,setPrivateKeys:yt},ut.hidden=J!==`main`,dt.hidden=J!==`masked`})();