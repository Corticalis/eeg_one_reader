/* Thin API over the libarchive module (inserted by scripts/vendor-libarchive.py; uses the
   bundle's emscripten factory `k` and Module class `S`). Main thread, no worker, no messages.
   LeitorArchive.open(bytes) copies the archive into the WebAssembly memory and returns
   { entries(), close() }. entries() is a generator over the headers: {path, size, type,
   encrypted, read()}; read() extracts that entry (at most its declared size) and must be called
   before moving to the next one, otherwise the entry is skipped. Errors carry a `code`:
   unsupported_format, archive_corrupt or out_of_memory. */
const TYPES={32768:"FILE",16384:"DIR",40960:"SYMBOLIC_LINK"};
const err=(code,msg)=>Object.assign(new Error(msg||code),{code});
const bad=msg=>err(/unrecognized archive format/i.test(msg||"")?"unsupported_format":"archive_corrupt",msg||"archive could not be read");
const oom=()=>err("out_of_memory","not enough memory to decompress");
let ready=null;
async function inflate(b64){const z=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
 return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())}
function load(){if(!ready){ready=inflate(WASM_GZ_B64).then(bin=>k(Object.assign(new S,{wasmBinary:bin,print(){},printErr(){}}))).then(m=>{m.initFunctions();return m});ready.catch(()=>{ready=null})}return ready}
async function open(bytes){const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),m=await load(),rc=m.runCode;
 let ptr=0;try{ptr=rc.malloc(u8.length)}catch(e){ready=null;throw oom()}
 if(!ptr)throw oom();
 m.HEAPU8.set(u8,ptr);
 let a=0,cur=null;
 const shut=()=>{if(a){try{rc.closeArchive(a)}catch(e){}a=0}cur=null};
 return{
  *entries(){shut();
   try{a=rc.openArchive(ptr,u8.length,null,"en_US.UTF-8")}catch(e){ready=null;throw oom()}
   if(!a)throw bad("");
   let n=0;
   for(;;){if(cur&&!cur.done)rc.skipEntry(a);
    const t=rc.getNextEntry(a);if(!t)break;n++;
    const size=rc.getEntrySize(t),e={path:rc.getEntryName(t),size,type:TYPES[rc.getEntryType(t)]||"OTHER",encrypted:!!rc.entryIsEncrypted(t),done:false,
     read(){if(e!==cur||e.done)throw err("archive_corrupt","entry read out of order");e.done=true;if(!(size>0))return new Uint8Array(0);
      let p;try{p=rc.getFileData(a,size)}catch(x){ready=null;throw oom()}
      if(p===0)throw oom();if(p<0)throw bad(rc.getError(a));
      const d=m.HEAPU8.slice(p,p+size);m._free(p);return d}};
    cur=e;yield e}
   const msg=rc.getError(a);if(msg)throw bad(msg)},
  close(){shut();if(ptr){try{m._free(ptr)}catch(e){}ptr=0}}}}
return{version:VERSION,open};
