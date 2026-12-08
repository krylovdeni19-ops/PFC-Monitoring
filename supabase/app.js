const $ = id => document.getElementById(id);
const fmt = new Intl.NumberFormat('ru-RU');
const date = new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});
const units = cell => cell.items.reduce((sum,item) => sum + Number(item.quantity),0);
const isPallet = cell => cell.mx.startsWith('01.01.');
let cells = [];
let shown = [];
let token;
let requestId = 0;
function element(tag,text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function details(cell) {
  $('cell-title').textContent = 'МХ ' + cell.mx;
  $('cell-summary').textContent = cell.items.length ? fmt.format(units(cell)) + ' шт.' : 'Пустая ячейка';
  $('items').replaceChildren(...cell.items.map(item => {
    const row = element('tr','');
    row.append(...[item.name,item.barcode,item.article || '—',item.quantity].map(value => element('td',value)));
    return row;
  }));
  $('detail').showModal();
}
function render() {
  const term = $('search').value.trim().toLocaleLowerCase('ru');
  const zone = $('zone').value;
  const groups = new Map();
  shown = cells.filter(cell => (!zone || (zone === 'pallet') === isPallet(cell)) &&
    (!term || cell.mx.includes(term) || cell.items.some(item =>
      [item.name,item.barcode,item.article].some(value => String(value ?? '').toLocaleLowerCase('ru').includes(term)))));
  for (const cell of shown) {
    const group = isPallet(cell) ? 'Паллеты' : 'Стеллаж ' + cell.mx.split('.')[0];
    if (!groups.has(group)) groups.set(group,[]);
    const button = element('button',cell.mx);
    button.className = cell.items.length ? 'occupied' : 'empty';
    button.setAttribute('aria-label',cell.mx + (cell.items.length ? ' · ' + units(cell) + ' шт.' : ' · пусто'));
    button.onclick = () => details(cell);
    groups.get(group).push(button);
  }
  $('map').replaceChildren(...[...groups].map(([title,buttons]) => {
    const section = element('article','');
    const grid = element('div','');
    grid.className = 'cells';
    grid.append(...buttons);
    section.append(element('h3',title),grid);
    return section;
  }));
  $('matches').textContent = 'Найдено МХ: ' + fmt.format(shown.length);
  $('download').disabled = !shown.some(cell => cell.items.length);
}
async function load() {
  if (!token) return;
  const id = ++requestId;
  $('reload').disabled = true;
  try {
    const response = await fetch(SUPABASE_URL + '/rest/v1/rpc/read_pfc_stock', {
      method:'POST', headers:{apikey:SUPABASE_PUBLISHABLE_KEY, Authorization:'Bearer ' + token,
        'Content-Type':'application/json'}, body:'{}'
    });
    const data = await response.json();
    if (id !== requestId) return;
    if (!response.ok) throw Error(response.status === 401 || response.status === 403
      ? 'Доступ к отчёту закрыт. Проверьте права или войдите снова.'
      : 'Ошибка чтения Supabase. Проверьте настройки Data API и SQL.');
    const run = data.status;
    $('run-status').textContent = run ? 'Последний запуск · ' + run.state + ' · обработано ' +
      run.recorded + ' из ' + run.planned + ' · ошибок ' + run.errors : 'Запусков пока нет.';
    if (!data.cells) throw Error('Полного среза по всем 935 МХ пока нет.');
    const addressOrder = new Intl.Collator('ru',{numeric:true});
    cells = data.cells.sort((a,b) => addressOrder.compare(a.mx,b.mx));
    const occupied = cells.filter(cell => cell.items.length).length;
    $('totals').replaceChildren(...[
      ['Проверено МХ',cells.length],['Занято',occupied],['Пусто',cells.length-occupied],
      ['Штук',cells.reduce((sum,cell) => sum+units(cell),0)]
    ].map(([label,count]) => {
      const tile = element('div','');
      tile.append(element('dt',label),element('dd',fmt.format(count)));
      return tile;
    }));
    $('status').textContent = 'Последний полный обход · ' + date.format(new Date(data.ended || data.started)) + ' МСК';
    render();
  } catch (error) {
    if (id === requestId) $('status').textContent = error.message + (cells.length ? ' · Показан ранее загруженный срез.' : '');
  } finally { if (id === requestId) $('reload').disabled = false; }
}
$('search').oninput = render;
$('zone').onchange = render;
$('reload').onclick = load;
$('download').onclick = () => {
  const term = $('search').value.trim().toLocaleLowerCase('ru');
  const rows = shown.flatMap(cell => cell.items.filter(item => !term || cell.mx.includes(term) ||
    [item.name,item.barcode,item.article].some(value => String(value ?? '').toLocaleLowerCase('ru').includes(term)))
    .map(item => [cell.mx,'',item.barcode,item.name,item.quantity,item.article ?? '','']));
  if (rows.length) window.downloadStockXlsx(rows,'Supabase');
};
$('status').textContent = 'Войдите, чтобы увидеть остатки.';
$('reload').disabled = true;
$('login').onsubmit = async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    if (!SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_')) throw Error('Добавьте Publishable key в config.js.');
    const response = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
      method:'POST', headers:{apikey:SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({email:$('email').value.trim(),password:$('password').value})
    });
    if (!response.ok) throw Error('Вход не удался. Проверьте данные учётной записи Supabase Auth.');
    token = (await response.json()).access_token;
    $('login').hidden = true;
    $('logout').hidden = false;
    startScanPolling();
    await load();
  } catch (error) {
    $('status').textContent = error.message;
  } finally { $('password').value = ''; button.disabled = false; }
};
$('logout').onclick = () => {
  requestId++;
  token = undefined;
  stopScanPolling();
  cells = [];
  $('totals').replaceChildren();
  $('run-status').textContent = '';
  if ($('detail').open) $('detail').close();
  $('items').replaceChildren();
  $('cell-title').textContent = '';
  $('cell-summary').textContent = '';
  render();
  $('login').hidden = false;
  $('logout').hidden = true;
  $('reload').disabled = true;
  $('status').textContent = 'Войдите, чтобы увидеть остатки.';
};

