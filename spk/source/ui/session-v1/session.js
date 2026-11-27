// No credentials are entered here. DSM owns login, MFA, token issuance and validation.
(async function () {
    'use strict';
    const entry = '/webman/3rdparty/frpc/manager.cgi';
    const assets = new URL('.', document.currentScript.src).href;
    const options = {mode:'same-origin', credentials:'same-origin', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer'};
    let token = '', active = false;
    function explain(message) {
        document.getElementById('signin-state').textContent = message;
        document.getElementById('signin-links').hidden = false;
    }
    function script(name) {
        return new Promise(function(resolve,reject) {
            const tag = document.createElement('script');
            tag.src = assets + name; tag.onload = resolve; tag.onerror = reject;
            document.head.appendChild(tag);
        });
    }
    async function request(path, init) {
        const target = new URL(entry, location.origin);
        const route = new URL(path, location.origin);
        target.searchParams.set('route',route.pathname);
        if (route.pathname === '/api/logs' && route.searchParams.has('n')) target.searchParams.set('n',route.searchParams.get('n'));
        const headers = new Headers(init && init.headers);
        headers.set('X-Frpc-UI','1');
        if (token) headers.set('X-SYNO-TOKEN',token);
        const resp = await fetch(target,Object.assign({},init,options,{headers:headers}));
        if (active && (resp.status===401 || resp.status===403)) {
            active=false; token=''; location.replace(entry);
        }
        return resp;
    }
    try {
        // Only the user's browser talks to DSM's same-origin session endpoint.
        // Cookie-only DSM installations are supported by probing the panel as well.
        let hasLogin=false;
        try {
            const r = await fetch('/webman/login.cgi?enable_syno_token=yes',options);
            if (r.ok) {
                const login = await r.json();
                hasLogin = login.success === true;
                if (hasLogin && typeof login.SynoToken === 'string') token=login.SynoToken;
            }
        } catch (_) { /* protected panel request remains authoritative */ }
        const panel=await request('/');
        if (panel.status===401) return explain(hasLogin ? 'DSM 已登录，但会话校验未通过（401）。请重新登录此域名后点“重新验证”。' : '此域名上没有有效的 DSM 登录会话。请先登录，再回来点“重新验证”。');
        if (panel.status===403) return explain('DSM 拒绝了管理员权限检查（403）。请使用 administrators 组的账号。');
        if (!panel.ok) return explain('FRPC 管理服务暂不可用（HTTP '+panel.status+'）。');
        const doc=new DOMParser().parseFromString(await panel.text(),'text/html');
        const app=doc.querySelector('body > .app');
        if (!app || !app.querySelector('#view-main')) throw new Error('panel');
        window.frpcSessionRequest=request;
        const old=document.body.firstElementChild;
        const mounted=document.importNode(app,true);mounted.hidden=true;document.body.appendChild(mounted);
        await script('toml-editor.js'); await script('i18n.js'); await script('console.js'); await script('app.js');
        active=true; old.remove(); mounted.hidden=false;
    } catch (_) {
        const app=document.querySelector('body > .app'); if(app) app.remove();
        explain('未能载入 FRPC 面板。请确认此域名可打开 DSM 后重新验证。');
    }
})();
