// FRPC network console: configuration and service interactions.
(function() {
'use strict';

var state = { proxies: [], editIndex: -1, originalConfig: '', enabled: false };
var logTimer = null;
const ui=window.FrpcConsole;

// ==================== Auto-detect and parse config ====================
function parseConfig(text) {
    // Detect INI format: has [common] section or key=value without quotes
    if (/^\[common\]/m.test(text)) {
        return parseINI(text);
    }
    return parseTOML(text);
}

// ==================== INI Parser (old frpc format) ====================
function parseINI(text) {
    var cfg = { proxies: [] };
    var lines = text.split('\n');
    var section = '';
    var currentProxy = null;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.charAt(0) === '#' || line.charAt(0) === ';') continue;

        var secMatch = line.match(/^\[([^\]]+)\]$/);
        if (secMatch) {
            if (currentProxy) { cfg.proxies.push(currentProxy); currentProxy = null; }
            section = secMatch[1];
            if (section !== 'common') {
                currentProxy = { name: section, type:'tcp', localIP:'127.0.0.1', localPort:0,
                    remotePort:0, customDomains:'', useEncryption:false, useCompression:false,
                    proxyProtocolVersion:'', enabled:true };
            }
            continue;
        }

        // key = value or key=value
        var kvMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.*)$/);
        if (!kvMatch) continue;
        var key = kvMatch[1].trim();
        var val = kvMatch[2].trim();

        if (currentProxy) {
            // Proxy section
            if (key === 'type') currentProxy.type = val;
            else if (key === 'local_ip') currentProxy.localIP = val;
            else if (key === 'local_port') currentProxy.localPort = parseInt(val) || 0;
            else if (key === 'remote_port') currentProxy.remotePort = parseInt(val) || 0;
            else if (key === 'custom_domains') currentProxy.customDomains = val;
            else if (key === 'subdomain') currentProxy.customDomains = val;
            else if (key === 'use_encryption') currentProxy.useEncryption = val === 'true';
            else if (key === 'use_compression') currentProxy.useCompression = val === 'true';
            else if (key === 'proxy_protocol_version') currentProxy.proxyProtocolVersion = val;
        } else if (section === 'common') {
            if (key === 'server_addr') cfg.serverAddr = val;
            else if (key === 'server_port') cfg.serverPort = parseInt(val) || 7000;
            else if (key === 'token') cfg.authToken = val;
            else if (key === 'user') cfg.user = val;
            else if (key === 'login_fail_exit') cfg.loginFailExit = val === 'true';
            else if (key === 'tcp_mux') cfg.tcpMux = val === 'true';
            else if (key === 'tls_enable') cfg.tlsEnable = val === 'true';
            else if (key === 'protocol') cfg.protocol = val;
            else if (key === 'http_proxy') cfg.proxyURL = val;
            else if (key === 'pool_count') cfg.poolCount = parseInt(val) || 0;
            else if (key === 'log_level') cfg.logLevel = val;
            else if (key === 'log_max_days') cfg.logMaxDays = parseInt(val) || 3;
            else if (key === 'heartbeat_interval') cfg.heartbeat = parseInt(val) || 30;
            else if (key === 'admin_port') cfg.webPort = parseInt(val) || 7400;
            else if (key === 'admin_user') cfg.webUser = val;
            else if (key === 'admin_pwd') cfg.webPassword = val;
            else if (key === 'admin_addr') cfg.webAddr = val;
        }
    }
    if (currentProxy) cfg.proxies.push(currentProxy);
    return cfg;
}

