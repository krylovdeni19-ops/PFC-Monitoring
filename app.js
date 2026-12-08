const $ = id => document.getElementById(id);
const address = $('reader');
const status = $('status');
const search = $('search');
let rows = [];
let stockSource = localStorage.getItem('pfc-stock-source') === 'google' ? 'google' : 'supabase';
let googleStockMetadata = [];
let stockPage = 0;
const stockPageSize = 60;

function showReadStatus(message, state = 'error') {
  for (const element of [status, $('read-status')]) element.dataset.state = state;
  status.textContent = message;
  $('read-status').textContent = message;
}
const stockFilter = $('stock-filter');
const storeFilter = $('store-filter');
const exportStoreStock = $('export-store-stock');
exportStoreStock.addEventListener('click', () => {
  const key = storeFilter.value;
  if (!key.startsWith('store:')) return;
  const stock = rows.filter(row => row[1] === 'С товаром' && storeKey(row) === key);
  if (stock.length) window.downloadStockXlsx(stock, storeName(stock[0]));
});
address.value = localStorage.getItem('pfc-reader-url') || '';
$('read-settings').open = !address.value;
$('connect').onsubmit = event => {
  event.preventDefault();
  if (document.documentElement.dataset.pfcExtension !== 'ready') {
    showReadStatus('Включите расширение ПФЦ и обновите страницу. Для просмотра откройте «Остатки → Данные склада».', 'warning');
    return;
  }
  let url;
  try { url = mobileReaderAddress(address.value).href; }
  catch (error) { showReadStatus(error.message); return; }
  address.value = url;
  mobileReaderInput.value = url;
  localStorage.setItem('pfc-reader-url', url);
  showReadStatus('Загружаем остатки… Если Google запросит вход, подтвердите его в открывшейся вкладке.', 'loading');
  window.dispatchEvent(new CustomEvent('pfc:connect', {detail: url}));
};
function storeName(row) {
  return row[1] === 'С товаром' ? String(row[6]).trim() : '';
}

const unknownStore = 'unknown';
const unknownStoreLabel = 'Магазин не определён';

function storeKey(row) {
  const name = storeName(row);
  return name ? 'store:' + name : unknownStore;
}

function updateStoreFilter() {
  const previous = storeFilter.value;
  const stores = [...new Set(rows.map(storeName).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ru', {numeric: true}));
  storeFilter.replaceChildren(new Option('Все магазины', ''),
    ...stores.map(name => new Option(name, 'store:' + name)));
  if (rows.some(row => row[1] === 'С товаром' && !storeName(row))) {
    storeFilter.add(new Option(unknownStoreLabel, unknownStore));
  }
  storeFilter.value = [...storeFilter.options].some(option => option.value === previous) ? previous : '';
}

let packageLitres = new Map();
const litreFormat = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 6});
function addVolume(sum, row) {
  const count = Number(row[4]) || 0;
  const unit = packageLitres.get(String(row[5]).trim());
  if (unit) sum.litres += unit * count;
  else sum.missing += count;
  return sum;
}
function volumeOf(items) {
  return items.reduce(addVolume, {litres: 0, missing: 0});
}
function volumeText(sum) {
  const known = sum.missing && !sum.litres ? '—' : litreFormat.format(sum.litres) + ' л';
  return known + (sum.missing ? ' · без габаритов: ' + sum.missing + ' шт.' : '');
}
function summarizeStores(stock) {
  const groups = new Map();
  for (const row of stock) {
    if (row[1] !== 'С товаром') continue;
    const key = storeKey(row);
    if (!groups.has(key)) {
      groups.set(key, {key, name: storeName(row) || unknownStoreLabel, locations: new Set(), articles: new Set(), litres: 0, missing: 0, units: 0});
    }
    const group = groups.get(key);
    group.locations.add(row[0]);
    const article = String(row[5]).trim();
    if (/^[1-9]\d*$/.test(article)) group.articles.add(article);
    addVolume(group, row);
    group.units += Number(row[4]) || 0;
  }
  return [...groups.values()].sort((a, b) => b.units - a.units || a.name.localeCompare(b.name, 'ru'));
}

function showStoreStock(key) {
  search.value = '';
  stockFilter.value = '';
  storeFilter.value = key;
  resetStockPage();
  if (location.hash !== '#stock-view') history.pushState(null, '', '#stock-view');
  showView();
  $('stock').scrollIntoView();
  storeFilter.focus({preventScroll: true});
}

function labelMobileCells(row, labels) {
  labels.forEach((label, index) => {
    if (label) row.cells[index].dataset.mobileLabel = label;
  });
}

function tableSort(group, initialKey, render) {
  const state = {key: initialKey, direction: -1};
  const buttons = [...document.querySelectorAll('[data-sort-group="' + group + '"]')];
  function updateHeaders() {
    for (const button of buttons) {
      const header = button.closest('th');
      if (button.dataset.sortKey === state.key) {
        header.setAttribute('aria-sort', state.direction === 1 ? 'ascending' : 'descending');
      } else {
        header.removeAttribute('aria-sort');
      }
    }
  }
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const key = button.dataset.sortKey;
      state.direction = key === state.key ? -state.direction : -1;
      state.key = key;
      updateHeaders();
      render();
    });
  }
  updateHeaders();
  return state;
}

const summarySort = tableSort('summary', 'units', renderStoreSummary);
const demandSort = tableSort('demand', '', renderDemandRanking);

function renderStoreSummary() {
  const groups = summarizeStores(rows);
  const keys = new Set(groups.map(group => group.key));
  for (const {items} of storeDeclines) {
    for (const [name] of items) {
      const key = 'store:' + name;
      if (keys.has(key)) continue;
      keys.add(key);
      groups.push({key, name, locations: new Set(), articles: new Set(), litres: 0, missing: 0, units: 0});
    }
  }
  const value = group => ['units','litres'].includes(summarySort.key) ? group[summarySort.key] : group[summarySort.key].size;
  groups.sort((a, b) => summarySort.direction * (value(a) - value(b)) || a.name.localeCompare(b.name, 'ru'));
  const format = new Intl.NumberFormat('ru-RU');
  $('store-summary-status').textContent = groups.length
    ? 'Магазинов: ' + format.format(groups.filter(group => group.key !== unknownStore).length) +
      ' · Один МХ может учитываться у нескольких магазинов.'
    : 'В загруженных остатках нет товаров.';
  $('store-summary-table').hidden = !groups.length;
  const body = document.createDocumentFragment();
  for (const group of groups) {
    const tr = document.createElement('tr');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'stock-map-link';
    button.textContent = group.name;
    button.addEventListener('click', () => {
      if (group.key === unknownStore) showStoreStock(group.key);
      else openStoreDetails(group.key, group.name);
    });
    tr.insertCell().append(button);
    for (const count of [group.locations.size, group.articles.size, group.units]) {
      tr.insertCell().textContent = format.format(count);
    }
    tr.insertCell().textContent = volumeText(group);
    labelMobileCells(tr, ['', 'МХ с товаром', 'Уникальных НМ', 'Всего штук', 'Объём']);
    body.append(tr);
  }
  $('store-summary-rows').replaceChildren(body);
}

function stockArticleLink(field) {
  const article = String(field).trim();
  if (!/^[1-9]\d*$/.test(article)) return null;
  const link = document.createElement('a');
  link.className = 'stock-article-link';
  link.href = 'https://www.wildberries.ru/catalog/' + article + '/detail.aspx';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = article;
  return link;
}

function renderStock() {
  exportStoreStock.hidden = !storeFilter.value.startsWith('store:');
  const term = search.value.trim().toLocaleLowerCase('ru');
  const found = rows.filter(row => (!stockFilter.value || row[1] === stockFilter.value) &&
    (!storeFilter.value || (row[1] === 'С товаром' && storeKey(row) === storeFilter.value)) &&
    ([0, 2, 3].some(index => String(row[index]).toLocaleLowerCase('ru').includes(term)) ||
      String(row[5]).trim() === term));
  const count = found.reduce((total, row) => total + (Number(row[4]) || 0), 0);
  const locations = new Set(found.map(row => row[0])).size;
  $('count').textContent = 'МХ: ' + locations + ' · Строк: ' + found.length + ' · Всего: ' + count + ' шт. · Объём: ' + volumeText(volumeOf(found.filter(row => row[1] === 'С товаром')));
  const pageCount = Math.max(1, Math.ceil(found.length / stockPageSize));
  stockPage = Math.min(stockPage, pageCount - 1);
  $('stock-empty').hidden = found.length > 0;
  $('stock-empty').textContent = rows.length ? 'По этим фильтрам ничего не найдено.' : 'В сохранённом отчёте пока нет остатков.';
  $('stock-results').hidden = !found.length;
  $('stock-pages').hidden = pageCount === 1;
  $('stock-page').textContent = (stockPage + 1) + ' из ' + pageCount;
  $('stock-prev').disabled = stockPage === 0;
  $('stock-next').disabled = stockPage === pageCount - 1;
  $('stock-results').scrollTop = 0;
  const body = document.createDocumentFragment();
  const offset = stockPage * stockPageSize;
  for (const row of found.slice(offset, offset + stockPageSize)) {
    const tr = document.createElement('tr');
    row.forEach((field, index) => {
      const cell = tr.insertCell();
      if (index === 0 && /^\d{2,3}\.\d{2}\.\d{2,3}$/.test(field)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'stock-map-link';
        button.textContent = field;
        button.setAttribute('aria-label', 'Открыть МХ ' + field + ' на карте склада');
        button.addEventListener('click', () => showStockLocation(field));
        cell.append(button);
        return;
      }
      const link = index === 5 ? stockArticleLink(field) : null;
      if (link) {
        const article = link.textContent;
        const lookup = document.createElement('button');
        lookup.type = 'button';
        lookup.className = 'stock-seller-link';
        lookup.textContent = 'Найти продавца';
        lookup.setAttribute('aria-label', 'Найти продавца по артикулу ' + article);
        lookup.addEventListener('click', () => openSellerDetails(article));
        cell.append(link, lookup);
        return;
      }
      if (index !== 1) {
        cell.textContent = field;
        return;
      }
      const pill = document.createElement('span');
      pill.className = field === 'С товаром' ? 'pill occupied' : 'pill';
      pill.textContent = field;
      cell.append(pill);
    });
    const volumeCell = tr.insertCell();
    volumeCell.dataset.mobileLabel = 'Объём';
    volumeCell.textContent = row[1] === 'С товаром' ? volumeText(volumeOf([row])) : '—';
    body.append(tr);
  }
  document.querySelector('#stock tbody').replaceChildren(body);
}
function resetStockPage() {
  stockPage = 0;
  renderStock();
}
search.addEventListener('input', resetStockPage);
stockFilter.addEventListener('change', resetStockPage);
storeFilter.addEventListener('change', resetStockPage);
for (const [id, step] of [['stock-prev', -1], ['stock-next', 1]]) {
  $(id).onclick = () => {
    stockPage += step;
    renderStock();
    $('stock-results').focus({preventScroll: true});
    $('stock-results').scrollIntoView({block: 'start'});
  };
}
window.addEventListener('pfc:status', event => showReadStatus(event.detail));
function acceptStock(data, source = 'google') {
  if (!Array.isArray(data) || !data.every(row => Array.isArray(row) && row.length === 8 &&
      row.every(field => typeof field === 'string' || typeof field === 'number'))) {
    return false;
  }
  if (source === 'google') googleStockMetadata = data;
  if (source !== stockSource) return true;
  rows = data;
  stockStores = new Map();
  for (const row of rows) {
    const name = storeName(row);
    if (!name) continue;
    const barcode = String(row[2]);
    if (!stockStores.has(barcode)) stockStores.set(barcode, name);
    else if (stockStores.get(barcode) !== name) stockStores.set(barcode, '');
  }
  if (displayedComparison) renderChanges(displayedComparison);
  updateStoreFilter();
  renderStoreSummary();
  renderDashboardStores();
  $('stock').hidden = false;
  $('summary').hidden = false;
  showReadStatus('Остатки загружены. МХ в отчёте: ' + new Set(rows.map(row => row[0])).size, 'ok');
  renderSummary();
  mapLoaded = true;
  renderWarehouseMap();
  resetStockPage();
  return true;
}
window.addEventListener('pfc:result', event => {
  if (!acceptStock(event.detail)) showReadStatus('Не удалось прочитать формат отчёта. Проверьте версию проекта чтения.');
});
$('import-stock').onsubmit = event => {
  event.preventDefault();
  const field = $('stock-data');
  try {
    const packet = JSON.parse(field.value);
    if (packet?.type !== 'pfc-stock-v1' || !acceptStock(packet.rows)) throw new Error();
    field.value = '';
    event.currentTarget.closest('details').open = false;
  } catch {
    showReadStatus('Формат не распознан. Скопируйте данные целиком со страницы Apps Script.', 'error');
  }
};

const writer = $('writer');
const scanAddresses = $('scan-addresses');
scanAddresses.value = localStorage.getItem('pfc-scan-addresses') || '';
writer.value = localStorage.getItem('pfc-writer-url') || '';
writer.addEventListener('change', () => localStorage.setItem('pfc-writer-url', writer.value.trim()));