let scanPoll;
let lastScan;
const scanButton = $('manual-scan');
const scanStatus = $('manual-status');
const scanProgress = $('manual-progress');

async function scanRpc(name, session) {
  const response = await fetch(SUPABASE_URL + '/rest/v1/rpc/' + name,{
    method:'POST', headers:{apikey:SUPABASE_PUBLISHABLE_KEY,Authorization:'Bearer ' + session,
      'Content-Type':'application/json'},body:'{}'
  });
  if (!response.ok) throw Error(response.status === 401 ? 'Войдите снова.' : 'Не удалось обратиться к очереди обхода.');
  return response.status === 204 ? null : response.json();
}
async function refreshScan() {
  const session = token;
  if (!session) return;
  try {
    const job = await scanRpc('pfc_scan_progress',session);
    if (token !== session) return;
    const active = job?.state === 'queued' || job?.state === 'running';
    scanButton.disabled = active;
    scanProgress.hidden = job?.state !== 'running';
    if (job?.state === 'running') {
      scanProgress.max = job.planned;
      scanProgress.value = job.recorded;
    }
    const labels = {queued:'В очереди',running:'Идёт обход',complete:'Готово',failed:'Обход не завершён'};
    scanStatus.textContent = job ? labels[job.state] +
      (job.state === 'queued' ? '' : ' · ' + job.recorded + ' из ' + job.planned + ' · ошибок ' + job.errors) : '';
    const becameComplete = lastScan && job?.state === 'complete' &&
      (lastScan.id !== job.id || lastScan.state !== job.state);
    lastScan = job;
    if (becameComplete) await load();
  } catch (error) {
    if (token === session) {scanButton.disabled = true; scanStatus.textContent = error.message;}
  }
}
function startScanPolling() {
  scanButton.hidden = false;
  scanButton.disabled = true;
  refreshScan();
  scanPoll = setInterval(refreshScan,10000);
}
function stopScanPolling() {
  clearInterval(scanPoll);
  lastScan = undefined;
  scanButton.hidden = true;
  scanProgress.hidden = true;
  scanStatus.textContent = '';
}
scanButton.onclick = async () => {
  const session = token;
  if (!session) return;
  scanButton.disabled = true;
  try { await scanRpc('request_pfc_scan',session); await refreshScan(); }
  catch (error) { if (token === session) {scanButton.disabled = false; scanStatus.textContent = error.message;} }
};