// ==================== TOML Parser ====================
function parseTOML(text) {
    var cfg = { proxies: [] };
    var lines = text.split('\n');
    var currentSection = '';
    var currentProxy = null;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.charAt(0) === '#') continue;

        // [[proxies]]
        var arrMatch = line.match(/^\[\[(\w+)\]\]$/);
        if (arrMatch) {
            if (currentProxy) cfg.proxies.push(currentProxy);
            currentProxy = null;
            if (arrMatch[1] === 'proxies') {
                currentProxy = { name:'', type:'tcp', localIP:'127.0.0.1', localPort:0,
                    remotePort:0, customDomains:'', useEncryption:false, useCompression:false,
                    proxyProtocolVersion:'', enabled:true };
            }
            currentSection = '';
            continue;
        }

        // [section]
        var secMatch = line.match(/^\[([^\]]+)\]$/);
        if (secMatch) {
            if (currentProxy) { cfg.proxies.push(currentProxy); currentProxy = null; }
            currentSection = secMatch[1];
            continue;
        }

        // key = value
        var kvMatch = line.match(/^([a-zA-Z_.]+)\s*=\s*(.+)$/);
        if (!kvMatch) continue;
        var key = kvMatch[1];
        var val = kvMatch[2].trim();

        // Parse value
        var parsed = parseValue(val);

        if (currentProxy) {
            if (key === 'name') currentProxy.name = parsed;
            else if (key === 'type') currentProxy.type = parsed;
            else if (key === 'secretKey') currentProxy.secretKey = parsed;
            else if (key === 'enabled') currentProxy.enabled = parsed !== false;
            else if (key === 'localIP') currentProxy.localIP = parsed;
            else if (key === 'localPort') currentProxy.localPort = parseInt(parsed) || 0;
            else if (key === 'remotePort') currentProxy.remotePort = parseInt(parsed) || 0;
            else if (key === 'customDomains') currentProxy.customDomains = Array.isArray(parsed) ? parsed.join(',') : String(parsed);
            else if (key === 'transport.useEncryption') currentProxy.useEncryption = parsed === true || parsed === 'true';
            else if (key === 'transport.useCompression') currentProxy.useCompression = parsed === true || parsed === 'true';
            else if (key === 'transport.proxyProtocolVersion') currentProxy.proxyProtocolVersion = parsed;
        } else if (currentSection === 'auth') {
            if (key === 'token') cfg.authToken = parsed;
        } else if (currentSection === 'transport') {
            if (key === 'tcpMux') cfg.tcpMux = parsed === true || parsed === 'true';
            else if (key === 'protocol') cfg.protocol = parsed;
            else if (key === 'proxyURL') cfg.proxyURL = parsed;
            else if (key === 'poolCount') cfg.poolCount = parseInt(parsed) || 0;
        } else if (currentSection === 'transport.tls') {
            if (key === 'enable') cfg.tlsEnable = parsed === true || parsed === 'true';
        } else if (currentSection === 'log') {
            if (key === 'level') cfg.logLevel = parsed;
            else if (key === 'maxDays') cfg.logMaxDays = parseInt(parsed) || 3;
        } else if (currentSection === 'webServer') {
            if (key === 'port') cfg.webPort = parseInt(parsed) || 7400;
            else if (key === 'user') cfg.webUser = parsed;
            else if (key === 'password') cfg.webPassword = parsed;
            else if (key === 'addr') cfg.webAddr = parsed;
        } else {
            // Global section
            if (key === 'serverAddr') cfg.serverAddr = parsed;
            else if (key === 'serverPort') cfg.serverPort = parseInt(parsed) || 7000;
            else if (key === 'user') cfg.user = parsed;
            else if (key === 'loginFailExit') cfg.loginFailExit = parsed === true || parsed === 'true';
            else if (key === 'transport.tcpMux') cfg.tcpMux = parsed === true || parsed === 'true';
            else if (key === 'transport.protocol') cfg.protocol = parsed;
            else if (key === 'transport.tls.enable') cfg.tlsEnable = parsed === true || parsed === 'true';
            else if (key === 'transport.proxyURL') cfg.proxyURL = parsed;
            else if (key === 'transport.poolCount') cfg.poolCount = parseInt(parsed) || 0;
            else if (key === 'transport.heartbeatInterval') cfg.heartbeat = parseInt(parsed) || 30;
        }
    }
    if (currentProxy) cfg.proxies.push(currentProxy);
    return cfg;
}