function renderSummary() {
  const cells = new Map();
  const barcodes = new Set();
  let total = 0;
  let latest = '';
  let latestKey = '';
  for (const [mx, result, barcode, , quantity, , , checkedAt] of rows) {
    cells.set(mx, result);
    if (barcode) barcodes.add(barcode);
    total += Number(quantity) || 0;
    const match = String(checkedAt).match(/^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2}:\d{2})$/);
    if (match) {
      const key = match[3] + match[2] + match[1] + match[4];
      if (key > latestKey) { latestKey = key; latest = checkedAt; }
    }
  }
  const occupied = [...cells.values()].filter(result => result === 'С товаром').length;
  const summary = $('summary');
  const transactionsCard = $('transactions-card');
  summary.replaceChildren();
  for (const [name, value] of [['МХ в отчёте', cells.size], ['С товаром', occupied],
    ['Пустых МХ', cells.size - occupied], ['Баркодов', barcodes.size], ['Всего штук', total]]) {
    const card = document.createElement('div');
    const number = document.createElement('strong');
    number.textContent = value.toLocaleString('ru');
    card.append(number, document.createTextNode(name));
    summary.append(card);
  }
  summary.append(transactionsCard);
  if (latest) {
    const time = document.createElement('p');
    time.textContent = 'Последняя проверка по МСК: ' + latest;
    summary.append(time);
  }
}

function sendWarehouse(action, detail) {
  window.dispatchEvent(new CustomEvent(action, {detail}));
}

function showScanError(message) {
  const error = $('scan-error');
  error.textContent = message;
  error.hidden = !message;
}
const scanZone = $('scan-zone');
const savedScanZone = localStorage.getItem('pfc-scan-zone');
scanZone.value = ['warehouse', 'racks', 'pallets', 'custom'].includes(savedScanZone)
  ? savedScanZone : scanAddresses.value.trim() ? 'custom' : 'warehouse';
function updateScanZone() {
  scanAddresses.disabled = scanZone.value !== 'custom';
  localStorage.setItem('pfc-scan-zone', scanZone.value);
}
scanZone.addEventListener('change', updateScanZone);
updateScanZone();

function startWarehouse(retry) {
  const zone = scanZone.value;
  showScanError('');
  if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
    $('progress').textContent = 'Установите расширение ПФЦ 1.2.9 и обновите страницу.';
    return;
  }
  if (!address.validity.valid) {
    location.hash = 'settings';
    $('read-settings').open = true;
  }
  if (!writer.value.trim() || !writer.validity.valid) {
    location.hash = 'settings';
    $('scan-settings').open = true;
  }
  if (!address.reportValidity() || !writer.value.trim() || !writer.reportValidity()) {
    $('scan-settings').open = true;
    $('progress').textContent = 'Укажите ссылки чтения и записи Apps Script.';
    return;
  }
  localStorage.setItem('pfc-writer-url', writer.value.trim());
  localStorage.setItem('pfc-reader-url', address.value.trim());
  localStorage.setItem('pfc-scan-addresses', scanAddresses.value);
  const usesCatalog = ['warehouse', 'racks', 'pallets'].includes(zone) && !retry;
  if (usesCatalog && !locationCatalog) {
    showScanError('Сначала загрузите справочник через «Загрузить сохранённые остатки».');
    return;
  }
  const catalog = usesCatalog ? locationCatalog.filter(([mx, active]) => active &&
    (zone === 'warehouse' || (zone === 'pallets') === mx.startsWith('01.01.')))
    .map(([mx]) => mx) : undefined;
  if (catalog && !catalog.length) {
    showScanError('В выбранной зоне нет активных МХ.');
    return;
  }
  $('progress').textContent = 'Запускаем обход…';
  sendWarehouse('pfc:scan', {reader: address.value, writer: writer.value, addresses: scanAddresses.value, zone, catalog, retry});
}
$('scan').onclick = () => startWarehouse(false);
$('retry-scan').onclick = () => startWarehouse(true);
$('retry-save').onclick = () => sendWarehouse('pfc:scan-save', {reader: address.value.trim(), writer: writer.value.trim()});

function pollWarehouse() {
  if (!document.hidden && document.documentElement.dataset.pfcWarehouse === 'ready') sendWarehouse('pfc:scan-state');
}
window.addEventListener('pfc:scan-error', event => showScanError(event.detail));
function warehouseEta(job) {
  if (job.phase !== 'scan' || job.checked >= job.total) return '';
  if (job.checked < Math.min(4, job.total) || !Number.isFinite(job.wbMs) || job.wbMs <= 0) {
    return ' · Оцениваем время';
  }
  const remaining = job.total - job.checked;
  const pending = Math.max(0, job.savedCells - (job.committed || 0));
  const writes = job.resumable ? Math.ceil((remaining + pending) / 50) : 1;
  const completedWrites = Math.ceil((job.committed || 0) / 50);
  const writeMs = completedWrites && Number.isFinite(job.googleMs) ? job.googleMs / completedWrites : 0;
  const seconds = Math.ceil((remaining * job.wbMs / job.checked + writes * writeMs) / 1000);
  const minutes = Math.floor(seconds / 60);
  const duration = (minutes ? minutes + ' мин ' : '') + seconds % 60 + ' с';
  return ' · Осталось ≈ ' + duration + (writeMs ? '' : ' до окончания проверки WB');
}

window.addEventListener('pfc:scan-accepted', () => {
  $('progress').textContent = 'Сервер принял запуск. Ход проверки — в общем статусе.';
  pollSharedScan();
});
let localScanId;
window.addEventListener('pfc:scan-progress', ({detail: job}) => {
  if (!job) return;
  localScanId = job.statusId;
  const active = ['scan', 'save'].includes(job.phase);
  $('scan').disabled = active;
  const indicator = $('run-progress');
  indicator.hidden = !active;
  indicator.max = job.total || 1;
  indicator.value = job.checked;
  $('retry-scan').hidden = job.phase !== 'done' || !job.failed.length;
  $('retry-save').hidden = !['error', 'interrupted'].includes(job.phase) || (!job.savedCells && !job.resumable);
  $('retry-save').textContent = job.resumable ? 'Продолжить обход' : 'Повторить запись';
  const percent = job.total > 0 ? Math.floor(100 * job.checked / job.total) : 0;
  const tally = 'Проверено: ' + job.checked + ' из ' + job.total + ' МХ (' + percent + '%)' +
    ' · Успешно: ' + job.savedCells + ' · Проблемных: ' + job.failed.length;
  const label = {
    scan: 'Проверяем ' + (job.current || 'МХ'), save: 'Записываем обход в Google Таблицу',
    done: job.savedCells ? 'Обход записан' : 'Обход завершён. Новых результатов нет', error: 'Операция остановилась', interrupted: 'Обход прерван'
  };
  const seconds = ms => (ms / 1000).toLocaleString('ru-RU', {maximumFractionDigits: 1}) + ' с';
  const timing = Number.isFinite(job.wbMs) && Number.isFinite(job.googleMs)
    ? ' · WB: ' + seconds(job.wbMs) + ' · Google: ' + seconds(job.googleMs) : '';
  $('progress').textContent = label[job.phase] + '. ' + tally + warehouseEta(job) + timing + (job.error ? '. ' + job.error : '');
  $('shared-scan-write-error').textContent = job.sharedStatusError ? 'Общий статус не записан. ' + job.sharedStatusError : '';
  const issues = $('issues');
  issues.hidden = !job.failed.length;
  issues.querySelector('ul').replaceChildren(...job.failed.map(item => {
    const li = document.createElement('li');
    li.textContent = item.mx + ' · ' + item.error;
    return li;
  }));
});
setInterval(pollWarehouse, 1500);
pollWarehouse();

function pollSharedScan() {
  if (!address.value || document.hidden || document.documentElement.dataset.pfcSharedScan !== 'ready') return;
  sendWarehouse('pfc:connect', {url: address.value.trim(), background: true, statusOnly: true});
}

let lastServerPing = 0;
let presenceReadFailed = false;
function renderServerPresence() {
  const age = Date.now() - lastServerPing;
  const state = presenceReadFailed ? 'warning' : !lastServerPing ? 'waiting' : age > 300000 ? 'late' : 'ok';
  const labels = {waiting: 'ожидаем первый сигнал', warning: 'ошибка чтения', ok: 'на связи', late: 'сигнала нет более 5 минут'};
  const time = lastServerPing ? new Date(lastServerPing).toLocaleTimeString('ru-RU', {timeZone: 'Europe/Moscow'}) : '';
  const line = $('server-presence');
  const message = 'Связь с сервером: ' + labels[state] + (time ? ' · последний сигнал ' + time + ' МСК' : '');
  if (line.textContent !== message) line.textContent = message;
  line.dataset.state = state;
}
setInterval(renderServerPresence, 15000);
let operations = {};
function renderOperations() {
  const duration = ms => Math.floor(Math.max(0,ms)/60000)+' мин '+Math.floor(Math.max(0,ms)/1000)%60+' с';
  for (const [type,id] of [['seller.find','seller-op'],['pfc.transactions','transaction-op']]) {
    const panel=$(id), op=operations[type];
    panel.hidden=!op;
    if (!op) continue;
    const finished=op.done===op.total;
    const elapsed=(finished ? op.end : Date.now())-(op.start || op.created);
    const eta=op.done && op.start ? elapsed/op.done*(op.total-op.done) :
      op.start && op.estimate ? Math.max(0,op.estimate-elapsed) : null;
    panel.querySelector('p').textContent=(finished?'Завершено':op.active?'В работе':'В очереди')+
      ' · '+op.done+' из '+op.total+' · Ошибок: '+op.failed+' · '+
      (op.start?'Прошло: ':'Ожидание: ')+duration(elapsed)+' · Запись в Google суммарно: '+duration(op.writeMs || 0)+
      (finished?'':eta==null?' · ETA: оцениваем':' · Осталось ≈ '+duration(eta));
    const bar=panel.querySelector('progress');
    bar.max=op.total;
    if(op.active && op.total===1 && !op.done) bar.removeAttribute('value');
    else bar.value=op.done;
  }
}
setInterval(renderOperations,1000);
let lastSharedScan = null;
window.addEventListener('pfc:shared-scan', ({detail}) => {
  if (!detail.error) operations=detail.scanStatus?.operations || {};
  renderOperations();
  const previous = lastSharedScan;
  if (!detail.error) lastSharedScan = detail.scanStatus;
  if (!detail.error && previous && lastSharedScan?.phase === 'done' &&
      (previous.id !== lastSharedScan.id || previous.phase !== 'done') && lastSharedScan.id !== localScanId) {
    autoLoad();
  }
  const job = lastSharedScan;
  presenceReadFailed = Boolean(detail.error);
  if (!presenceReadFailed) lastServerPing = Number(job?.serverPing) || 0;
  renderServerPresence();
  const panel = $('shared-scan');
  const title = $('shared-scan-title');
  const summary = $('shared-scan-detail');
  const bar = $('shared-scan-progress');
  panel.hidden = false;
  bar.hidden = true;
  if (!job?.phase) {
    title.textContent = detail.error ? 'Статус обхода недоступен' : 'Общий статус обхода МХ';
    summary.textContent = detail.error || 'Данных об обходе пока нет.';
    return;
  }
  if (job.source === 'server' && !localScanId) {
    $('retry-scan').hidden = !(job.phase === 'done' && job.failed > 0);
    $('retry-save').hidden = !(job.phase === 'error' || (['scan','save'].includes(job.phase) && Date.now()-job.updated > 180000));
  }
  const working = job.phase === 'scan' || job.phase === 'save';
  const stale = working && Date.now() - job.updated > 180000;
  title.textContent = stale ? 'Обход давно не передавал статус' : {
    scan: 'Идёт проверка МХ', save: 'Идёт запись результатов', done: 'Обход завершён', error: 'Обход остановился'
  }[job.phase];
  const checkedAt = new Date(job.updated).toLocaleString('ru-RU', {timeZone: 'Europe/Moscow'});
  const source = {server: 'Сервер', computer: 'Другой компьютер'}[job.source] || 'Устройство неизвестно';
  summary.textContent = `Устройство: ${source} · Проверено ${job.checked} из ${job.total} МХ · Проблемных: ${job.failed} · ${checkedAt} МСК` +
    (detail.error ? ' · Связь с Google недоступна, показан последний статус' : '');
  bar.hidden = !working || stale;
  bar.max = job.total;
  bar.value = job.checked;
});
setInterval(pollSharedScan, 45000);
window.addEventListener('load', pollSharedScan, {once: true});
document.addEventListener('visibilitychange', () => { pollWarehouse(); pollSharedScan(); });

function autoLoad() {
  if (!address.value || document.documentElement.dataset.pfcExtension !== 'ready') return;
  if (stockSource === 'google') showReadStatus('Загружаем последний сохранённый отчёт…', 'loading');
  sendWarehouse('pfc:connect', {url: address.value, background: true});
}
window.addEventListener('load', autoLoad, {once: true});

function possibleMovement(item) {
  return item.now === item.was &&
    item.cells.some(cell => cell.now > cell.was) &&
    item.cells.some(cell => cell.now < cell.was);
}

function summarizeChanges(products) {
  let gained = 0;
  let lost = 0;
  let moves = 0;
  for (const item of products) {
    const delta = item.now - item.was;
    gained += Math.max(0, delta);
    lost += Math.max(0, -delta);
    if (possibleMovement(item)) moves++;
  }
  return {gained, lost, net: gained - lost, moves};
}

function formatChange(value) {
  const absolute = Math.abs(value).toLocaleString('ru-RU');
  return value > 0 ? '+' + absolute : value < 0 ? '−' + absolute : absolute;
}

let displayedComparison;
let historicalStores = new Map();
let stockStores = new Map();

function changeStore(item) {
  const barcode = String(item.barcode);
  const stores = historicalStores.has(barcode) ? historicalStores : stockStores;
  return stores.get(barcode) || unknownStoreLabel;
}

function selectChanges(products, search, kind) {
  const query = search.trim().toLocaleLowerCase('ru');
  return products.filter(item => {
    if (kind === 'gain' && item.now <= item.was) return false;
    if (kind === 'loss' && item.now >= item.was) return false;
    if (kind === 'move' && !possibleMovement(item)) return false;
    return [item.barcode, item.name, changeStore(item), ...item.cells.map(cell => cell.mx)]
      .some(value => String(value).toLocaleLowerCase('ru').includes(query));
  });
}

