// Compose the console from the authenticated panel, reusing its original form controls.
// This also lets an installed daemon adopt the layout without restarting any tunnels.
window.FrpcConsole = (() => {
    'use strict';
    const $ = s => document.querySelector(s);
    const paths = {
        mark:'M3 16h4l4-9h5 M8 19h5l4-10h4',
        overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
        basic:'M4 7h9m4 0h3M4 17h3m4 0h9 M13 4h4v6h-4z M7 14h4v6H7z',
        advanced:'m12 3 8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 5 8-5 M12 12.5V21',
        logs:'M4 4h16v16H4z M7 8l3 3-3 3 M12 15h5',
        rawconf:'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6',
        node:'M3 4h18v6H3z M3 14h18v6H3z M6 7h1m-1 10h1',
        link:'m10 13 4-4 M9 15l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0 M15 9l1-1a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0',
        layers:'m12 3 9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
        search:'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0 M15 15l5 5',
        globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3c5 5 5 13 0 18-5-5-5-13 0-18z',
        plus:'M12 5v14 M5 12h14', trash:'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7m4-7v7',
        edit:'m5 15-1 5 5-1L20 8l-4-4z M14 6l4 4', shield:'M12 3 4 6v5c0 5 4.5 8.5 8 10 3.5-1.5 8-5 8-10V6z M8 12l3 3 5-6',
        eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
        routes:'M4 6h9a4 4 0 0 1 4 4v8 M13 15l4 4 4-4 M4 12h4m-4 5h4'
    };
    const icon=k=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>';
    const label=k=>'<span data-i18n="'+k+'"></span>';
    const node=(tag,cls,html='')=>{const n=document.createElement(tag);n.className=cls;n.innerHTML=html;return n;};
    const views={overview:'ui.overview',basic:'tab.basic',advanced:'tab.advanced',logs:'tab.logs',rawconf:'tab.rawconf'};
    function mount(){
        const app=$('.app'),main=$('#view-main'),editor=$('#view-editor'),nav=$('#main-tabs');
        const status=$('#status-text'),lang=$('#lang-select'),add=$('.btn-add'),table=$('.table-wrap'),actions=$('.action-bar');
        status.removeAttribute('data-i18n');status.className='';status.textContent='—';
        const rail=node('aside','rail','<div class="brand"><b>'+icon('mark')+'</b><div><strong>FRPC</strong><small>NETWORK CONSOLE</small></div></div>');
        nav.innerHTML=Object.keys(views).map((v,i)=>(i===0?'<p class="nav-label">'+label('ui.workspace')+'</p>':i===3?'<p class="nav-label">'+label('ui.tools')+'</p>':'')+'<button class="tab" data-tab="'+v+'">'+icon(v)+label(views[v])+'</button>').join('');
        nav.setAttribute('role','navigation');rail.append(nav);
        rail.append(node('div','rail-foot',icon('node')+'<div><strong>Synology DSM</strong><small>'+label('ui.native')+'</small></div>'));
        const work=node('div','workspace'),bar=node('header','topbar','<div class="crumb">'+icon('layers')+'<span>FRPC</span><i>/</i>'+label('ui.console')+'</div><div class="top-tools"></div>');
        const langBox=node('div','lang-box',icon('globe'));langBox.append(lang);
        const version=$('#build-version');
        if(version)rail.querySelector('.brand').append(version);
        bar.lastChild.append(langBox);work.append(bar,main,editor);app.append(rail,work);
        const head=node('header','page-head','<div><h1 id="page-name"></h1><p id="page-intro"></p></div>');
        add.removeAttribute('data-i18n');add.innerHTML=icon('plus')+label('ui.addRule');head.append(add);main.prepend(head);
        main.querySelector('.status-header').remove();main.querySelector('.section-title').remove();
        const overview=node('section','tab-panel');overview.id='tab-overview';
        const metric=(ico,title,id,foot,cls='')=>'<article class="metric '+cls+'"><div class="metric-top">'+label(title)+icon(ico)+'</div><strong id="'+id+'">—</strong><small id="'+foot+'">—</small></article>';
        const metrics=node('div','metrics',metric('node','ui.process','service-metric','service-detail','featured')+metric('layers','ui.rules','rules-metric','rules-detail')+metric('link','ui.online','online-metric','online-detail'));
        const first=metrics.querySelector('#service-metric');first.append(status);first.firstChild.remove();
        first.parentNode.insertAdjacentHTML('beforeend','<svg class="circuit" viewBox="0 0 190 100" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.6"><path d="M0 70h38l23-23h44l17-17h68M0 87h49l23-23h42l17-17h59M0 53h27l23-23h47l18-18h75"/><circle cx="61" cy="47" r="4"/><circle cx="114" cy="64" r="4"/><circle cx="97" cy="30" r="4"/></g></svg>');
        const panel=node('section','rules-panel','<header class="rules-head"><div class="rule-title"><span class="section-icon">'+icon('routes')+'</span><h2>'+label('ui.list')+'</h2><span id="listed-count"></span></div><div class="filter-box"><label class="find">'+icon('search')+'<input id="rule-search" type="search" data-i18n-ph="ui.search"></label><select id="proto-filter"><option value="" data-i18n="ui.allProto"></option></select></div></header>');
        panel.append(table,node('div','filter-empty',label('ui.noMatch')));panel.lastChild.hidden=true;
        overview.append(metrics,panel);main.insertBefore(overview,actions);
        table.querySelector('thead tr').innerHTML=['ui.name','ui.protocol','ui.local','ui.remote','ui.transport','svc.enabled','ui.actions'].map(k=>'<th scope="col">'+label(k)+'</th>').join('');
        const dirty=node('span','dirty-label',label('ui.unsaved'));dirty.hidden=true;actions.prepend(dirty);
        // Keep labels programmatically associated when rendering older panel markup.
        app.querySelectorAll('.form-row').forEach(row=>{const l=row.querySelector('label'),c=row.querySelector('input,select');if(l && c)l.htmlFor=c.id;});
        const eye=$('.btn-eye');eye.innerHTML=icon('eye');
        applyI18n();setPage('overview'); localize();
    }
    function localize(){
        const main=$('#view-main');if (!main.dataset.page) return;
        $('#page-name').textContent=t(views[main.dataset.page]);
        $('#page-intro').textContent=t('ui.intro.'+main.dataset.page);
        $('#rule-search').setAttribute('aria-label',t('ui.search'));$('#proto-filter').setAttribute('aria-label',t('ui.protocol'));
        const lang=$('#lang-select');lang.setAttribute('aria-label',t('ui.language'));lang.title=t('ui.language')+' · '+lang.selectedOptions[0].text;
        $('.btn-eye').setAttribute('aria-label',t('ui.showToken'));document.documentElement.lang=getLang();
    }
    function setPage(v){
        $('#view-main').dataset.page=v;
        $('#main-tabs').querySelectorAll('button').forEach(b=>{const on=b.dataset.tab===v;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
        $('#view-main').querySelectorAll('.tab-panel').forEach(p=>p.classList.toggle('active',p.id==='tab-'+v));
        localize();
    }
    function counts(state){
        $('#rules-metric').textContent=state.draft===undefined?'—':state.proxies.length;
        $('#rules-detail').textContent=state.draft===undefined?'—':t('ui.enabledCount',{n:state.proxies.filter(p=>p.enabled).length});
        $('#online-metric').textContent=state.healthKnown?[...state.health.values()].filter(p=>p.status==='running').length:'—';
        $('#online-detail').textContent=t('ui.reported');
        const u=state.uptime;
        const time=u>=86400?Math.floor(u/86400)+'d '+Math.floor(u%86400/3600)+'h':u>=3600?Math.floor(u/3600)+'h '+Math.floor(u%3600/60)+'m':Math.floor(u/60)+'m';
        $('#service-detail').textContent=state.enabled && Number.isFinite(u)?t('ui.uptime')+' · '+time:'frpc / DSM';
    }
    function protocols(proxies){
        const sel=$('#proto-filter'),last=sel.value;sel.replaceChildren(new Option(t('ui.allProto'),''));
        [...new Set(proxies.map(p=>String(p.type)))].sort().forEach(p=>sel.add(new Option(p.toUpperCase(),p)));
        sel.value=last;if(sel.selectedIndex<0)sel.selectedIndex=0;
    }
    function filter(proxies){
        const term=$('#rule-search').value.trim().toLowerCase(),proto=$('#proto-filter').value;
        let count=0;
        $('#proxy-tbody').querySelectorAll('tr[data-index]').forEach(row=>{
            const p=proxies[Number(row.dataset.index)];
            row.hidden=!!((proto && proto!==p.type) || (term && ![p.name,p.type,p.customDomains,p.remotePort,p.localIP,p.localPort].join(' ').toLowerCase().includes(term)));
            if(!row.hidden) count++;
        });
        $('#listed-count').textContent=(proto||term)?count+' / '+proxies.length:proxies.length;
        $('.filter-empty').hidden=count!==0 || proxies.length===0;
    }
    function dirty(flag){$('#view-main').classList.toggle('dirty',flag);$('.dirty-label').hidden=!flag;}
    return {mount,setPage,localize,counts,protocols,filter,dirty,icon};
})();