function parseValue(val) {
    if (val === 'true') return true;
    if (val === 'false') return false;
    if (/^-?\d+$/.test(val)) return parseInt(val);
    if (/^".*"$/.test(val)) {try { return JSON.parse(val); } catch(e) {return val.slice(1,-1);} }
    if (/^\[.*\]$/.test(val)) {
        try {
            return JSON.parse(val.replace(/'/g, '"'));
        } catch(e) {
            return val.slice(1,-1).replace(/"/g,'').split(',').map(function(s){return s.trim()});
        }
    }
    return val;
}

// ==================== TOML Generator ====================
function generateTOML() {
    var lines = [];
    lines.push('# frpc configuration - managed by frpc-manager');
    lines.push('serverAddr = ' + JSON.stringify((G('cfg-serverAddr') || '')));
    lines.push('serverPort = ' + (parseInt(G('cfg-serverPort')) || 7000));

    var user = G('cfg-user');
    if (user) lines.push('user = ' + JSON.stringify(user));

    var loginFailExit = C('cfg-loginFailExit');
    lines.push('loginFailExit = ' + loginFailExit);

    var heartbeat = parseInt(G('cfg-heartbeat'));

    // Auth
    var token = G('cfg-token');
    if (token) {
        lines.push('');
        lines.push('[auth]');
        lines.push('token = ' + JSON.stringify(token));
    }

    // Transport
    var transLines = [];
    if (heartbeat && heartbeat !== 30) transLines.push('heartbeatInterval = ' + heartbeat);
    if (!C('cfg-tcpMux')) transLines.push('tcpMux = false');
    var proto = G('cfg-protocol');
    if (proto && proto !== 'tcp') transLines.push('protocol = ' + JSON.stringify(proto));
    if (C('cfg-proxyEnabled') && G('cfg-proxyURL')) transLines.push('proxyURL = ' + JSON.stringify(G('cfg-proxyURL')));
    if (C('cfg-poolEnabled') && parseInt(G('cfg-poolCount'))) transLines.push('poolCount = ' + parseInt(G('cfg-poolCount')));
    if (transLines.length) {
        lines.push('');
        lines.push('[transport]');
        lines = lines.concat(transLines);
    }

    // TLS
    {
        lines.push('');
        lines.push('[transport.tls]');
        lines.push('enable = ' + C('cfg-tlsEnable'));
    }

    // Log
    lines.push('');
    lines.push('[log]');
    lines.push('level = ' + JSON.stringify((G('cfg-logLevel') || 'info')));
    var maxDays = parseInt(G('cfg-logMaxDays'));
    if (maxDays) lines.push('maxDays = ' + maxDays);

    // Proxies
    for (var i = 0; i < state.proxies.length; i++) {
        var p = state.proxies[i];
        if (!p.name) continue;
        lines.push('');
        lines.push('[[proxies]]');
        if (!p.enabled) lines.push('enabled = false');
        lines.push('name = ' + JSON.stringify(p.name));
        lines.push('type = ' + JSON.stringify(p.type));
        lines.push('localIP = ' + JSON.stringify((p.localIP || '127.0.0.1')));
        lines.push('localPort = ' + (p.localPort || 0));
        if ((p.type === 'tcp' || p.type === 'udp') && p.remotePort) {
            lines.push('remotePort = ' + p.remotePort);
        }
        if ((p.type === 'http' || p.type === 'https') && p.customDomains) {
            var domains = p.customDomains.split(',').map(function(d){ return JSON.stringify(d.trim()); }).join(', ');
            lines.push('customDomains = [' + domains + ']');
        }
        if ((p.type === 'stcp' || p.type === 'xtcp') && p.secretKey) lines.push('secretKey = '+JSON.stringify(p.secretKey));
        if (p.useEncryption) lines.push('transport.useEncryption = true');
        if (p.useCompression) lines.push('transport.useCompression = true');
        if (p.proxyProtocolVersion) lines.push('transport.proxyProtocolVersion = ' + JSON.stringify(p.proxyProtocolVersion));
    }

    lines.push('');
    return lines.join('\n');
}

// ==================== Helpers ====================
function G(id) { return document.getElementById(id).value; }
function S(id, v) { document.getElementById(id).value = v; }
function C(id) { return document.getElementById(id).checked; }
function SC(id, v) { document.getElementById(id).checked = v; }

function toast(msg, type) {
    var el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'success');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function(){ el.remove(); }, 3000);
}

async function api(path, opts) {
    var resp = await window.frpcSessionRequest(path, opts);
    var data = await resp.json();
    if (!resp.ok || data.error) throw new Error(data.error);
    return data;
}

// ==================== Config Load/Save ====================
async function loadConfig() {
    try {
        var data = await api('/api/config');
        state.originalConfig = data.config || '';
        state.revision = data.revision;
        setDraft(state.originalConfig);
    } catch(e) {
        toast(t('toast.loadFail') + e.message, 'error');
    }
}

function applyConfigToForm(cfg) {
    S('cfg-serverAddr', cfg.serverAddr || '');
    S('cfg-serverPort', cfg.serverPort || 7000);
    S('cfg-token', cfg.authToken || '');
    S('cfg-user', cfg.user || '');
    S('cfg-heartbeat', cfg.heartbeat || 30);
    SC('cfg-loginFailExit', cfg.loginFailExit !== false);
    SC('cfg-tcpMux', cfg.tcpMux !== false);
    SC('cfg-tlsEnable', cfg.tlsEnable !== false);
    S('cfg-protocol', cfg.protocol || 'tcp');
    SC('cfg-proxyEnabled', !!cfg.proxyURL);
    S('cfg-proxyURL', cfg.proxyURL || '');
    SC('cfg-poolEnabled', (cfg.poolCount || 0) > 0);
    S('cfg-poolCount', cfg.poolCount || 5);
    S('cfg-logLevel', cfg.logLevel || 'info');
    S('cfg-logMaxDays', cfg.logMaxDays || 3);
    state.proxies = cfg.proxies || [];
    state.sourceUser = cfg.user || '';
    renderProxyTable();
    updateConditionalRows();
}

function draftText(){
    if (state.rawEdited) return G('raw-config-editor');
    if (state.protected) return state.draft;
    var form = generateTOML();
    return FrpcToml.merge(state.sourceDoc,state.baseDoc,FrpcToml.inspect(form),state.proxies.map(p=>p._source));
}
function setDraft(text){
    state.draft = text;
    try {
        if (/^\s*\[common\]\s*$/m.test(text)) throw Error('legacy INI');
        state.sourceDoc=FrpcToml.inspect(text);
        applyConfigToForm(FrpcToml.project(state.sourceDoc));
        state.baseDoc=FrpcToml.inspect(generateTOML());
        state.protected=state.baseDoc.proxies.length!==state.sourceDoc.proxies.length;
    } catch (_) {
        state.protected=true;
        applyConfigToForm(parseConfig(text));
    }
    state.rawEdited = false; S('raw-config-editor',text);
    document.getElementById('config-notice').hidden = !state.protected;
    document.querySelectorAll('#tab-basic input:not(#cfg-enabled),#tab-advanced input,#tab-advanced select,#proxy-tbody button,#proxy-tbody input,.btn-add').forEach(function(el){el.disabled=state.protected;});
    ui.counts(state);
}
async function persist(apply){
    if (!state.revision || state.saving) return;
    state.saving=true;
    try{
        var text=draftText(), payload={config:text, revision:state.revision};
        if(apply)payload.apply=C('cfg-enabled');
        var result=await api('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        state.originalConfig=text;state.revision=result.revision;setDraft(text);
        if(apply) state.desiredDirty=false;
        ui.dirty(!!state.desiredDirty); toast(t(apply?'toast.savedApplied':'toast.saved'));refreshStatus();return true;
    } catch(e){toast(t('toast.saveFail')+e.message,'error');}
    finally{state.saving=false;}
}
window.saveConfig=function(){return persist(false);};
window.saveAndApply=function(){return persist(true);};

window.resetConfig = function() {
    setDraft(state.originalConfig);
    state.desiredDirty=false;ui.dirty(false);refreshStatus();
    toast(t('toast.reset'));
};

// ==================== Restart Service ====================
window.restartService = async function() {
    try {
        await api('/api/service/restart', { method: 'POST' });
        toast(t('toast.restarted'));
    } catch(e) {
        toast(t('toast.restartFail') + e.message, 'error');
    }
    setTimeout(refreshStatus, 1000);
};

// ==================== Status ====================
async function refreshStatus() {
    const el=document.getElementById('status-text');
    let hasProcessStatus=false;
    try {
        var data = await api('/api/service/status');
        hasProcessStatus=true;
        state.uptime=data.uptime_seconds;
        if (!state.desiredDirty) SC('cfg-enabled',data.enabled);
        if (data.running) {
            el.textContent = t('health.on');
            el.className = 'status-running';

            state.enabled = true;
        } else {
            el.textContent = t('status.stopped');
            el.className = 'status-stopped';
            state.enabled = false;
        }
        var records = [];
        if(data.running){
            var status=await api('/api/proxy/status');
            records=Object.values(status).flat();
        }
        state.health = new Map(records.map(p=>[p.name,p]));
        state.healthKnown=true;paintHealth();ui.counts(state);
    } catch(e) {
        if(!hasProcessStatus){el.textContent=t('health.unknown');el.className='';state.uptime=undefined;}
        state.healthKnown=false;state.health=new Map();paintHealth();ui.counts(state);
    }
}

// ==================== Proxy Table ====================
function paintHealth() {
    const status = state.health || new Map();
    document.querySelectorAll('#proxy-tbody .health-dot').forEach((dot,i)=>{
        const name=state.proxies[i].name;
        const report=(state.sourceUser && status.get(state.sourceUser+'.'+name)) || status.get(name);
        const kind=!report?'unknown':report.status==='running'?'on':'warn';
        dot.dataset.health=kind;
        dot.title=t('health.'+kind)+(kind==='warn'?' · '+report.status:'');
        dot.setAttribute('aria-label',dot.title);
    });
}
function renderProxyTable() {
    var tbody = document.getElementById('proxy-tbody');
    ui.protocols(state.proxies);
    if (!state.proxies.length) {
        tbody.innerHTML = '<tr><td class="empty-row" colspan="7">' + esc(t('toast.noProxy')) + '</td></tr>';
        ui.filter(state.proxies);ui.counts(state);
        return;
    }
    var html = '';
    for (var i = 0; i < state.proxies.length; i++) {
        var p = state.proxies[i];
        const host=String(p.localIP||'');const endpoint=(host.includes(':')?'['+host+']':host)+':'+p.localPort;
        const type=String(p.type||'').toUpperCase(), flavor=['TCP','UDP','HTTP','HTTPS','STCP','XTCP'].includes(type)?type:'OTHER';
        const lock=state.protected||state.rawEdited?' disabled':'';
        const chip=(key,label,on)=>'<span class="cap '+(on?'cap-on':'')+'" title="'+t(key)+': '+(on?'ON':'OFF')+'">'+label+'</span>';
        html += '<tr data-index="'+i+'">' +
            '<td class="rule-name"><span class="health-dot" role="img"></span><strong>' + esc(p.name) + '</strong></td>' +
            '<td class="protocol"><span class="proto proto-'+flavor+'">' + esc(type) + '</span></td>' +
            '<td class="endpoint local" data-label="'+t('ui.local')+'">' + esc(endpoint) + '</td>' +
            '<td class="endpoint remote" data-label="'+t('ui.remote')+'">' + esc([p.customDomains,p.remotePort].filter(Boolean).join(' · ')||'—') + '</td>' +
            '<td class="capabilities" data-label="'+t('ui.transport')+'">'+chip('editor.encryption','ENC',p.useEncryption)+' '+chip('editor.compression','ZIP',p.useCompression)+'</td>'+
            '<td class="enable-cell" data-label="'+t('svc.enabled')+'"><input class="switch" type="checkbox" aria-label="'+t('svc.enabled')+'"'+lock+(p.enabled?' checked':'')+' onchange="toggleProxy('+i+',this.checked)"></td>'+
            '<td class="td-actions"><button class="btn btn-edit"'+lock+' onclick="editProxy('+i+')">'+ui.icon('edit')+esc(t('btn.edit'))+'</button> '+
            '<button class="btn btn-del"'+lock+' title="'+t('btn.delete')+'" aria-label="'+t('btn.delete')+'" onclick="deleteProxy('+i+')">'+ui.icon('trash')+'</button></td>'+
            '</tr>';
    }
    tbody.innerHTML = html;
    paintHealth();ui.filter(state.proxies);ui.counts(state);
}

window.toggleProxy = function(idx, val) {
    state.proxies[idx].enabled = val;
    ui.dirty(true);ui.counts(state);
};

window.deleteProxy = function(idx) {
    if (confirm(t('toast.confirmDelete', { name: state.proxies[idx].name }))) {
        state.proxies.splice(idx, 1);
        ui.dirty(true);
        renderProxyTable();
    }
};

// ==================== Proxy Editor ====================
window.addProxy = function() {
    state.editIndex = -1;
    fillProxyEditor({
        name: 'proxy_' + (state.proxies.length + 1),
        type: 'tcp', localIP: '127.0.0.1', localPort: 0,
        remotePort: 0, customDomains: '', useEncryption: true,
        useCompression: true, proxyProtocolVersion: '', enabled: true
    });
    showEditor();
};

window.editProxy = function(idx) {
    state.editIndex = idx;
    fillProxyEditor(state.proxies[idx]);
    showEditor();
};

function fillProxyEditor(p) {
    S('proxy-name', p.name || '');
    S('proxy-type', p.type || 'tcp');
    S('proxy-secretKey',p.secretKey || '');
    S('proxy-localIP', p.localIP || '127.0.0.1');
    S('proxy-localPort', p.localPort || '');
    S('proxy-remotePort', p.remotePort || '');
    S('proxy-customDomains', p.customDomains || '');
    SC('proxy-encryption', p.useEncryption !== false);
    SC('proxy-compression', p.useCompression !== false);
    S('proxy-proxyProtocol', p.proxyProtocolVersion || '');
    S('proxy-enabled', p.enabled ? '1' : '0');
    updateProxyFields();
}

function readProxyEditor() {
    return {
        secretKey: G('proxy-secretKey'),
        name: G('proxy-name'),
        type: G('proxy-type'),
        localIP: G('proxy-localIP') || '127.0.0.1',
        localPort: parseInt(G('proxy-localPort')) || 0,
        remotePort: parseInt(G('proxy-remotePort')) || 0,
        customDomains: G('proxy-customDomains'),
        useEncryption: C('proxy-encryption'),
        useCompression: C('proxy-compression'),
        proxyProtocolVersion: G('proxy-proxyProtocol'),
        enabled: G('proxy-enabled') === '1'
    };
}

window.saveProxy = async function(apply) {
    if(state.saving || state.protected || state.rawEdited) return false;
    var p = readProxyEditor();
    if (!p.name) { toast(t('toast.nameRequired'), 'error'); return; }
    if (state.proxies.some(function(x,i){return i!==state.editIndex && x.name===p.name;})){toast(t('proxy.duplicate'),'error');return false;}
    if(p.localPort<1 || p.localPort>65535 || p.remotePort<0 || p.remotePort>65535){toast(t('proxy.portRange'),'error');return false;}
    const original=state.proxies;
    state.proxies=original.slice();
    if (state.editIndex >= 0) {
        p._source = original[state.editIndex]._source;
        state.proxies[state.editIndex] = p;
    } else {
        state.proxies.push(p);
    }
    if(!await persist(apply===true)){state.proxies=original;renderProxyTable();return false;}
    closeEditor();
    return true;
};

window.saveProxyAndApply = async function() {
    return window.saveProxy(true);
};

window.resetProxy = function() {
    if (state.editIndex >= 0) {
        fillProxyEditor(state.proxies[state.editIndex]);
    } else {
        fillProxyEditor({ name:'', type:'tcp', localIP:'127.0.0.1', localPort:0,
            remotePort:0, customDomains:'', useEncryption:true, useCompression:true,
            proxyProtocolVersion:'', enabled:true });
    }
};

function showEditor() {
    state.editorBefore=JSON.stringify(readProxyEditor());
    document.querySelector('#editor-tabs [data-tab="proxy-basic"]').click();
    document.getElementById('view-main').style.display = 'none';
    document.getElementById('view-editor').classList.add('active');
    document.querySelector('.app').classList.add('editing');window.scrollTo(0,0);
}

function closeEditor() {
    document.querySelector('.app').classList.remove('editing');
    document.getElementById('view-editor').classList.remove('active');
    document.getElementById('view-main').style.display = 'block';
}
window.backToMain = function() {
    if(state.editorBefore!==JSON.stringify(readProxyEditor()) && !confirm(t('ui.discard')))return false;
    closeEditor();return true;
};

function updateProxyFields() {
    var type = G('proxy-type');
    document.getElementById('row-secretKey').style.display = (type==='stcp'||type==='xtcp')?'':'none';
    document.getElementById('row-remotePort').style.display = (type === 'tcp' || type === 'udp') ? '' : 'none';
    document.getElementById('row-customDomains').style.display = (type === 'http' || type === 'https') ? '' : 'none';
}

// ==================== Tabs ====================
function setupTabs(containerId) {
    var container = document.getElementById(containerId);
    var tabs = container.querySelectorAll('.tab');
    tabs.forEach(function(tab) {
        tab.addEventListener('click', function() {
            if (containerId==='main-tabs'){
                const dest=tab.dataset.tab;
                if(document.querySelector('.app').classList.contains('editing') && !backToMain())return;
                if(dest!=='rawconf' && state.rawEdited)setDraft(G('raw-config-editor'));
                if(dest==='rawconf'){try{refreshRawConfig();}catch(e){toast(e.message,'error');return;}}
                ui.setPage(dest);if(dest==='logs')startLogRefresh();else stopLogRefresh();
                window.scrollTo(0,0);return;
            }
            tabs.forEach(function(t) { t.classList.remove('active'); });
            tab.classList.add('active');
            var tabId = tab.getAttribute('data-tab');
            var parent = container.parentElement;
            parent.querySelectorAll('.tab-panel').forEach(function(p) {
                if (p.id === 'tab-' + tabId) p.classList.add('active');
                else if (p.id && p.id.indexOf('tab-') === 0 && isRelatedPanel(containerId, p.id)) p.classList.remove('active');
            });
        });
    });
}

function isRelatedPanel(containerId, panelId) {
    if (containerId === 'main-tabs') return ['tab-basic','tab-advanced','tab-logs','tab-rawconf'].indexOf(panelId) >= 0;
    if (containerId === 'editor-tabs') return ['tab-proxy-basic','tab-proxy-advanced'].indexOf(panelId) >= 0;
    return false;
}

// ==================== Logs ====================
async function refreshLogs() {
    try {
        var data = await api('/api/logs?n=500');
        var el = document.getElementById('log-area');
        el.value = (data.logs || []).join('\n');
        el.scrollTop = el.scrollHeight;
    } catch(e) {}
}

function startLogRefresh() {
    refreshLogs();
    if (logTimer) clearInterval(logTimer);
    logTimer = setInterval(refreshLogs, 2000);
}

function stopLogRefresh() {
    if (logTimer) { clearInterval(logTimer); logTimer = null; }
}

// ==================== Conditional Rows ====================
function updateConditionalRows() {
    var pe = C('cfg-proxyEnabled');
    document.getElementById('row-proxyUrl').style.display = pe ? '' : 'none';
    var pool = C('cfg-poolEnabled');
    document.getElementById('row-poolCount').style.display = pool ? '' : 'none';

}

// ==================== Toggle Password ====================
window.togglePassword = function(id) {
    var el = document.getElementById(id);
    el.type = el.type === 'password' ? 'text' : 'password';
};

// ==================== Escape ====================
function esc(s) {
    var d = document.createElement('div');
    d.textContent = s || '';
    return d.innerHTML;
}

// ==================== Raw Config / Import / Export ====================
function refreshRawConfig() {
    var toml = draftText();
    document.getElementById('raw-config-editor').value = toml;
}

window.applyRawConfig = function() {
    var text = document.getElementById('raw-config-editor').value;
    setDraft(text);
    toast(t('toast.configSynced'));
};

window.exportConfig = function() {
    var toml = draftText();
    var blob = new Blob([toml], { type: 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    var now = new Date();
    var ts = now.getFullYear().toString() +
        ('0' + (now.getMonth() + 1)).slice(-2) +
        ('0' + now.getDate()).slice(-2) +
        ('0' + now.getHours()).slice(-2) +
        ('0' + now.getMinutes()).slice(-2) +
        ('0' + now.getSeconds()).slice(-2);
    a.download = 'frpc_' + ts + '.toml';
    a.click();
    URL.revokeObjectURL(a.href);
    toast(t('toast.exported'));
};

window.importConfig = function(input) {
    var file = input.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function(e) {
        var text = e.target.result;
        document.getElementById('raw-config-editor').value = text;
        setDraft(text);
        ui.dirty(true);
        toast(t('toast.imported'));
    };
    reader.readAsText(file);
    input.value = '';
};

// ==================== Language Change Handler ====================
window._onLangChange = function() {
    ui.localize();
    if(state.draft!==undefined){renderProxyTable(); if(state.protected)document.querySelectorAll('#proxy-tbody button,#proxy-tbody input').forEach(function(el){el.disabled=true;});}
    refreshStatus();
};

// ==================== Init ====================
function init() {
    // Also works with the panel HTML embedded in already-running older daemons.
    document.getElementById('proxy-health')?.remove();
    ui.mount();
    document.getElementById('rule-search').addEventListener('input',()=>ui.filter(state.proxies));
    document.getElementById('proto-filter').addEventListener('change',()=>ui.filter(state.proxies));
    document.querySelectorAll('#tab-basic,#tab-advanced,#tab-rawconf').forEach(p=>p.addEventListener('input',()=>ui.dirty(true)));
    setupTabs('main-tabs');
    setupTabs('editor-tabs');

    // Conditional row toggles
    document.getElementById('cfg-proxyEnabled').addEventListener('change', updateConditionalRows);
    document.getElementById('cfg-poolEnabled').addEventListener('change', updateConditionalRows);
    document.getElementById('cfg-enabled').addEventListener('change',function(){state.desiredDirty=true;});
    document.getElementById('raw-config-editor').addEventListener('input',function(){
        state.rawEdited=true;
        document.querySelectorAll('#proxy-tbody button,#proxy-tbody input,.btn-add').forEach(el=>{el.disabled=true;});
    });
    document.getElementById('proxy-type').addEventListener('change', updateProxyFields);

    loadConfig();
    refreshStatus();
    setInterval(refreshStatus, 5000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();