function renderChanges(report) {
  displayedComparison = report;
  $('changes-tools').hidden = true;
  $('changes-visible').textContent = '';
  const status = $('changes-status');
  const body = $('changes-rows');
  const missing = $('changes-missing');
  body.replaceChildren();
  $('changes-totals').hidden = true;
  missing.hidden = true;
  $('changes-table').hidden = true;
  if (!report || report.unavailable || report.error || !Array.isArray(report.products) || !Array.isArray(report.missing)) {
    status.textContent = report?.error || (report?.unavailable
      ? 'В журнале пока нет полного обхода с подтверждёнными результатами.'
      : 'Для сравнения обновите расширение и приложение чтения.');
    return;
  }
  status.textContent = (report.manual ? 'Выбранный обход: ' : 'Обход по ') + report.to + ' МСК · Сопоставлено МХ: ' + report.checked +
    (report.from ? (report.manual ? ' · Сравнение с ' : ' · Предыдущие замеры по ') + report.from + ' МСК' : '') +
    ' · Товаров с изменениями: ' + report.products.length;
  missing.hidden = !report.missing.length;
  missing.textContent = 'МХ без пары для сравнения: ' + report.missing.join(', ');
  if (report.checked > 0) {
    const {gained, lost, net, moves} = summarizeChanges(report.products);
    $('changes-gained').textContent = formatChange(gained);
    $('changes-lost').textContent = formatChange(-lost);
    $('changes-net').textContent = formatChange(net);
    $('changes-moves').textContent = moves.toLocaleString('ru-RU');
    $('changes-totals').hidden = false;
  }
  $('changes-tools').hidden = !report.products.length;
  const filtered = selectChanges(report.products, $('changes-search').value, $('changes-kind').value);
  $('changes-visible').textContent = 'Показано: ' + filtered.length + ' из ' + report.products.length;
  $('changes-export').disabled = !filtered.length;
  $('changes-table').hidden = !filtered.length;
  for (const item of filtered) {
    const row = body.insertRow();
    const delta = item.now - item.was;
    for (const value of [item.barcode, item.name, changeStore(item), item.was, item.now, delta > 0 ? '+' + delta : delta]) {
      row.insertCell().textContent = value;
    }
    const list = document.createElement('details');
    const title = document.createElement('summary');
    title.textContent = possibleMovement(item) ? 'Возможное перемещение' : 'МХ: ' + item.cells.length;
    list.append(title);
    for (const cell of item.cells) {
      const line = document.createElement('div');
      line.textContent = cell.mx + ' · ' + cell.was + ' → ' + cell.now;
      list.append(line);
    }
    row.insertCell().append(list);
    labelMobileCells(row, ['Баркод', '', 'Магазин', 'Было', 'Стало', 'Разница']);
  }
}

