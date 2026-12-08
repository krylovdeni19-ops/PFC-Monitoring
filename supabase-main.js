(() => {
  const form = $('supabase-main-login');
  const message = $('supabase-main-status');
  const refresh = $('supabase-main-refresh');
  const login = form.querySelector('button');
  let session;
  let sellers = new Map();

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
      sellers = sellerDirectory(rows);
      await loadStock(token);
      session = token;
      form.hidden = true;
      $('supabase-main-actions').hidden = false;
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
  $('supabase-main-restore').onclick = () => window.location.reload();
})();
