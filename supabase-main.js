(() => {
  const form = $('supabase-main-login');
  const message = $('supabase-main-status');
  const refresh = $('supabase-main-refresh');
  const login = form.querySelector('button');
  let session;
  const isSupabase = stockSource === 'supabase';
  const tokenKey = 'pfc-main-supabase-token';
  const scan = $('supabase-scan');
  const scanMessage = $('supabase-scan-message');
  const progress = $('supabase-scan-progress');
  let scanPoll;
  let polling = false;
  let commandPending = false;
  let lastJob;
  $('scan').hidden = isSupabase;
  scan.hidden = !isSupabase;
  $('supabase-main').open = isSupabase;
  $('supabase-source-switch').textContent = isSupabase ? 'Перейти к Google Таблице' : 'Перейти к Supabase';
  $('supabase-source-switch').onclick = () => {
    localStorage.setItem('pfc-stock-source',isSupabase ? 'google' : 'supabase');
    window.location.reload();
  };
  if (!isSupabase) {form.hidden = true; return;}
  showReadStatus('Войдите в Supabase, чтобы загрузить остатки.','loading');


  function sellerDirectory(snapshot) {
    const directory = new Map();
    for (const row of snapshot) {
      const article = String(row[5]);
      const name = storeName(row);
      if (!article || !name) continue;
      if (!directory.has(article)) directory.set(article,name);
      else if (directory.get(article) !== name) directory.set(article,'');
    }
    return directory;
  }

  async function loadStock(token) {
    const response = await fetch(SUPABASE_URL + '/rest/v1/rpc/read_pfc_stock', {
      method:'POST', headers:{apikey:SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer ' + token,
        'Content-Type':'application/json'},body:'{}'
    });
    if (!response.ok) {
      if (response.status === 401) throw Error('Сессия истекла. Вернитесь к Google Таблице и войдите в Supabase заново.');
      throw Error('Supabase не отдал остатки. Проверьте доступ к проекту.');
    }
    const data = await response.json();
    if (!Array.isArray(data.cells) || !data.cells.length) throw Error('Нет полного обхода.');
    const time = new Intl.DateTimeFormat('ru-RU', {
      timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',
      hour:'2-digit',minute:'2-digit',second:'2-digit'
    }).format(new Date(data.ended)).replace(',','');
    const order = new Intl.Collator('ru',{numeric:true});
    const cells = data.cells.sort((a,b) => order.compare(a.mx,b.mx));
    const sellers = sellerDirectory(googleStockMetadata);
    const stock = cells.flatMap(({mx,items}) => items.length
      ? items.map(item => [mx,'С товаром',String(item.barcode ?? ''),String(item.name ?? ''),
        Number(item.quantity),String(item.article ?? ''),sellers.get(String(item.article)) || '',time])
      : [[mx,'Ничего не найдено','','',0,'','',time]]);
    if (stock.some(row => !Number.isSafeInteger(row[4]) || row[4] < 0)) throw Error('Некорректное количество в снимке.');
    stockSource = 'supabase';
    acceptLocationCatalog(cells.map(({mx}) => [mx,true]),'supabase');
    acceptStock(stock,'supabase');
    showReadStatus('Supabase · ' + cells.length + ' МХ · ' + time + ' МСК','ok');
    message.textContent = 'Источник остатков и карты — Supabase. Дата полного обхода — ' + time + ' МСК.';
  }

  form.onsubmit = async event => {
    event.preventDefault();
    login.disabled = true;
    const password = $('supabase-main-password');
    try {
      if (typeof SUPABASE_PUBLISHABLE_KEY !== 'string' || !SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_')) {
        throw Error('Проверьте Publishable key в supabase/config.js.');
      }
      const result = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
        method:'POST',headers:{apikey:SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({email:$('supabase-main-email').value.trim(),password:password.value})
      });
      if (!result.ok) throw Error('Вход не удался. Проверьте email и пароль Supabase Auth.');
      const {access_token: token} = await result.json();
      await connect(token);
      sessionStorage.setItem(tokenKey,token);
    } catch (error) { message.textContent = error.message; }
    finally {password.value = ''; login.disabled = false;}
  };
  refresh.onclick = async () => {
    if (!session) return;
    refresh.disabled = true;
    try { await loadStock(session); }
    catch (error) { message.textContent = error.message; }
    finally { refresh.disabled = false; }
  };
  async function rpc(name) {
    const response = await fetch(SUPABASE_URL + '/rest/v1/rpc/' + name,{
      method:'POST', headers:{apikey:SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer ' + session,
        'Content-Type':'application/json'},body:'{}'
    });
    if (!response.ok) throw Error(response.status === 401
      ? 'Сессия истекла. Выйдите из Supabase и войдите снова.'
      : 'Не удалось получить состояние очереди обхода.');
    return response.status === 204 ? null : response.json();
  }

  async function refreshProgress() {
    if (!session || polling || commandPending) return;
    polling = true;
    try {
      const job = await rpc('pfc_scan_progress');
      const active = job?.state === 'queued' || job?.state === 'running';
      scan.disabled = active || commandPending;
      progress.hidden = job?.state !== 'running';
      if (job?.state === 'running') {
        progress.max = job.planned;
        progress.value = job.recorded;
      }
      const labels = {queued:'В очереди',running:'Идёт обход',complete:'Готово',failed:'Обход не завершён'};
      scanMessage.textContent = job ? labels[job.state] +
        (job.state === 'queued' ? '' : ' · ' + job.recorded + ' из ' + job.planned + ' · ошибок ' + job.errors) : '';
      const finished = lastJob && job?.state === 'complete' &&
        (lastJob.id !== job.id || lastJob.state !== job.state);
      lastJob = job;
      if (finished) await loadStock(session);
    } catch (error) {
      scan.disabled = true;
      scanMessage.textContent = error.message;
    } finally {polling = false;}
  }

  scan.onclick = async () => {
    if (!session || commandPending) return;
    scan.disabled = true;
    commandPending = true;
    try { await rpc('request_pfc_scan'); }
    catch (error) {scanMessage.textContent = error.message;}
    finally {commandPending = false;}
    await refreshProgress();
  };

  async function connect(token) {
    await loadStock(token);
    session = token;
    form.hidden = true;
    $('supabase-main-actions').hidden = false;
    await refreshProgress();
    if (!scanPoll) scanPoll = setInterval(refreshProgress,10000);
  }
  $('supabase-main-logout').onclick = () => {
    sessionStorage.removeItem(tokenKey);
    window.location.reload();
  };
  const existing = sessionStorage.getItem(tokenKey);
  if (existing) {
    login.disabled = true;
    connect(existing).catch(error => {
      sessionStorage.removeItem(tokenKey);
      message.textContent = error.message;
    }).finally(() => {login.disabled = false;});
  }

})();