function changesCsv(report, products) {
  const escape = value => {
    const text = String(value ?? '');
    const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const records = [['Ранний замер МСК', 'Поздний замер МСК', 'Баркод', 'Название', 'Магазин', 'Было', 'Стало',
    'Разница', 'Изменения по МХ', 'Возможное перемещение']];
  for (const item of products) {
    records.push([report.from, report.to, item.barcode, item.name, changeStore(item), item.was, item.now, item.now - item.was,
      item.cells.map(cell => cell.mx + ': ' + cell.was + ' → ' + cell.now).join(', '),
      possibleMovement(item) ? 'Да' : '']);
  }
  return '\uFEFF' + records.map(row => row.map(escape).join(';')).join('\r\n');
}

for (const [id, event] of [['changes-search', 'input'], ['changes-kind', 'change']]) {
  $(id).addEventListener(event, () => renderChanges(displayedComparison));
}
$('changes-export').onclick = () => {
  if (!displayedComparison?.products) return;
  const selected = selectChanges(displayedComparison.products, $('changes-search').value, $('changes-kind').value);
  if (!selected.length) return;
  const file = new Blob([changesCsv(displayedComparison, selected)], {type: 'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pfc-izmeneniya.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

let automaticReport;
let scanHistory = [];
let trendSummary;
const historyMode = $('history-mode');
const historyFrom = $('history-from');
const historyTo = $('history-to');

function compareSavedScans(before, after) {
  const previous = new Map(before.cells);
  const latest = new Map(after.cells);
  const scopeFor = (scan, checked) => scan.scope ?? checked.keys();
  const expected = [...new Set([...scopeFor(before, previous), ...scopeFor(after, latest)])];
  const missing = expected.filter(mx => !previous.has(mx) || !latest.has(mx)).sort();
  const products = new Map();
  let checked = 0;
  for (const [mx, current] of latest) {
    if (!previous.has(mx)) continue;
    checked++;
    const oldByCode = new Map(previous.get(mx).map(item => [item[0], item]));
    const newByCode = new Map(current.map(item => [item[0], item]));
    for (const barcode of new Set([...oldByCode.keys(), ...newByCode.keys()])) {
      const oldItem = oldByCode.get(barcode);
      const newItem = newByCode.get(barcode);
      const was = oldItem?.[2] ?? 0;
      const now = newItem?.[2] ?? 0;
      if (!products.has(barcode)) products.set(barcode, {
        barcode, name: (newItem || oldItem)[1], was: 0, now: 0, cells: []
      });
      const product = products.get(barcode);
      product.was += was;
      product.now += now;
      if (was !== now) product.cells.push({mx, was, now});
    }
  }
  const changed = [...products.values()].filter(item => item.cells.length)
    .sort((a, b) => Math.abs(b.now - b.was) - Math.abs(a.now - a.was));
  return {manual: true, from: before.stamp, to: after.stamp, checked, missing, products: changed};
}

function renderHistory() {
  const manual = historyMode.value === 'manual';
  $('history-selection').hidden = !manual;
  if (!manual) {
    renderChanges(automaticReport);
    return;
  }
  const earlier = scanHistory.findIndex(item => item.id === historyFrom.value);
  const later = scanHistory.findIndex(item => item.id === historyTo.value);
  if (later < 0 || earlier <= later) {
    renderChanges({error: 'Выберите два разных обхода. Первый должен быть раньше второго.'});
    return;
  }
  renderChanges(compareSavedScans(scanHistory[earlier], scanHistory[later]));
}

$('history-form').addEventListener('submit', event => event.preventDefault());
for (const field of [historyMode, historyFrom, historyTo]) field.addEventListener('change', renderHistory);
window.addEventListener('pfc:changes', ({detail: report}) => {
  packageLitres = new Map(report?.packageLitres || []);
  renderStock();
  renderWarehouseMap();
  const openAddress = $('map-details').dataset.address;
  if ($('map-details').open && openAddress) openMapCell(openAddress);
  historicalStores = new Map(report?.barcodeStores ?? []);
  automaticReport = report;
  renderMaxActivity(report?.maxActivity);
  statsSnapshots = (report?.dailyTrend || []).filter(day => Array.isArray(day.storeProducts));
  storeDeclines = report?.storeDeclines ?? [];
  renderDemandRanking();
  updateReplenishment(report?.replenishment);
  renderStoreSummary();
  if (storeDetails.open) renderStoreDetails();
  scanHistory = report?.snapshots ?? [];
  trendSummary = report?.dailyTrend;
  $('history-form').hidden = scanHistory.length < 2;
  if (scanHistory.length < 2) historyMode.value = 'auto';
  for (const [select, fallback] of [[historyFrom, 1], [historyTo, 0]]) {
    const selected = select.value;
    select.replaceChildren(...scanHistory.map(item => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.stamp + (item.scope ? ' · МХ: ' + item.cells.length + '/' + item.scope.length : ' · МХ: ' + item.cells.length);
      return option;
    }));
    select.value = scanHistory.some(item => item.id === selected)
      ? selected : scanHistory[fallback]?.id ?? '';
  }
  renderHistory();
  updateTrendOptions();
  renderTrend();
});

let locationCatalog = null;
const mapZone = $('map-zone');
let mapLoaded = false;
let mapCells = new Map();
const addressPart = number => String(number).padStart(2, '0');

function warehouseGroups() {
  if (locationCatalog) {
    const groups = new Map();
    const pallets = mapZone.value === 'pallets';
    for (const [mx, active] of locationCatalog) {
      if (!active || pallets !== mx.startsWith('01.01.')) continue;
      const [rack, shelf, cell] = mx.split('.');
      const group = pallets ? Math.floor((Number(cell) - 1) / 25) : Number(rack);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push([mx, pallets ? cell : shelf + '.' + cell]);
    }
    return [...groups].sort(([a], [b]) => a - b).map(([group, locations]) => ({
      title: pallets ? 'Места ' + (group * 25 + 1) + '–' + (group * 25 + 25) : 'Стеллаж ' + addressPart(group),
      locations: locations.sort(([a], [b]) => a.localeCompare(b, 'ru', {numeric: true}))
    }));
  }
  return [];
}

function openMapCell(address) {
  $('map-cell-title').textContent = 'МХ ' + address;
  const entry = mapCells.get(address);
  const state = entry?.state || 'Не проверено';
  $('map-cell-status').textContent = entry?.time ? state + ' · Проверено МСК: ' + entry.time : state;
  const items = entry?.products || [];
  const total = items.reduce((sum, row) => sum + (Number(row[4]) || 0), 0);
  const barcodes = new Set(items.map(row => row[2]).filter(Boolean));
  const format = new Intl.NumberFormat('ru-RU');
  const totals = $('map-cell-totals');
  totals.hidden = !entry;
  totals.textContent = 'Позиций: ' + format.format(items.length) +
    ' · Баркодов: ' + format.format(barcodes.size) +
    ' · Всего: ' + format.format(total) + ' шт. · Объём: ' + volumeText(volumeOf(items));
  const wrap = $('map-products-table');
  wrap.hidden = items.length === 0;
  $('map-cell-empty').hidden = items.length > 0;
  $('map-cell-empty').textContent = entry ? 'В ячейке нет товара.' : 'Данные проверки этой ячейки ещё не загружены.';
  const body = document.createDocumentFragment();
  const byBarcode = new Map();
  for (const row of items) {
    const key = String(row[2]);
    byBarcode.set(key, addVolume(byBarcode.get(key) || {litres: 0, missing: 0}, row));
  }
  for (const row of items) {
    const tr = document.createElement('tr');
    for (const field of [row[3], row[2]]) tr.insertCell().textContent = field || '—';
    const article = tr.insertCell();
    const link = stockArticleLink(row[5]);
    if (link) article.append(link);
    else article.textContent = row[5] || '—';
    tr.insertCell().textContent = storeName(row) || '—';
    tr.insertCell().textContent = format.format(Number(row[4]) || 0);
    const unit = packageLitres.get(String(row[5]).trim());
    tr.insertCell().textContent = unit ? litreFormat.format(unit) : '—';
    tr.insertCell().textContent = volumeText(byBarcode.get(String(row[2])));
    labelMobileCells(tr, ['', 'Баркод', 'Артикул WB', 'Магазин WB', 'Количество', 'Л/ед.', 'Объём БК в МХ']);
    body.append(tr);
  }
  $('map-products').replaceChildren(body);
  wrap.scrollTop = 0;
  wrap.scrollLeft = 0;
  $('map-details').dataset.address = address;
  if (!$('map-details').open) $('map-details').showModal();
}

function stockSnapshotTotals(cells, common) {
  let units = 0;
  let occupied = 0;
  for (const [mx, products] of cells) {
    if (common && !common.has(mx)) continue;
    if (products.length) occupied++;
    for (const product of products) units += Number(product[2]) || 0;
  }
  return {units, occupied};
}

function fullTrendScans(history, catalog) {
  const active = new Set((catalog || []).filter(([, enabled]) => enabled).map(([mx]) => mx));
  if (!active.size) return [];
  return history.filter(scan => {
    const scope = new Set(scan.scope);
    const cells = new Map(scan.cells);
    return scope.size === active.size && cells.size === active.size &&
      [...active].every(mx => scope.has(mx) && cells.has(mx));
  }).reverse();
}

function updateTrendOptions() {
  $('trend-comparison').hidden = scanHistory.length < 2;
  for (const [id, fallback] of [['trend-from', 1], ['trend-to', 0]]) {
    const select = $(id);
    const previous = select.value;
    select.replaceChildren(...scanHistory.map(scan =>
      new Option(scan.stamp + ' · МХ: ' + scan.cells.length, scan.id)));
    select.value = scanHistory.some(scan => scan.id === previous) ? previous : scanHistory[fallback]?.id ?? '';
  }
}

function trendPair() {
  const before = scanHistory.findIndex(scan => scan.id === $('trend-from').value);
  const after = scanHistory.findIndex(scan => scan.id === $('trend-to').value);
  return before > after && after >= 0 ? [scanHistory[before], scanHistory[after]] : null;
}

function scanDay(scan) {
  const match = scan.stamp.match(/^(\d{2})\.(\d{2})\.(\d{4}) /);
  if (!match) return NaN;
  const [, day, month, year] = match.map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}

function dailyTrendScans(scans) {
  const days = new Map();
  for (const scan of scans) {
    const day = scanDay(scan);
    if (Number.isFinite(day)) days.set(day, scan);
  }
  return days;
}

function drawDashboardScale(plot, low, high, format) {
  const step = Math.max(1, Math.ceil((high - low) / 4));
  const ticks = [...new Set([low, ...[1, 2, 3].map(i => low + step * i).filter(value => value < high), high])];
  for (const value of ticks) {
    const tick = document.createElement('div');
    tick.className = 'dashboard-scale-tick';
    tick.style.top = (10 + 80 * (high - value) / (high - low)) + '%';
    tick.textContent = format.format(value);
    tick.setAttribute('aria-hidden', 'true');
    plot.append(tick);
  }
}

function drawTrend(chart, days, values, format, lastDay, period) {
  const firstDay = lastDay - period + 1;
  const date = day => new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit', month: '2-digit', timeZone: 'UTC'
  }).format(day * 86400000);
  const low = 0;
  const high = Math.max(1, ...values.values());
  const recent = [];
  const plot = chart.querySelector('.trend-plot');
  plot.replaceChildren();
  drawDashboardScale(plot, low, high, format);
  let previous;
  const prior = [...days].filter(([day]) => day < firstDay).at(-1);
  const metric = $('trend-metric').value;
  let lastLayout = prior?.[1].layout;
  let lastValue = prior ? prior[1][metric] ?? stockSnapshotTotals(prior[1].cells)[metric] : undefined;
  let label;
  for (let day = firstDay; day <= lastDay; day++) {
    const value = values.get(day);
    const scan = days.get(day);
    const point = {
      x: 14 + 83 * (day - firstDay) / (period - 1),
      y: scan ? 10 + 80 * (high - value) / (high - low) : 94
    };
    if (!scan || lastLayout !== scan.layout) {
      recent.length = 0;
      previous = undefined;
    }
    if (scan) {
      const column = document.createElement('span');
      column.className = 'shipment-column';
      column.style.left = point.x + '%';
      column.style.top = point.y + '%';
      column.style.width = Math.min(7, 62 / period) + '%';
      column.setAttribute('aria-hidden', 'true');
      plot.append(column);
      recent.push(value);
      if (recent.length > 7) recent.shift();
      const average = recent.reduce((sum, item) => sum + item, 0) / recent.length;
      const y = 90 - 80 * average / high;
      if (previous) {
        const line = document.createElement('span');
        line.className = 'trend-segment shipment-average';
        line.style.clipPath = `polygon(${previous.x}% ${previous.y-.6}%, ${point.x}% ${y-.6}%, ${point.x}% ${y+.6}%, ${previous.x}% ${previous.y+.6}%)`;
        plot.append(line);
      }
      previous = {x:point.x, y};
    }
    const delta = lastValue === undefined || !scan || lastLayout !== scan.layout ? '' :
      ' · К предыдущему обходу: ' + new Intl.NumberFormat('ru-RU', {signDisplay: 'exceptZero'}).format(value - lastValue);
    const detail = scan ? scan.stamp + ' МСК · ' + format.format(value) + delta : date(day) + ' · Нет полного обхода';
    const dot = dashboardButton('', () => { $('trend-point-value').textContent = detail; });
    dot.className = scan ? 'trend-point' : 'trend-point trend-missing';
    dot.style.left = point.x + '%';
    dot.style.top = point.y + '%';
    dot.title = detail;
    dot.setAttribute('aria-label', detail);
    dot.addEventListener('focus', () => { $('trend-point-value').textContent = detail; });
    plot.append(dot);

    if (scan) {
      lastValue = value;
      lastLayout = scan.layout;
      label = detail;
    }
  }
  const axis = chart.querySelector('.trend-axis');
  axis.replaceChildren(...[0, ...(period === 7 ? [1, 2, 3, 4, 5] : [7, 14, 21]), period - 1].map(offset => {
    const tick = document.createElement('span');
    tick.textContent = date(firstDay + offset);
    tick.style.left = (14 + 83 * offset / (period - 1)) + '%';
    return tick;
  }));
  $('trend-point-value').textContent = label || 'В выбранном периоде нет полного обхода.';

}

function renderTrend() {
  const metric = $('trend-metric').value;
  const format = new Intl.NumberFormat('ru-RU');
  const days = trendSummary ? new Map(trendSummary.map(scan => [scan.day, scan])) : dailyTrendScans(fullTrendScans(scanHistory, locationCatalog));
  const period = Number($('trend-period').value);
  const lastDay = Math.max(...days.keys(), ...scanHistory.map(scanDay).filter(Number.isFinite));
  const values = new Map([...days].filter(([day]) => day > lastDay - period && day <= lastDay)
    .map(([day, scan]) => [day, scan[metric] ?? stockSnapshotTotals(scan.cells)[metric]]));
  $('trend-status').textContent = scanHistory.length
    ? 'Последний полный обход каждого дня · время МСК'
    : 'Загрузите историю обходов.';
  const chart = $('trend-chart');
  chart.hidden = !Number.isFinite(lastDay);
  if (!chart.hidden) drawTrend(chart, days, values, format, lastDay, period);
  if (days.size >= 2 && !$('trend-from').dataset.manual) {
    const [before, after] = [...days.values()].slice(-2);
    if (scanHistory.some(scan => scan.id === before.id) && scanHistory.some(scan => scan.id === after.id)) {
      $('trend-from').value = before.id;
      $('trend-to').value = after.id;
    }
  }
  const pair = trendPair();
  $('trend-open').disabled = !pair;
  const result = $('trend-result');
  if (!pair) {
    result.textContent = 'Выберите два обхода в хронологическом порядке.';
    return;
  }
  const [before, after] = pair;
  const earlier = new Map(before.cells);
  const later = new Map(after.cells);
  const common = new Set([...earlier.keys()].filter(mx => later.has(mx)));
  const expected = new Set([...(before.scope ?? earlier.keys()), ...(after.scope ?? later.keys()), ...earlier.keys(), ...later.keys()]);
  const coverage = 'Сопоставлено ' + common.size + ' из ' + expected.size + ' МХ';
  if (!common.size) {
    result.textContent = coverage + '. Нет общих проверенных МХ.';
    return;
  }
  const was = stockSnapshotTotals(earlier, common)[metric];
  const now = stockSnapshotTotals(later, common)[metric];
  const delta = new Intl.NumberFormat('ru-RU', {signDisplay: 'exceptZero'}).format(now - was);
  result.textContent = coverage + ' · Было: ' + format.format(was) + ' · Стало: ' + format.format(now) + ' · Разница: ' + delta;
}

for (const id of ['trend-period', 'trend-metric', 'trend-from', 'trend-to']) {
  $(id).addEventListener('change', () => {
    if (id === 'trend-from' || id === 'trend-to') $('trend-from').dataset.manual = 'true';
    renderTrend();
  });
}
$('trend-open').addEventListener('click', () => {
  const pair = trendPair();
  if (!pair) return;
  historyMode.value = 'manual';
  historyFrom.value = pair[0].id;
  historyTo.value = pair[1].id;
  renderHistory();
  location.hash = 'changes';
});

function dashboardButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stock-map-link';
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

function dashboardZoneCounts(catalog, cells) {
  const zones = {pallets: [0, 0, 0], racks: [0, 0, 0]};
  for (const [address, active] of catalog) {
    if (!active) continue;
    const state = cells.get(address)?.state;
    zones[address.startsWith('01.01.') ? 'pallets' : 'racks'][
      state === 'С товаром' ? 0 : state === 'Пусто' ? 1 : 2]++;
  }
  return zones;
}

function renderDashboardZones() {
  renderTrend();
  const container = $('dashboard-zones');
  container.replaceChildren();
  const ready = Boolean(locationCatalog) && mapLoaded;
  $('dashboard-zones-status').hidden = ready;
  const stock = rows.filter(row => row[1] === 'С товаром');
  $('volume-total').textContent = mapLoaded ? volumeText(volumeOf(stock)) : 'Загрузите остатки.';
  const cells = [...mapCells].map(([address, entry]) => ({address, ...volumeOf(entry.products)}))
    .filter(cell => cell.litres > 0).sort((a,b) => b.litres-a.litres).slice(0,5);
  $('volume-cells').replaceChildren(...cells.map(cell => {
    const item = document.createElement('li');
    item.append(dashboardButton(cell.address, () => openMapCell(cell.address)), ' · ' + volumeText(cell));
    return item;
  }));
  $('volume-cells-status').textContent = cells.length ? 'Паллетные и стеллажные места' : 'Нет данных для сравнения.';
  const ranking = summarizeStores(stock).filter(group => group.litres > 0).sort((a,b) => b.litres-a.litres);
  $('volume-ranking').replaceChildren(...ranking.slice(0,5).map(group => {
    const item = document.createElement('li');
    item.textContent = group.name + ' · ' + volumeText(group);
    return item;
  }));
  $('volume-ranking-status').textContent = ranking.length ? 'По известному объёму упаковок' : 'Нет данных для сравнения.';
  if (!ready) return;
  const counts = dashboardZoneCounts(locationCatalog, mapCells);
  for (const [zone, label] of [['pallets', 'Паллетные места'], ['racks', 'Стеллажи']]) {
    const values = counts[zone];
    const total = values.reduce((sum, value) => sum + value, 0);
    const line = document.createElement('div');
    line.className = 'dashboard-line';
    const bar = document.createElement('div');
    bar.className = 'dashboard-track';
    bar.setAttribute('aria-hidden', 'true');
    values.forEach((value, index) => {
      const segment = document.createElement('span');
      segment.className = ['dashboard-occupied', 'dashboard-empty', 'dashboard-unknown'][index];
      segment.style.width = (total ? 100 * value / total : 0) + '%';
      bar.append(segment);
    });
    const details = document.createElement('p');
    details.className = 'dashboard-zone-legend';
    for (const [index, name] of ['Занято', 'Пусто', 'Не проверено'].entries()) {
      const item = document.createElement('span');
      item.className = ['zone-occupied', 'zone-empty', 'zone-unknown'][index];
      item.textContent = name + ' ' + values[index];
      details.append(item);
    }
    const header = document.createElement('div');
    header.className = 'dashboard-heading';
    const occupancy = document.createElement('strong');
    occupancy.textContent = total ? Math.round(100 * values[0] / total) + '%' : '—';
    occupancy.title = 'Доля занятых активных МХ';
    header.append(dashboardButton(label, () => {
      mapZone.value = zone;
      renderWarehouseMap();
      location.hash = 'warehouse-map';
    }), occupancy);
    const zoneVolume = {litres: 0, missing: 0};
    for (const [mx, active] of locationCatalog) {
      if (active && mx.startsWith('01.01.') === (zone === 'pallets'))
        for (const row of mapCells.get(mx)?.products || []) addVolume(zoneVolume, row);
    }
    const volumeLine = document.createElement('p');
    volumeLine.textContent = 'Объём товара: ' + volumeText(zoneVolume);
    line.append(header, bar, details, volumeLine);
    container.append(line);
  }
}

function renderDashboardStores() {
  const container = $('dashboard-stores');
  container.replaceChildren();
  const byUnits = $('dashboard-metric').value === 'units';
  const metric = group => byUnits ? group.units : group.locations.size;
  const groups = summarizeStores(rows).sort((a, b) => metric(b) - metric(a)).slice(0, 10);
  $('dashboard-stores-status').textContent = groups.length ? 'Показано: ' + groups.length + ' · по убыванию' : 'В загруженных остатках нет товаров.';
  const format = new Intl.NumberFormat('ru-RU');
  for (const group of groups) {
    const line = document.createElement('div');
    line.className = 'dashboard-line';
    const header = document.createElement('div');
    header.className = 'dashboard-heading';
    const count = document.createElement('strong');
    count.textContent = format.format(metric(group)) + (byUnits ? ' шт.' : ' МХ');
    header.append(dashboardButton(group.name, () => showStoreStock(group.key)), count);
    const bar = document.createElement('div');
    bar.className = 'dashboard-track';
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.className = 'dashboard-store-fill';
    fill.style.width = (metric(groups[0]) ? 100 * metric(group) / metric(groups[0]) : 0) + '%';
    bar.append(fill);
    line.append(header, bar);
    container.append(line);
  }
}
$('dashboard-metric').addEventListener('change', renderDashboardStores);

function renderWarehouseMap() {
  mapCells = new Map();
  for (const row of rows) {
    const [address, state, , , , , , time] = row;
    if (state !== 'С товаром' && state !== 'Ничего не найдено') continue;
    if (!mapCells.has(address)) mapCells.set(address, {state: 'Пусто', time, products: []});
    const entry = mapCells.get(address);
    if (state === 'С товаром') {
      entry.state = state;
      entry.products.push(row);
    }
  }
  renderDashboardZones();
  const totals = {occupied: 0, empty: 0, unknown: 0};
  const groups = warehouseGroups().map(({title, locations}) => {
    const card = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    const cells = document.createElement('div');
    cells.className = 'map-cells ' + (mapZone.value === 'pallets' ? 'pallets' : '');
    for (const [address, label] of locations) {
      const state = mapCells.get(address)?.state;
      const color = state === 'С товаром' ? 'occupied' : state === 'Пусто' ? 'empty' : 'unknown';
      totals[color]++;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = color;
      button.dataset.address = address;
      button.textContent = label;
      button.title = address + ' · ' + (state || 'Не проверено');
      if (state === 'С товаром') {
        const volume = volumeText(volumeOf(mapCells.get(address).products));
        button.title += ' · ' + volume;
        const caption = document.createElement('small');
        caption.style.display = 'block';
        caption.textContent = volume.split(' · ')[0];
        button.append(caption);
      }
      button.setAttribute('aria-label', button.title);
      cells.append(button);
    }
    card.append(heading, cells);
    return card;
  });
  $('map-grid').replaceChildren(...groups);
  $('map-status').textContent = mapLoaded
    ? 'С товаром: ' + totals.occupied + ' · Пусто: ' + totals.empty + ' · Не проверено: ' + totals.unknown
    : 'Загрузите остатки, чтобы увидеть занятость.';
}

mapZone.addEventListener('change', renderWarehouseMap);
$('map-grid').addEventListener('click', event => {
  const cell = event.target.closest('button[data-address]');
  if (cell) openMapCell(cell.dataset.address);
});
function findMapButton(address) {
  mapZone.value = address.startsWith('01.01.') ? 'pallets' : 'racks';
  renderWarehouseMap();
  return [...$('map-grid').querySelectorAll('button')].find(button => button.dataset.address === address);
}

function showStockLocation(address) {
  if (location.hash !== '#warehouse-map') history.pushState(null, '', '#warehouse-map');
  showView();
  window.scrollTo(0, 0);
  const input = $('map-address');
  input.value = address;
  input.setCustomValidity('');
  (findMapButton(address) || input).focus();
  openMapCell(address);
}

$('map-find').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('map-address');
  const address = input.value.trim();
  const cell = findMapButton(address);
  if (!cell) {
    input.setCustomValidity('Введите адрес из карты склада, например 02.01.03.');
    input.reportValidity();
    return;
  }
  cell.focus();
  openMapCell(address);
});
$('map-address').addEventListener('input', event => event.target.setCustomValidity(''));
renderWarehouseMap();

