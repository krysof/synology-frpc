// Use real TOML key paths and source ranges; never reserialize the user's file.
import {parseTOML} from 'toml-eslint-parser';

const id = JSON.stringify;
const prefix = (a,b) => a.length <= b.length && a.every((v,i)=>v===b[i]);
const key = n => n.key.keys.map(k=>k.name ?? k.value);
const isProxy = p => p[0]==='proxies' && typeof p[1]==='number';
const readable = n => n.type==='TOMLArray' ? n.elements.map(readable) : n.value;

export function inspect(text) {
    const nodes=parseTOML(text,{tomlVersion:'1.0'}).body[0].body;
    const tables=nodes.filter(n=>n.type==='TOMLTable'), fields=new Map();
    const proxies=tables.filter(n=>isProxy(n.resolvedKey) && n.resolvedKey.length===2);
    function record(n,parent) {
        const path=parent.concat(key(n));
        fields.set(id(path), {path,node:n});
        if(n.value.type==='TOMLInlineTable') n.value.body.forEach(c=>record(c,path));
    }
    for(const n of nodes) {
        if(n.type==='TOMLTable') n.body.forEach(c=>record(c,n.resolvedKey));
        else record(n,[]);
    }
    if(fields.has(id(['proxies']))) throw Error('Inline proxy collections require the source editor.');
    return {text,tables,fields,proxies};
}

export function project(doc) {
    const lookup = p=>{const f=doc.fields.get(id(p));return f && readable(f.node.value);};
    const paths={serverAddr:'serverAddr',serverPort:'serverPort',user:'user',loginFailExit:'loginFailExit',
        authToken:'auth.token',protocol:'transport.protocol',heartbeat:'transport.heartbeatInterval',
        tcpMux:'transport.tcpMux',tlsEnable:'transport.tls.enable',proxyURL:'transport.proxyURL',
        poolCount:'transport.poolCount',logLevel:'log.level',logMaxDays:'log.maxDays'};
    const cfg={};
    for(const [k,path] of Object.entries(paths)) cfg[k]=lookup(path.split('.'));
    cfg.proxies=doc.proxies.map(n=>{
        const p={_source:n.resolvedKey[1]};
        for(const k of ['name','type','localIP','localPort','remotePort','enabled','secretKey','customDomains']) p[k]=lookup(n.resolvedKey.concat(k));
        for(const k of ['useEncryption','useCompression','proxyProtocolVersion']) p[k]=lookup(n.resolvedKey.concat('transport',k));
        p.name=p.name||'';p.type=p.type||'tcp';p.enabled=p.enabled!==false;p.customDomains=(p.customDomains||[]).join(',');
        p.localIP=p.localIP||'127.0.0.1';p.localPort=p.localPort||0;
        p.useEncryption=!!p.useEncryption;p.useCompression=!!p.useCompression;
        return p;
    });
    return cfg;
}

// before/after contain only fields represented by the form. ids are stable
// original array indices (not names), so renaming or deleting a row cannot
// redirect its changes to another proxy.
export function merge(src,before,after,ids) {
    if(before.text===after.text && ids.every((v,i)=>v===i)) return src.text;
    const text=src.text, nl=text.includes('\r\n')?'\r\n':'\n';
    const edits=[], inserts=new Map(), retained=new Set(ids.filter(Number.isInteger));
    if(ids.length!==after.proxies.length || before.proxies.length!==src.proxies.length) throw Error('Proxy mapping changed; use the source editor.');
    const at=(i,s)=>inserts.set(i,(inserts.get(i)||'')+s);
    const literal=(d,n)=>d.text.slice(...n.value.range);
    function delta(oldPath,newPath) {
        const oldKeys=new Map(),newKeys=new Map();
        for(const [d,m,p] of [[before,oldKeys,oldPath],[after,newKeys,newPath]]) {
            for(const f of d.fields.values()) {
                if(p.length ? !prefix(p,f.path) : isProxy(f.path)) continue;
                m.set(id(f.path.slice(p.length)),f.node);
            }
        }
        for(const k of new Set([...oldKeys.keys(),...newKeys.keys()])) {
            const a=oldKeys.get(k),b=newKeys.get(k), path=oldPath.concat(JSON.parse(k));
            if(a && b && literal(before,a)===literal(after,b)) continue;
            const orig=src.fields.get(id(path))?.node;
            if(orig) {
                if(!b && orig.parent.type==='TOMLInlineTable') throw Error('Remove this inline-table field in the source editor.');
                if(b) edits.push([...orig.value.range,literal(after,b)]);
                else edits.push([...orig.range,'']);
            } else if(b) {
                // Insert under the longest existing table prefix; do not move
                // keys across table or array-element boundaries.
                const table=src.tables.filter(t=>prefix(t.resolvedKey,path)).sort((a,b)=>b.resolvedKey.length-a.resolvedKey.length)[0];
                const span=table?.resolvedKey.length || 0;
                let pos;
                if(table) {
                    const end=text.indexOf('\n',table.key.range[1]);
                    pos=end<0?text.length:end+1;
                } else pos=src.tables[0]?.range[0] ?? text.length;
                at(pos,path.slice(span).join('.')+' = '+literal(after,b)+nl);
            }
        }
    }
    delta([],[]);
    ids.forEach((old,i)=>{
        if(Number.isInteger(old)) delta(['proxies',old],['proxies',i]);
        else {
            const t=after.proxies[i];
            at(text.length,nl+after.text.slice(...t.range).replace(/\r?\n/g,nl)+nl);
        }
    });
    for(const t of src.tables) if(isProxy(t.resolvedKey) && !retained.has(t.resolvedKey[1])) edits.push([...t.range,'']);
    for(const [pos,s] of inserts) edits.push([pos,pos,(pos && text[pos-1]!=='\n'?nl:'')+s]);
    let result=text;
    edits.sort((a,b)=>b[0]-a[0] || b[1]-a[1]);
    for(const [a,b,s] of edits) result=result.slice(0,a)+s+result.slice(b);
    // An ambiguous insertion (e.g. into an already closed inline table)
    // must fail before save rather than applying a destructive fallback.
    inspect(result);
    return result;
}