const viewLinks = [...document.querySelectorAll('.view-nav a')];
function showView() {
  const current = viewLinks.find(link => link.hash === location.hash) || viewLinks[0];
  for (const tab of document.querySelectorAll('.mobile-tabs a')) {
    if (tab.hash === current.hash) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  for (const link of viewLinks) {
    const active = link === current;
    $(link.hash.slice(1)).hidden = !active;
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', () => {
  if (location.hash === '#main-content') return;
  showView();
  window.scrollTo(0, 0);
});
showView();
document.querySelector('.skip-link').onclick = event => {
  event.preventDefault();
  $('main-content').focus();
};

function locationAddresses(mode, fields) {
  const numeric = (value, min, max) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
  if (mode === 'single') {
    const match = fields.single.trim().match(/^(\d{2,3})\.(\d{2})\.(\d{2,3})$/);
    if (!match || !numeric(match[1], 1, 999) || !numeric(match[2], 1, 99) || !numeric(match[3], 1, 999) ||
        (Number(match[1]) === 1 && match[2] !== '01')) throw new Error('Введите МХ вида 11.01.01 или 01.01.351.');
    return [addressPart(Number(match[1])) + '.' + match[2] + '.' + addressPart(Number(match[3]))];
  }
  if (mode === 'pallets') {
    if (!numeric(fields.first, 1, 999) || !numeric(fields.last, Number(fields.first), 999)) {
      throw new Error('Укажите диапазон паллет от 1 до 999.');
    }
    return Array.from({length: Number(fields.last) - Number(fields.first) + 1}, (_, i) =>
      '01.01.' + addressPart(Number(fields.first) + i));
  }
  const firstRack = mode === 'racks' ? fields.rackFirst : fields.rack;
  const lastRack = mode === 'racks' ? fields.rackLast : fields.rack;
  if (!numeric(firstRack, 2, 999) || !numeric(lastRack, Number(firstRack), 999) ||
      !numeric(fields.shelves, 1, 99) || !numeric(fields.cells, 1, 99)) {
    throw new Error('Проверьте диапазон стеллажей (2–999), число полок и ячеек (1–99).');
  }
  const cells = Number(fields.cells);
  const perRack = Number(fields.shelves) * cells;
  const total = (Number(lastRack) - Number(firstRack) + 1) * perRack;
  if (total > 3000) throw new Error('Максимум 3000 МХ за раз.');
  return Array.from({length: total}, (_, index) => [
    Number(firstRack) + Math.floor(index / perRack),
    Math.floor(index % perRack / cells) + 1,
    index % cells + 1
  ].map(addressPart).join('.'));
}

let locationPreview = [];
function clearLocationPreview() {
  locationPreview = [];
  for (const id of ['locations-preview', 'locations-enable', 'locations-disable']) $(id).hidden = true;
}
function renderLocationCatalog() {
  if (!locationCatalog) return;
  const query = $('locations-search').value.trim();
  const found = locationCatalog.filter(([mx]) => mx.includes(query));
  $('locations-count').textContent = 'Активных: ' + locationCatalog.filter(([, active]) => active).length +
    ' · Всего: ' + locationCatalog.length + ' · В списке: ' + Math.min(30, found.length) + ' из ' + found.length;
  $('locations-list').replaceChildren(...found.slice(0, 30).map(([mx, active]) => {
    const row = document.createElement('li');
    row.textContent = mx + ' · ' + (active ? 'Активен' : 'Отключён');
    return row;
  }));
}
function acceptLocationCatalog(data, source = 'google') {
  if (source !== stockSource) return;
  if (!Array.isArray(data)) return;
  locationCatalog = data;
  renderLocationCatalog();
  renderWarehouseMap();
}
window.addEventListener('pfc:locations', ({detail}) => {
  if (stockSource !== 'google') return;
  if (detail.error) {
    locationCatalog = null;
    renderDashboardZones();
    $('locations-status').textContent = detail.error;
  } else acceptLocationCatalog(detail.rows);
});
$('locations-search').addEventListener('input', renderLocationCatalog);
$('location-mode').addEventListener('change', () => {
  for (const element of document.querySelectorAll('[data-location-mode]')) {
    element.hidden = !element.dataset.locationMode.split(' ').includes($('location-mode').value);
  }
});
$('locations-form').addEventListener('input', clearLocationPreview);
$('locations-form').onsubmit = event => {
  event.preventDefault();
  try {
    const fields = Object.fromEntries(['single','rack','rackFirst','rackLast','shelves','cells','first','last']
      .map(key => [key, $('location-' + key).value]));
    locationPreview = locationAddresses($('location-mode').value, fields);
    $('locations-status').textContent = 'Адресов в списке: ' + locationPreview.length;
    $('locations-preview').textContent = locationPreview.length <= 30 ? locationPreview.join(', ') :
      locationPreview.slice(0, 15).join(', ') + ' … ' + locationPreview.slice(-3).join(', ');
    for (const id of ['locations-preview', 'locations-enable', 'locations-disable']) $(id).hidden = false;
  } catch (error) {
    clearLocationPreview();
    $('locations-status').textContent = error.message;
  }
};
for (const [id, active] of [['locations-enable', true], ['locations-disable', false]]) {
  $(id).onclick = () => {
    if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
      $('locations-status').textContent = 'Обновите расширение ПФЦ до 1.2.9.';
      return;
    }
    if (!writer.value.trim() || !writer.validity.valid) {
      $('scan-settings').open = true;
      writer.focus();
      $('locations-status').textContent = 'Укажите ссылку /exec для записи.';
      return;
    }
    if (!locationPreview.length) return;
    for (const key of ['locations-enable', 'locations-disable']) $(key).disabled = true;
    $('locations-status').textContent = 'Сохраняем справочник…';
    window.dispatchEvent(new CustomEvent('pfc:locations-save', {
      detail: {writer: writer.value.trim(), request: {addresses: locationPreview, active}}
    }));
  };
}
window.addEventListener('pfc:locations-saved', ({detail}) => {
  for (const id of ['locations-enable', 'locations-disable']) $(id).disabled = false;
  if (!detail.error) {
    acceptLocationCatalog(detail.rows);
    clearLocationPreview();
  }
  $('locations-status').textContent = detail.error || 'Справочник сохранён.';
});

let sellerRequestId = 0;
function openSellerDetails(article) {
  const dialog = $('seller-details');
  const requestId = ++sellerRequestId;
  $('seller-fields').hidden = true;
  $('seller-title').textContent = 'Продавец · ' + article;
  dialog.showModal();
  if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
    $('seller-status').textContent = 'Обновите расширение ПФЦ до 1.2.9 и перезагрузите страницу.';
    return;
  }
  $('seller-status').textContent = 'Ищем продавца на Wildberries и сохраняем в Google Таблицу…';
  window.dispatchEvent(new CustomEvent('pfc:seller-find', {detail: {article, requestId, writer: writer.value.trim()}}));
}

window.addEventListener('pfc:seller-result', event => {
  const {requestId, seller, saved, saveError, error} = event.detail;
  if (requestId !== sellerRequestId || !$('seller-details').open) return;
  $('seller-status').textContent = error || (saved ? 'Записано в лист «Продавцы WB».' : 'Продавец найден. Ошибка записи: ' + (saveError || 'обновите расширение.'));
  if (saved && seller?.dimensions?.length === 3) {
    const [length, width, height] = seller.dimensions;
    $('seller-status').textContent = 'Габариты WB сохранены. Д × Ш × В: ' +
      [length, width, height].map(value => value.toLocaleString('ru-RU')).join(' × ') +
      ' см · ' + (length * width * height / 1000).toLocaleString('ru-RU', {maximumFractionDigits: 6}) + ' л.';
  }
  if (!seller || !/^[1-9]\d*$/.test(seller.id)) return;
  const store = $('seller-store');
  store.href = 'https://www.wildberries.ru/seller/' + seller.id;
  store.textContent = seller.name || 'Открыть витрину WB';
  $('seller-legal').textContent = seller.legalName || 'Не указано на WB';
  $('seller-email').textContent = seller.email || 'Не указана на WB';
  $('seller-fields').hidden = false;
});

const sellerResumeKey = 'pfc-seller-resume-122';
const sellerBatchButton = $('seller-all');
function updateSellerBatchButton() {
  sellerBatchButton.textContent = sessionStorage.getItem(sellerResumeKey)
    ? 'Продолжить проверку поставщиков' : 'Проверить поставщиков по занятым МХ';
}
updateSellerBatchButton();
sellerBatchButton.addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = $('seller-batch-status');
  const errors = $('seller-batch-errors');
  const list = errors.querySelector('ul');
  status.hidden = false;
  errors.hidden = true;
  list.replaceChildren();
  if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
    status.textContent = 'Обновите расширение ПФЦ до 1.2.9 и перезагрузите страницу.';
    return;
  }
  if (!locationCatalog || !writer.value.trim() || !writer.reportValidity()) {
    status.textContent = 'Загрузите сохранённые остатки со справочником МХ и проверьте ссылку записи в настройках.';
    return;
  }
  const active = new Set(locationCatalog.filter(([, enabled]) => enabled).map(([mx]) => mx));
  const articles = [...new Set(rows.filter(row => active.has(row[0]) && row[1] === 'С товаром')
    .map(row => String(row[5]).trim()).filter(value => /^[1-9]\d{0,15}$/.test(value)))];
  if (!articles.length) {
    status.textContent = 'В сохранённых остатках активных МХ нет артикулов WB.';
    return;
  }
  const writerAddress = writer.value.trim();
  const manual = $('seller-start-article').value.trim();
  const checkpoint = sessionStorage.getItem(sellerResumeKey);
  const start = manual || checkpoint;
  const first = start ? articles.indexOf(start) : 0;
  if (first < 0) {
    status.textContent = 'Артикул ' + start + ' отсутствует в текущем списке активных МХ.';
    if (!manual) sessionStorage.removeItem(sellerResumeKey);
    updateSellerBatchButton();
    return;
  }
  $('seller-start-article').value = '';
  sessionStorage.setItem(sellerResumeKey, articles[first]);
  const remaining = articles.slice(first);
  const codes = Object.create(null);
  for (const row of rows) {
    const article = String(row[5]).trim();
    if (active.has(row[0]) && row[1]==='С товаром' && row[2]) (codes[article] ||= new Set()).add(String(row[2]));
  }
  for (const key of Object.keys(codes)) codes[key]=[...codes[key]];

  button.disabled = true;
  window.addEventListener('pfc:seller-batch-result', ({detail}) => {
    button.disabled = false;
    if (detail.ok) sessionStorage.removeItem(sellerResumeKey);
    status.textContent = detail.ok && !detail.data.queued ? 'Новых артикулов для проверки нет.' : detail.ok ? 'Передано серверу новых артикулов: ' + detail.data.queued +
      '. Ход выполнения — в листе «Команды сервера».' : detail.error;
    updateSellerBatchButton();
  }, {once:true});
  status.textContent = 'Передаём список серверу…';
  window.dispatchEvent(new CustomEvent('pfc:seller-batch',{detail:{articles:remaining,codes,writer:writerAddress}}));
});

const transactionsButton = $('transactions-refresh');
const transactionsStatus = $('transactions-status');
let transactionsTimeout;
let transactionsRequest = 0;
let shipmentHistory;
let shipmentResponseReceived = false;
function showSavedShipments(history) {
  shipmentResponseReceived = true;
  if (!history || !Object.keys(history).length) {
    showShipmentError('Google вернул пустую историю. Проверьте, что ссылка чтения ведёт к рабочей таблице склада.');
    return;
  }
  const today = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Moscow'
  }).formatToParts(new Date()).filter(part => ['day', 'month', 'year'].includes(part.type))
    .map(part => Number(part.value)).join('.');
  shipmentHistory = {today, history, saved: true};
  renderShipmentChart(shipmentHistory);
  const prepared = history[today]?.prepared;
  $('transactions-prepared').textContent = Number.isFinite(prepared) ? prepared.toLocaleString('ru-RU') + ' шт.' : '—';
  transactionsStatus.textContent = 'Данные из Google Таблицы';
}
function showShipmentError(message) {
  shipmentResponseReceived = true;
  transactionsStatus.textContent = $('shipment-status').textContent = 'Ошибка чтения отгрузок. ' + message;
}
window.addEventListener('pfc:shipment-error', ({detail}) => showShipmentError(detail));
window.addEventListener('pfc:shipment-history', ({detail}) => showSavedShipments(detail));
window.addEventListener('pfc:result', () => {
  if (!shipmentResponseReceived) {
    showShipmentError('Проект чтения передал остатки без истории отгрузок. Загрузите отгрузки отдельно.');
  }
});
function refreshTransactions() {
  if (transactionsButton.disabled) return;
  if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
    transactionsStatus.textContent = 'Проверьте, что расширение ПФЦ включено и настроено для адреса этого сайта, затем обновите страницу.';
    return;
  }
  transactionsButton.disabled = true;
  const requestId = ++transactionsRequest;
  transactionsStatus.textContent = 'Запрашиваем «Все транзакции» на сервере…';
  transactionsTimeout = setTimeout(() => {
    transactionsStatus.textContent = 'Расширение не ответило. Повторите чтение.';
    transactionsButton.disabled = false;
  }, 260000);
  sendWarehouse('pfc:transactions', {writer: writer.value.trim(), requestId});
}

transactionsButton.addEventListener('click', refreshTransactions);


window.addEventListener('pfc:transactions-result', ({detail}) => {
  if (!transactionsButton.disabled || (detail?.requestId !== undefined && detail.requestId !== transactionsRequest)) return;
  clearTimeout(transactionsTimeout);
  transactionsButton.disabled = false;
  if (!detail?.ok) {
    transactionsStatus.textContent = detail?.error || 'Не удалось прочитать транзакции.';
    return;
  }
  const {totals, history, saved, wbError, sheetError} = detail.data;
  if (!Object.keys(saved || history || {}).length && shipmentHistory?.saved) {
    transactionsStatus.textContent = [wbError, sheetError, 'Показаны сохранённые данные.'].filter(Boolean).join(' · ');
    return;
  }
  const now = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Moscow'
  }).formatToParts(new Date());
  const today = now.filter(part => ['day', 'month', 'year'].includes(part.type))
    .map(part => Number(part.value)).join('.');
  shipmentHistory = {today, history: saved ?? history ?? {}, saved: Boolean(saved)};
  renderShipmentChart(shipmentHistory);
  const prepared = saved?.[today]?.prepared ?? totals?.prepared;
  $('transactions-prepared').textContent = Number.isFinite(prepared)
    ? prepared.toLocaleString('ru-RU') + ' шт.' : '—';
  transactionsStatus.textContent = [wbError, sheetError && 'Google Таблица: ' + sheetError,
    Number.isFinite(prepared) ? (saved ? 'Данные из Google Таблицы' : 'По загруженным строкам WB') : 'Итог за сегодня отсутствует.']
    .filter(Boolean).join(' · ');
});

transactionsStatus.textContent = 'Загружаем сохранённые отгрузки. Для свежих данных нажмите «Прочитать транзакции».';

function shipmentPeriodTotals(days) {
  let covered = 0;
  let total = 0;
  let peak;
  for (const day of days) {
    if (!Number.isFinite(day.value)) continue;
    covered++;
    total += day.value;
    if (!peak || day.value > peak.value) peak = day;
  }
  return {covered, total, peak};
}

function shipmentPeriodChange(current, previous, format) {
  if (current === undefined || previous === undefined || (previous === 0 && current !== 0)) {
    return {text: '—', tone: 'neutral'};
  }
  const delta = previous ? 100 * (current - previous) / previous : 0;
  const rounded = Math.round(Math.abs(delta) * 10) / 10;
  if (!rounded) return {text: '0%', tone: 'neutral'};
  return {text: (delta > 0 ? '↑ ' : '↓ ') + format.format(rounded) + '%',
    tone: delta > 0 ? 'up' : 'down'};
}

function renderShipmentTotals(days, previousDays) {
  const {covered, total, peak} = shipmentPeriodTotals(days);
  const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});
  const previous = shipmentPeriodTotals(previousDays);
  const incomplete = covered < days.length || previous.covered < previousDays.length;
  const coverage = 'Дней с данными: ' + covered + ' из ' + days.length +
    ' в текущем периоде, ' + previous.covered + ' из ' + previousDays.length + ' в предыдущем.';
  const compare = (current, prior) => shipmentPeriodChange(
    covered ? current : undefined, previous.covered ? prior : undefined, format);
  const units = value => format.format(value) + ' шт.';
  const totals = $('shipment-totals');
  const metrics = [
    ['Всего за период', covered ? units(total) : '—', compare(total, previous.total)],
    ['Среднее за день с данными', covered ? units(total / covered) : '—',
      compare(total / covered, previous.total / previous.covered)],
    ['Пик отгрузок', peak ? peak.label + ' · ' + units(peak.value) : '—'],
    ['Дней с данными', covered + ' из ' + days.length]
  ];
  totals.replaceChildren(...metrics.map(([name, value, change]) => {
    const card = document.createElement('div');
    const label = document.createElement('dt');
    const number = document.createElement('dd');
    label.textContent = name;
    number.textContent = value;
    card.append(label, number);
    if (change) {
      const badge = document.createElement('span');
      badge.className = 'shipment-change shipment-change-' + change.tone;
      badge.textContent = change.text;
      badge.title = 'К предыдущим ' + days.length + ' дням. ' + coverage;
      badge.setAttribute('aria-label', badge.title + ' ' + change.text);
      number.append(badge);
      if (incomplete) {
        const note = document.createElement('small');
        note.className = 'shipment-coverage';
        note.textContent = 'Неполные данные';
        note.title = coverage;
        card.append(note);
      }
    }
    return card;
  }));
  totals.hidden = false;
}

function renderShipmentChart({today, history, saved}) {
  const status = $('shipment-status');
  if (!today || !history) {
    status.textContent = 'Для графика обновите расширение до 1.0.0.';
    return;
  }
  const [day, month, year] = today.split('.').map(Number);
  const end = Date.UTC(year, month - 1, day);
  const period = Number($('shipment-period').value);
  const periodDays = offset => Array.from({length: period}, (_, index) => {
    const date = new Date(end - (offset + period - 1 - index) * 86400000);
    const d = date.getUTCDate();
    const m = date.getUTCMonth() + 1;
    return {label: d + '.' + String(m).padStart(2, '0'),
      value: history[[d, m, date.getUTCFullYear()].join('.')]?.prepared};
  });
  const days = periodDays(0);
  renderShipmentTotals(days, periodDays(period));
  const max = Math.max(1, ...days.map(day => day.value ?? 0));
  status.textContent = 'Последние ' + period + ' дней по МСК · штуки · ' + (saved ? 'Google Таблица' : 'загруженные строки WB');
  const plot = document.createElement('div');
  plot.className = 'trend-plot shipment-plot';
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', 'Подготовлено к отгрузке по дням');
  const axis = document.createElement('div');
  axis.className = 'trend-axis';
  const detail = $('shipment-point');
  const x = index => 14 + 83 * index / (days.length - 1);
  drawDashboardScale(plot, 0, max, new Intl.NumberFormat('ru-RU'));
  const windowValues = [];
  let previous;
  let latest;
  for (const [index, day] of days.entries()) {
    if (period === 7 || [0,7,14,21,period-1].includes(index)) {
      const tick = document.createElement('span');
      tick.textContent = day.label;
      tick.style.left = x(index) + '%';
      axis.append(tick);
    }
    if (!Number.isFinite(day.value)) {
      previous = undefined;
      windowValues.length = 0;
      continue;
    }
    const dailyY = 90 - 80 * day.value / max;
    const column = document.createElement('span');
    column.className = 'shipment-column';
    column.style.left = x(index) + '%';
    column.style.top = dailyY + '%';
    column.style.width = Math.min(7, 62 / period) + '%';
    column.setAttribute('aria-hidden', 'true');
    plot.append(column);

    windowValues.push(day.value);
    if (windowValues.length > 7) windowValues.shift();
    const average = windowValues.reduce((sum, value) => sum + value, 0) / windowValues.length;
    const point = {x: x(index), y: 90 - 80 * average / max};
    if (previous) {
      const line = document.createElement('span');
      line.className = 'trend-segment shipment-average';
      line.style.clipPath = `polygon(${previous.x}% ${previous.y - .6}%, ${point.x}% ${point.y - .6}%, ${point.x}% ${point.y + .6}%, ${previous.x}% ${previous.y + .6}%)`;
      plot.append(line);
    }
    latest = day.label + ' · ' + day.value.toLocaleString('ru-RU') + ' шт.';
    const label = latest + ' · Среднее за ' + windowValues.length + ' дн.: ' +
      average.toLocaleString('ru-RU', {maximumFractionDigits: 1}) + ' шт.';
    const dot = dashboardButton('', () => { detail.textContent = label; });
    dot.className = 'trend-point shipment-value';
    dot.style.left = point.x + '%';
    dot.style.top = dailyY + '%';
    dot.title = label;
    dot.setAttribute('aria-label', label);
    dot.addEventListener('focus', () => { detail.textContent = label; });
    plot.append(dot);
    previous = point;
  }
  $('shipment-chart').replaceChildren(plot, axis);
  detail.textContent = latest || 'За выбранный период нет данных.';
  if (days.some(day => day.value == null)) status.textContent += ' · разрыв — нет данных';
}

$('shipment-period').addEventListener('change', () => {
  if (shipmentHistory) renderShipmentChart(shipmentHistory);
});

function mobileReaderAddress(value) {
  let url;
  try { url = new URL(value.trim()); }
  catch { throw new Error('Укажите ссылку /exec из проекта Apps Script чтения.'); }
  url.pathname = url.pathname.replace(/^\/macros\/u\/\d+\//, '/macros/').replace(/\/$/, '');
  if (url.origin !== 'https://script.google.com' ||
      !/^\/macros\/s\/[\w-]+\/exec\/?$/.test(url.pathname) || url.username || url.password) {
    throw new Error('Укажите ссылку /exec из проекта Apps Script чтения.');
  }
  url.hash = '';
  url.search = '';
  return url;
}

const mobileAccess = $('mobile-access');
const mobileReaderInput = $('mobile-reader-url');
const mobileDevice = window.matchMedia('(max-width: 720px)');
const mobileStatus = $('mobile-reader-status');
const mobileForm = $('mobile-reader-form');
let pendingMobileRead;
function showMobileAccess() {
  mobileAccess.hidden = !mobileDevice.matches && document.documentElement.dataset.pfcExtension === 'ready';
}
mobileDevice.addEventListener('change', showMobileAccess);
window.addEventListener('pfc:ready', showMobileAccess);
showMobileAccess();
mobileReaderInput.value = address.value;

mobileForm.addEventListener('submit', event => {
  event.preventDefault();
  openReaderPopup(false);
});
$('shipment-reload').addEventListener('click', () => openReaderPopup(true));

function openReaderPopup(shipmentOnly) {
  if (pendingMobileRead) return;
  const targetStatus = shipmentOnly ? $('shipment-status') : mobileStatus;
  const button = shipmentOnly ? $('shipment-reload') : mobileForm.querySelector('button');
  let url;
  try {
    url = mobileReaderAddress(shipmentOnly ? address.value : mobileReaderInput.value);
  } catch {
    targetStatus.dataset.state = 'error';
    targetStatus.textContent = 'Укажите ссылку /exec из проекта Apps Script чтения.';
    return;
  }
  const nonce = crypto.randomUUID();
  url.searchParams.set('mobileBridge', nonce);
  if (shipmentOnly) url.searchParams.set('shipments', '1');
  const popup = window.open(url.href, '_blank', 'popup,width=480,height=620');
  if (!popup) {
    targetStatus.dataset.state = 'warning';
    targetStatus.textContent = 'Разрешите открытие окна Google и нажмите кнопку ещё раз.';
    return;
  }
  button.disabled = true;
  address.value = url.origin + url.pathname;
  try { localStorage.setItem('pfc-reader-url', address.value); } catch {}
  targetStatus.dataset.state = 'loading';
  targetStatus.textContent = 'Войдите в открывшемся окне Google. Данные появятся здесь.';
  const expires = Date.now() + 120000;
  const timeout = setInterval(() => {
    const expired = Date.now() >= expires;
    if (!popup.closed && !expired) return;
    clearInterval(timeout);
    pendingMobileRead = undefined;
    button.disabled = false;
    targetStatus.dataset.state = 'error';
    targetStatus.textContent = expired
      ? 'Google не передал данные за 2 минуты. Закройте окно входа и повторите загрузку.'
      : 'Окно Google закрыто. Для загрузки нажмите кнопку ещё раз.';
  }, 750);
  pendingMobileRead = {nonce, popup, timeout, button, shipmentOnly};
}

window.addEventListener('message', event => {
  const pending = pendingMobileRead;
  const message = event.data;
  if (!pending || message?.type !== 'pfc-mobile-data' || message.nonce !== pending.nonce ||
      !/^https:\/\/(?:script\.google\.com|[a-z0-9-]+-script\.googleusercontent\.com|script\.googleusercontent\.com)$/.test(event.origin) ||
      event.source?.top !== pending.popup) return;
  clearInterval(pending.timeout);
  pendingMobileRead = undefined;
  pending.button.disabled = false;
  pending.popup.close();
  if (pending.shipmentOnly) {
    if (message.error) showShipmentError(message.error);
    else if (message.data?.shipmentOnly === true || message.data?.history || message.data?.shipmentsError) {
      if (message.data.shipmentsError) showShipmentError(message.data.shipmentsError);
      else showSavedShipments(message.data.history);
    } else showShipmentError('Открылась старая версия проекта чтения. Обновите развертывание Apps Script.');
    return;
  }
  if (message.error) {
    mobileStatus.dataset.state = 'error';
    mobileStatus.textContent = message.error;
    return;
  }
  const data = message.data;
  if (!data || !Array.isArray(data.locations) || !acceptStock(data.rows)) {
    mobileStatus.dataset.state = 'error';
    mobileStatus.textContent = 'Не удалось загрузить данные склада.';
    return;
  }
  acceptLocationCatalog(data.locations);
  window.dispatchEvent(new CustomEvent('pfc:changes', {detail: data.changes}));
  if (data.shipmentsError) showShipmentError(data.shipmentsError);
  else showSavedShipments(data.history || {});
  if ('scanStatus' in data || data.scanStatusError) {
    window.dispatchEvent(new CustomEvent('pfc:shared-scan', {detail: {scanStatus: data.scanStatus, error: data.scanStatusError}}));
  }
  mobileStatus.dataset.state = 'ok';
  mobileStatus.textContent = 'Данные из Google Таблицы загружены.';
  pending.button.textContent = 'Обновить данные';
  mobileAccess.classList.add('mobile-connected');
});

const dashboardModules = $('dashboard-modules');
const dashboardEdit = $('dashboard-edit');
const dashboardReset = $('dashboard-reset');
const dashboardLayoutStatus = $('dashboard-layout-status');
const dashboardMobile = window.matchMedia('(max-width: 720px)');
const dashboardCards = [...dashboardModules.children];
const dashboardControls = new Map();
let dashboardEditing = false;
let draggedDashboardCard;
const dashboardHeights = [['compact', 'Компактный'], ['normal', 'Обычный'],
  ['tall', 'Большой'], ['extra', 'Очень большой']];

function fitDashboardCard(card) {
  const height = card.getBoundingClientRect().height;
  if (!height || dashboardMobile.matches) {
    card.style.removeProperty('grid-row-end');
    return;
  }
  card.style.gridRowEnd = 'span ' + Math.ceil((height + 14) / 2);
}

const dashboardResize = new ResizeObserver(entries => {
  for (const {target} of entries) fitDashboardCard(target);
});
for (const card of dashboardCards) dashboardResize.observe(card);

function dashboardLayoutKey() {
  return 'pfc-dashboard-layout-' + (dashboardMobile.matches ? 'mobile' : 'desktop');
}

function setDashboardMinimum(card, value) {
  if (Number.isInteger(value) && value >= 120 && value <= 1600) {
    card.dataset.minimum = value;
    card.style.setProperty('--dashboard-minimum', value + 'px');
  } else {
    delete card.dataset.minimum;
    card.style.removeProperty('--dashboard-minimum');
  }
}

function addDashboardResizeHandle(card) {
  const grip = document.createElement('span');
  grip.className = 'dashboard-resize-grip';
  grip.title = 'Потяните за угол, чтобы изменить размер';
  grip.setAttribute('aria-hidden', 'true');
  card.append(grip);

  let drag;
  function finish(event, cancelled) {
    if (drag?.pointer !== event.pointerId) return;
    if (cancelled) {
      card.dataset.width = drag.width;
      setDashboardMinimum(card, drag.minimum);
    }
    const changed = card.dataset.width !== drag.width ||
      card.dataset.minimum !== drag.originalMinimum;
    drag = undefined;
    card.classList.remove('is-resizing');
    if (changed) saveDashboardLayout('Размер модуля сохранён.');
  }

  grip.onpointerdown = event => {
    if (!dashboardEditing || dashboardMobile.matches || event.button !== 0 || drag) return;
    event.preventDefault();
    const bounds = card.getBoundingClientRect();
    drag = {pointer: event.pointerId, x: event.clientX, y: event.clientY,
      height: bounds.height, cardWidth: bounds.width, width: card.dataset.width,
      originalMinimum: card.dataset.minimum, minimum: Number(card.dataset.minimum)};
    grip.setPointerCapture(event.pointerId);
    card.classList.add('is-resizing');
  };
  grip.onpointermove = event => {
    if (drag?.pointer !== event.pointerId) return;
    const dy = event.clientY - drag.y;
    if (Math.abs(dy) > 3 || card.dataset.minimum !== drag.originalMinimum) {
      setDashboardMinimum(card, Math.round(Math.max(120, Math.min(1600, drag.height + dy))));
    }
    const dx = event.clientX - drag.x;
    const threshold = Math.abs(dashboardModules.clientWidth / 2 - drag.cardWidth) / 2 + 48;
    card.dataset.width = drag.width === 'half'
      ? (dx >= threshold ? 'full' : 'half')
      : (dx <= -threshold ? 'half' : 'full');
  };
  grip.onpointerup = event => finish(event, false);
  grip.onpointercancel = grip.onlostpointercapture = event => finish(event, true);
}

function restoreDashboardLayout() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(dashboardLayoutKey()));
  } catch {
    saved = null;
  }
  const order = new Set(Array.isArray(saved) ? saved.map(item => item?.id) : []);
  for (const card of dashboardCards) order.add(card.dataset.dashboardModule);
  for (const id of order) {
    const card = dashboardCards.find(module => module.dataset.dashboardModule === id);
    if (!card) continue;
    const settings = Array.isArray(saved) ? saved.find(item => item?.id === id) : null;
    const defaultWidth = !dashboardMobile.matches && !['trend', 'max-activity'].includes(id) ? 'half' : 'full';
    card.dataset.width = ['half', 'full'].includes(settings?.width) ? settings.width : defaultWidth;
    card.dataset.height = dashboardHeights.some(([key]) => key === settings?.height) ? settings.height : 'normal';
    setDashboardMinimum(card, settings?.minimum);
    dashboardModules.append(card);
  }
  requestAnimationFrame(() => dashboardCards.forEach(fitDashboardCard));
  refreshDashboardControls();
}

function saveDashboardLayout(message) {
  const layout = [...dashboardModules.children].map(card => ({
    id: card.dataset.dashboardModule,
    width: card.dataset.width,
    height: card.dataset.height,
    minimum: Number(card.dataset.minimum) || undefined
  }));
  try {
    localStorage.setItem(dashboardLayoutKey(), JSON.stringify(layout));
  } catch {
    message += ' Раскладка сохранится только до закрытия страницы.';
  }
  dashboardLayoutStatus.textContent = message;
  refreshDashboardControls();
}

function refreshDashboardControls() {
  for (const [card, controls] of dashboardControls) {
    controls.bar.hidden = !dashboardEditing;
    controls.previous.disabled = !card.previousElementSibling;
    controls.next.disabled = !card.nextElementSibling;
    controls.width.textContent = card.dataset.width === 'half' ? 'На всю ширину' : 'На полширины';
    controls.height.value = card.dataset.height;
    controls.minimum.value = card.dataset.minimum || '';
  }
}

function moveDashboardCard(card, target, after) {
  if (after) target.after(card);
  else target.before(card);
  saveDashboardLayout('Модуль «' + card.querySelector('h2').textContent + '» перемещён.');
}

for (const card of dashboardCards) {
  const bar = document.createElement('div');
  bar.className = 'dashboard-module-tools';
  const name = card.querySelector('h2').textContent;
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Настройка модуля «' + name + '»');

  const previous = document.createElement('button');
  const next = document.createElement('button');
  const width = document.createElement('button');
  const height = document.createElement('select');
  const handle = document.createElement('button');
  for (const button of [previous, next, width, handle]) {
    button.type = 'button';
    button.className = 'secondary';
    bar.append(button);
  }
  height.setAttribute('aria-label', 'Размер: ' + name);
  height.replaceChildren(...dashboardHeights.map(([value, label]) => new Option(label, value)));
  handle.before(height);
  const minimumLabel = document.createElement('label');
  minimumLabel.className = 'dashboard-minimum';
  minimumLabel.textContent = 'Мин. высота, px';
  const minimum = document.createElement('input');
  minimum.type = 'number';
  minimum.min = '120';
  minimum.max = '1600';
  minimum.step = '1';
  minimum.placeholder = 'Авто';
  minimumLabel.append(minimum);
  handle.before(minimumLabel);
  minimum.onchange = () => {
    if (!minimum.reportValidity()) return;
    setDashboardMinimum(card, minimum.valueAsNumber);
    saveDashboardLayout('Минимальная высота модуля изменена.');
  };
  previous.textContent = '↑ Раньше';
  next.textContent = '↓ Позже';
  handle.textContent = 'Перетащить';
  handle.draggable = true;
  previous.onclick = () => {
    if (card.previousElementSibling) moveDashboardCard(card, card.previousElementSibling, false);
    (previous.disabled ? next : previous).focus();
  };
  next.onclick = () => {
    if (card.nextElementSibling) moveDashboardCard(card, card.nextElementSibling, true);
    (next.disabled ? previous : next).focus();
  };
  width.onclick = () => {
    card.dataset.width = card.dataset.width === 'half' ? 'full' : 'half';
    saveDashboardLayout('Ширина модуля изменена.');
  };
  height.onchange = () => {
    card.dataset.height = height.value;
    setDashboardMinimum(card);
    saveDashboardLayout('Высота модуля изменена.');
  };
  handle.addEventListener('dragstart', event => {
    draggedDashboardCard = card;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', name);
  });
  handle.addEventListener('dragend', () => {
    draggedDashboardCard = undefined;
    dashboardModules.querySelector('.drop-target')?.classList.remove('drop-target');
  });
  card.addEventListener('dragover', event => {
    if (!draggedDashboardCard || draggedDashboardCard === card) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    card.classList.add('drop-target');
  });
  card.addEventListener('dragleave', event => {
    if (!card.contains(event.relatedTarget)) card.classList.remove('drop-target');
  });
  card.addEventListener('drop', event => {
    if (!draggedDashboardCard || draggedDashboardCard === card) return;
    event.preventDefault();
    card.classList.remove('drop-target');
    const order = [...dashboardModules.children];
    moveDashboardCard(draggedDashboardCard, card, order.indexOf(draggedDashboardCard) < order.indexOf(card));
  });

  card.prepend(bar);
  addDashboardResizeHandle(card);
  dashboardControls.set(card, {bar, previous, next, width, height, minimum});
}

dashboardEdit.onclick = () => {
  dashboardEditing = !dashboardEditing;
  dashboardEdit.textContent = dashboardEditing ? 'Готово' : 'Настроить';
  dashboardEdit.setAttribute('aria-pressed', String(dashboardEditing));
  dashboardReset.hidden = !dashboardEditing;
  dashboardModules.classList.toggle('is-editing', dashboardEditing);
  refreshDashboardControls();
};
dashboardReset.onclick = () => {
  try {
    localStorage.removeItem(dashboardLayoutKey());
  } catch {
    // Reset the current view even when browser storage is unavailable.
  }
  restoreDashboardLayout();
  dashboardLayoutStatus.textContent = 'Восстановлена стандартная раскладка.';
};
dashboardMobile.addEventListener('change', restoreDashboardLayout);
restoreDashboardLayout();

let storeDeclines = [];
let statsSnapshots = [];
let detailStore;
const storeDetails = $('store-details');
const storeDate = new Intl.DateTimeFormat('ru-RU', {day: '2-digit', month: '2-digit', timeZone: 'UTC'});
const storeNumber = new Intl.NumberFormat('ru-RU');

function openStoreDetails(key, name) {
  detailStore = {key, name};
  $('stats-message').textContent = '';
  $('store-details-title').textContent = name;
  const hasStock = rows.some(row => row[1] === 'С товаром' && storeKey(row) === key);
  $('store-detail-stock').disabled = !hasStock;
  $('store-detail-export').disabled = !hasStock;
  renderStoreDetails();
  storeDetails.showModal();
  storeDetails.querySelector('form button').focus();
}

function renderStoreDetails() {
  const period = Number($('store-detail-period').value);
  const latest = storeDeclines.at(-1)?.day;
  const chart = $('store-detail-chart');
  chart.replaceChildren();
  $('store-detail-date').textContent = '';
  $('store-detail-table').hidden = true;
  if (latest === undefined) {
    $('store-detail-status').textContent = 'Для графика нужны полные обходы за два разных дня.';
    return;
  }
  const byDay = new Map(storeDeclines.map(entry => [entry.day, entry]));
  const days = Array.from({length: period}, (_, index) => {
    const day = latest - period + 1 + index;
    const entry = byDay.get(day);
    const items = entry?.items.filter(([store]) => store === detailStore.name) ?? [];
    const total = items.reduce((sum, item) => sum + item[4] - item[5], 0);
    return {day, entry, items, total};
  });
  const max = Math.max(1, ...days.map(day => day.total));
  const sum = days.reduce((total, day) => total + day.total, 0);
  $('store-detail-status').textContent = storeNumber.format(sum) +
    ' шт. снижения за показанные интервалы · пропуск означает отсутствие сравнения';
  chart.style.setProperty('--days', period);
  const buttons = new Map();
  function select(day) {
    for (const [item, button] of buttons) button.setAttribute('aria-pressed', String(item === day));
    $('store-detail-date').textContent = day.entry.from + ' → ' + day.entry.to + ' · ' +
      storeNumber.format(day.total) + ' шт. снижения';
    const body = $('store-detail-items');
    body.replaceChildren();
    for (const [, barcode, article, name, was, now] of day.items.sort((a, b) => (b[4] - b[5]) - (a[4] - a[5]))) {
      const row = body.insertRow();
      for (const value of [name, barcode, article, was, now, '−' + (was - now)]) {
        row.insertCell().textContent = value;
      }
      labelMobileCells(row, ['', 'БК', 'НМ', 'Было', 'Стало', 'Снижение']);
    }
    $('store-detail-table').hidden = !day.items.length;
  }
  for (const [index, day] of days.entries()) {
    const date = storeDate.format(day.day * 86400000);
    const column = document.createElement('div');
    column.className = 'store-detail-column';
    const label = document.createElement('span');
    label.textContent = period === 7 || index % 7 === 0 || index === period - 1 ? date : '';
    if (day.entry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = date + ' · ' + storeNumber.format(day.total) + ' шт.';
      button.setAttribute('aria-label', button.title);
      button.style.setProperty('--bar', (day.total / max * 100) + '%');
      button.addEventListener('click', () => select(day));
      if (day.entry.day - day.entry.fromDay > 1) button.dataset.interval = '';
      buttons.set(day, button);
      column.append(button);
    }
    column.append(label);
    chart.append(column);
  }
  select(days.at(-1));
}

$('store-detail-period').addEventListener('change', renderStoreDetails);
$('store-detail-stock').addEventListener('click', () => {
  storeDetails.close();
  showStoreStock(detailStore.key);
});
$('store-detail-export').addEventListener('click', () => {
  const stock = rows.filter(row => row[1] === 'С товаром' && storeKey(row) === detailStore.key);
  if (stock.length) window.downloadStockXlsx(stock, detailStore.name);
});

const scheduleStatusField = $('schedule-status');
const scheduleEnabled = $('schedule-enabled');
const scheduleSave = $('schedule-save');
const scheduleDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short'
});

$('scan-settings').addEventListener('toggle', () => {
  if (!$('scan-settings').open) return;
  if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
    scheduleStatusField.textContent = 'Для автообхода обновите расширение Chrome до 1.2.9.';
    return;
  }
  sendWarehouse('pfc:schedule', {writer:writer.value.trim()});
});
scheduleSave.onclick = () => {
  if (document.documentElement.dataset.pfcRemoteQueue !== 'ready') {
    scheduleStatusField.textContent = 'Для автообхода обновите расширение Chrome до 1.2.9.';
    return;
  }
  scheduleSave.disabled = true;
  sendWarehouse('pfc:schedule', {enabled: scheduleEnabled.checked, reader: address.value.trim(),
    writer: writer.value.trim()});
};
window.addEventListener('pfc:schedule-result', ({detail}) => {
  scheduleSave.disabled = false;
  if (detail.error) {
    scheduleStatusField.textContent = detail.error;
    return;
  }
  scheduleEnabled.checked = detail.enabled;
  const next = detail.enabled ? 'Следующий запуск ' + scheduleDate.format(detail.next) + ' МСК.' : 'Автообход выключен.';
  const last = detail.last ? ' Последний запуск ' + scheduleDate.format(detail.last.slot) + ' МСК · ' + detail.last.status : '';
  scheduleStatusField.textContent = next + last;
});

const replenishmentStore = $('replenishment-store');
const replenishmentTarget = $('replenishment-target');
const replenishmentExport = $('replenishment-export');
const replenishmentFormat = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
let replenishment;
let replenishmentRows = [];

function updateReplenishment(report) {
  replenishment = report;
  const previous = replenishmentStore.value;
  const names = [...new Set((report?.items ?? []).map(item => item.store))]
    .sort((a, b) => a.localeCompare(b, 'ru'));
  replenishmentStore.replaceChildren(...names.map(name => new Option(name, name)));
  if (names.includes(previous)) replenishmentStore.value = previous;
  loadReplenishmentTarget();
}

function replenishmentTargetKey() {
  return 'pfc-replenishment-target:' + replenishmentStore.value;
}

function loadReplenishmentTarget() {
  replenishmentTarget.value = localStorage.getItem(replenishmentTargetKey()) || '10';
  renderReplenishment();
}

function renderReplenishment() {
  const status = $('replenishment-status');
  const body = $('replenishment-rows');
  body.replaceChildren();
  replenishmentRows = [];
  replenishmentExport.disabled = true;
  $('replenishment-table').hidden = true;
  if (!replenishment?.date) {
    status.textContent = replenishment?.activeCount === 0
      ? 'В справочнике нет активных МХ. Добавьте их в настройках.'
      : 'Не найден обход, покрывающий все текущие активные МХ. Сверьте справочник с журналом.';
    return;
  }
  const target = replenishmentTarget.valueAsNumber;
  if (!Number.isInteger(target) || target < 1 || target > 90) {
    status.textContent = 'Укажите целевой запас от 1 до 90 дней.';
    return;
  }
  const {period, date, stamp, items, scanCount} = replenishment;
  const store = replenishmentStore.value;
  status.textContent = `Последний полный обход: ${stamp} МСК. Расход оценён по снижению остатков за последние ${period} дней.`;
  if (Number.isInteger(scanCount)) status.textContent += ` Полных обходов по разным дням: ${scanCount}.`;
  if (replenishment.currentCoverage === false) status.textContent += ' Для рекомендации нужен полный обход обновлённого склада.';
  if (scanCount === 1) status.textContent += ' Для расчёта расхода нужен ещё один полный обход в другой день.';
  const report = items.filter(item => item.store === store).map(item => {
    const daily = item.used ? item.units / item.used : null;
    const days = daily > 0 && item.quantity !== null ? item.quantity / daily : null;
    const suggested = daily === null || item.quantity === null ? null :
      Math.max(0, Math.ceil(item.units * target / item.used - item.quantity));
    const confidence = item.quantity === null ? 'Неполные сведения о НМ' :
      !item.used ? 'Нет сопоставимых суток' : item.used < 7 ? 'Мало данных' : 'Оценка';
    return {...item, daily, days, suggested, confidence};
  }).sort((a, b) =>
    (a.days ?? Infinity) - (b.days ?? Infinity) ||
    (b.suggested ?? -1) - (a.suggested ?? -1) || a.article.localeCompare(b.article, 'ru', {numeric: true}));

  if (!report.length) {
    status.textContent += ' Нет позиций с определённым магазином.';
    return;
  }
  const labels = ['НМ', 'Товар', 'Остаток, шт.', 'Расход, шт./сутки', 'Учтено дней', 'Запас, дней', 'Довезти, шт.', 'Оценка'];
  replenishmentRows = [
    ['Магазин WB', 'Дата обхода МСК', 'Целевой запас, дней', ...labels],
    ...report.map(({article, name, quantity, daily, used, days, suggested, confidence}) => [
      store, date, target, article, name, quantity ?? '—', daily ?? '—', `${used} из ${period}`,
      days ?? '—', suggested ?? '—', confidence
    ])
  ];
  for (const values of replenishmentRows.slice(1)) {
    const row = body.insertRow();
    values.slice(3).forEach((value, index) => {
      const cell = row.insertCell();
      cell.dataset.mobileLabel = labels[index];
      cell.textContent = typeof value === 'number' ? replenishmentFormat.format(value) : value;
    });
  }
  $('replenishment-table').hidden = false;
  replenishmentExport.disabled = false;
}

replenishmentStore.addEventListener('change', loadReplenishmentTarget);
replenishmentTarget.addEventListener('input', () => {
  if (replenishmentStore.value && replenishmentTarget.value && replenishmentTarget.validity.valid) {
    localStorage.setItem(replenishmentTargetKey(), replenishmentTarget.value);
  }
  renderReplenishment();
});
replenishmentExport.onclick = () => window.downloadReplenishmentXlsx(replenishmentRows, replenishmentStore.value);

function rankStoreDemand(intervals) {
  const stores = new Map();
  const order = (a, b) => b.intervals.size - a.intervals.size || b.units - a.units ||
    a.name.localeCompare(b.name, 'ru');
  for (const {day, items} of intervals) {
    for (const [name, , article, title, before, after] of items) {
      if (before <= after) continue;
      if (!stores.has(name)) stores.set(name, {name, intervals: new Set(), units: 0, products: new Map()});
      const store = stores.get(name);
      if (!store.products.has(article)) {
        store.products.set(article, {article, name: title || 'НМ ' + article, intervals: new Set(), units: 0});
      }
      for (const entry of [store, store.products.get(article)]) {
        entry.intervals.add(day);
        entry.units += before - after;
      }
    }
  }
  return [...stores.values()].sort(order).map(store => ({
    ...store, top: [...store.products.values()].sort(order)[0]
  }));
}

function renderDemandRanking() {
  const period = Number($('demand-period').value);
  const latest = storeDeclines.at(-1)?.day;
  const intervals = storeDeclines.filter(({day, fromDay}) => day > latest - period && fromDay === day - 1);
  const ranking = $('demand-ranking');
  ranking.replaceChildren();
  $('demand-status').textContent = intervals.length
    ? 'Сопоставлено ' + intervals.length + ' из ' + period + ' суток · среднее за все сопоставленные сутки'
    : 'Нужны полные обходы за соседние дни.';
  const ranked = rankStoreDemand(intervals);
  if (demandSort.key) {
    // All products share the same number of compared days, so both columns have the same ordering.
    ranked.sort((a, b) => demandSort.direction * (a.top.units - b.top.units));
  }
  const stores = ranked.slice(0, 10);
  const toggle = $('demand-more');
  const expanded = toggle.getAttribute('aria-expanded') === 'true';
  const shown = expanded ? stores : stores.slice(0, 5);
  const exportButton = $('demand-export');
  exportButton.disabled = !shown.length;
  exportButton.onclick = () => window.downloadDemandXlsx([
    ['Магазин WB','НМ','Товар','Количество, шт.','Среднее, шт./сутки','Период, суток','Сопоставлено суток','По дату МСК'],
    ...shown.map(({name, top}) => [name, String(top.article), top.name, top.units,
      top.units / intervals.length, period, intervals.length, new Date(latest * 86400000).toISOString().slice(0,10)])
  ], period);
  toggle.hidden = stores.length <= 5;
  toggle.textContent = expanded ? 'Свернуть до топ‑5' : 'Показать топ‑' + stores.length;
  for (const [index, store] of stores.entries()) {
    const row = ranking.insertRow();
    row.hidden = !expanded && index >= 5;
    const top = store.top;
    row.insertCell().append(dashboardButton(store.name, () => openStoreDetails('store:' + store.name, store.name)));
    const product = row.insertCell();
    product.textContent = top.name;
    const article = document.createElement('small');
    article.textContent = 'НМ ' + top.article;
    product.append(article);
    row.insertCell().textContent = storeNumber.format(top.units);
    row.insertCell().textContent = storeNumber.format(top.units / intervals.length);
    row.setAttribute('role', 'row');
    for (const cell of row.cells) cell.setAttribute('role', 'cell');
    labelMobileCells(row, ['', 'Товар (НМ)', 'Количество, шт.', 'Среднее, шт./сутки']);
  }
  ranking.closest('table').hidden = !stores.length;
  if (intervals.length && !ranking.children.length) {
    $('demand-status').textContent += ' · Снижения по известным магазинам нет.';
  }
}

$('demand-period').addEventListener('change', renderDemandRanking);

$('demand-more').onclick = event => {
  const button = event.currentTarget;
  button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
  renderDemandRanking();
};

function renderMaxActivity(activity) {
  $('max-activity').hidden = !activity;
  if (!activity) return;
  const rows = activity.periods?.[$('max-activity-period').value] ?? [];
  $('max-activity-status').textContent = activity.error || (rows.length
    ? 'Одобренных магазинов: ' + rows.length + ' · с визитами за период: ' + rows.filter(row => row.visits > 0).length
    : 'Нет одобренных магазинов.');
  $('max-activity-table').hidden = !rows.length;
  const body = $('max-activity-rows');
  body.replaceChildren();
  for (const store of rows) {
    const row = body.insertRow();
    for (const value of [store.name, store.lastLabel || 'Нет визитов', store.days, store.visits, store.products, store.exports]) {
      row.insertCell().textContent = value;
    }
    labelMobileCells(row, ['', 'Последний визит, МСК', 'Активных дней', 'Визитов', 'Карточек НМ', 'Запросов Excel']);
  }
}
$('max-activity-period').addEventListener('change', () => renderMaxActivity(automaticReport?.maxActivity));

function storeStatistics(snapshots, store, period) {
  const end = snapshots.at(-1)?.day;
  if (end === undefined) return [];
  const dates = Array.from({length:period + 1}, (_, i) => end - period + i);
  const iso = day => new Date(day * 86400000).toISOString().slice(0, 10);
  const available = new Map(snapshots.map(scan => [scan.day, scan]));
  const products = new Map();
  const balances = dates.map(day => {
    const scan = available.get(day);
    if (!scan) return null;
    const quantities = new Map();
    for (const row of scan.storeProducts) {
      if (row[0] !== store) continue;
      const key = JSON.stringify([row[1], row[2]]);
      products.set(key, row);
      quantities.set(key, row[4]);
    }
    return quantities;
  });
  const result = [['Магазин','БК','НМ','Товар','Было, шт.','Стало, шт.','Разница, шт.',
    'Снижение, шт.','Прирост, шт.','Сопоставлено суток','Суток со снижением','Частота снижения, %',
    'Среднее снижение, шт./сутки','Последнее снижение','МХ на конец','Объём единицы, л','Объём на конец, л',
    ...dates.map(day => 'Остаток ' + iso(day))]];
  for (const [key, [,barcode,article,name,,cells]] of products) {
    const qty = balances.map(map => map ? map.get(key) ?? 0 : null);
    let used = 0, falls = 0, loss = 0, gain = 0, lastFall = '';
    for (let i = 1; i < dates.length; i++) {
      if (qty[i] === null || qty[i-1] === null ||
          available.get(dates[i]).layout !== available.get(dates[i-1]).layout) continue;
      used++;
      const delta = qty[i] - qty[i-1];
      gain += Math.max(0,delta);
      if (delta < 0) { falls++; loss -= delta; lastFall = iso(dates[i]); }
    }
    const start = qty[0], finish = qty.at(-1), unit = packageLitres.get(String(article));
    result.push([store,String(barcode),String(article),name,start,finish,
      start !== null && available.get(dates[0]).layout === available.get(end).layout ? finish-start : '',
      used ? loss : '', used ? gain : '',used,used ? falls : '',used ? 100*falls/used : '',
      used ? loss/used : '',lastFall,cells.join(', '),unit ?? '',unit ? unit*finish : '',...qty]);
  }
  return result;
}
$('stats-export').onclick = () => {
  const period = Number($('stats-days').value);
  const data = storeStatistics(statsSnapshots, detailStore.name, period);
  if (data.length < 2) {
    $('stats-message').textContent = statsSnapshots.length ? 'За период нет позиций магазина.' : 'Загрузите полные обходы через обновлённый проект чтения.';
    return;
  }
  window.downloadStoreStatistics(data, detailStore.name, period);
  $('stats-message').textContent = 'Позиций в выгрузке: ' + (data.length-1);
};
