const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const hasNumber = n => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
const fmt = n => hasNumber(n) ? number.format(Number(n)) : '—';
const pct = n => hasNumber(n) ? fmt(Number(n) * 100) + '%' : '—';
const escapeHTML = value => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stringConfigKeys = ['topology', 'resaleMode', 'extensionPolicy', 'settlementMode'];
const statusLabels = {
  WAITING: 'Chờ vốn', FINANCED: 'Đã nhận vốn', EXTENDED: 'Đang gia hạn',
  ACTIVE: 'Đang vay', REPAID: 'Đã trả nợ', DEFAULTED: 'Vỡ nợ',
  DEFAULT_INABILITY: 'Vỡ nợ · thiếu tiền', DEFAULT_STRATEGIC: 'Vỡ nợ · chiến lược',
  AVAILABLE: 'Chưa thế chấp', PLEDGED: 'Đang thế chấp', RELEASED: 'Đã giải chấp',
  FORECLOSED: 'Đã thu giữ', SOLD: 'Đã bán',
};
const typeLabels = { background: 'Bối cảnh', music: 'Nhạc nền', character: 'Nhân vật', story: 'Cốt truyện' };
const fieldLabels = {
  id: 'Mã', name: 'Tên', developerId: 'Studio', investorId: 'Nhà đầu tư', buyerId: 'Người mua',
  assetId: 'Tài nguyên', loanId: 'Khoản vay', principal: 'Gốc vay', debt: 'Nợ hợp đồng gốc',
  fundedMonth: 'Tháng cấp vốn', originalDueMonth: 'Hạn ban đầu', dueMonth: 'Hạn hiện tại',
  settledMonth: 'Tháng xử lý', extendedMonth: 'Tháng gia hạn', extensionCount: 'Số lần gia hạn',
  extensionAssessment: 'Đánh giá khi gia hạn', status: 'Trạng thái', defaultType: 'Nguyên nhân vỡ nợ',
  cash: 'Tiền mặt', creatorId: 'Tác giả gốc', originalAuthor: 'Tác giả', originalOwnerId: 'Chủ quyền ban đầu',
  ownerId: 'Chủ quyền hiện tại', title: 'Tên', type: 'Loại', recovery: 'Đã thu hồi', salePrice: 'Giá bán',
  retentionValue: 'Lợi ích giữ tài nguyên', realizedProfit: 'Lãi/lỗ đã thực hiện',
  economicCapital: 'Tiền + gốc vay đang mở', progress: 'Tiến độ', completed: 'Hoàn thành',
  completedMonth: 'Tháng hoàn thành', cohortMonth: 'Tháng tham gia', monthlyCost: 'Chi phí / tháng',
  monthlyIncomeBase: 'Doanh thu cơ sở / tháng', replacementCost: 'Chi phí thay thế', neighbors: 'Liên kết',
  quality: 'Chất lượng', skill: 'Tốc độ phát triển', assetDependence: 'Mức phụ thuộc tài nguyên',
  needsReplacement: 'Cần tài nguyên thay thế', replacementPurchased: 'Đã mua thay thế',
  initialCapital: 'Vốn ban đầu', riskAppetite: 'Khẩu vị rủi ro', fundedCount: 'Khoản đã cấp',
  settledCount: 'Khoản đã xử lý', defaultCount: 'Khoản vỡ nợ', discountedCashFlow: 'Dòng tiền chiết khấu',
  preferences: 'Ưu tiên tài nguyên', purchases: 'Tài nguyên đã mua', refillMultiplier: 'Hệ số bổ sung tiền',
  pledgedLoanId: 'Khoản thế chấp', baseValue: 'Giá trị cơ sở', foreclosedMonth: 'Tháng thu giữ',
  soldMonth: 'Tháng bán', month: 'Tháng', amount: 'Số tiền',
  settlementAmount: 'Đã thanh toán', concession: 'Được giảm nợ',
};
const preferred = {
  loans: ['id', 'developerId', 'investorId', 'principal', 'debt', 'settlementAmount', 'concession', 'originalDueMonth', 'dueMonth', 'extensionCount', 'status', 'recovery'],
  assets: ['id', 'title', 'type', 'creatorId', 'ownerId', 'status', 'salePrice'],
  developers: ['id', 'cash', 'progress', 'completed', 'status', 'assetId'],
  investors: ['id', 'cash', 'economicCapital', 'realizedProfit'],
  buyers: ['id', 'cash', 'preferences'],
};
let state;
let defaults;
let playing = false;
let busy = false;
let timeout;
let experiments;
let experimentRequest = 0;
let gameExample;
let gameRequest = 0;

async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Không thể thực hiện yêu cầu.');
  return result;
}
function setBusy(value) {
  busy = value;
  for (const id of ['step', 'step-year', 'run']) $(id).disabled = value || !state || state.done;
  $('play').disabled = !state || state.done || (value && !playing);
  $('apply-config').disabled = value || !state;
  $('workspace').setAttribute('aria-busy', String(value));
}
function stop() {
  playing = false;
  clearTimeout(timeout);
  $('play').textContent = 'Tự chạy';
}
async function mutate(path, body = {}, keepPlaying = false) {
  if (busy) return;
  if (!keepPlaying) stop();
  setBusy(true);
  $('notice').textContent = '';
  try {
    state = await api(path, body);
    if (path === '/api/reset') {
      applyConfig(state.config);
      matchPreset();
      updateConfigStatus();
    }
    render();
    if (state.done) stop();
  } catch (error) {
    stop();
    $('notice').textContent = error.message;
  } finally { setBusy(false); }
}

function metric(label, value, detail) {
  return `<div class="metric"><span class="label">${escapeHTML(label)}</span><span class="value">${escapeHTML(value)}</span><span class="detail">${escapeHTML(detail)}</span></div>`;
}
function lineChart(id, series, options = {}) {
  const history = state.history || [];
  const width = 560, height = 240, left = 52, top = 16, right = 16, bottom = 42;
  const maxX = Math.max(1, state.month);
  const values = history.flatMap(row => series.map(s => Number(row[s.key]) || 0));
  const minimum = Math.min(0, ...values), maximum = Math.max(options.percent ? 1 : 0, ...values, 1);
  const pad = options.percent ? 0 : (maximum - minimum) * .07;
  const minY = minimum < 0 ? minimum - pad : 0, maxY = maximum + pad;
  const x = month => left + month / maxX * (width - left - right);
  const y = value => top + (maxY - value) / (maxY - minY) * (height - top - bottom);
  const short = value => options.percent ? Math.round(value * 100) + '%' : Math.abs(value) >= 1000 ? fmt(value / 1000) + 'k' : fmt(value);
  let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHTML(series.map(s => s.label).join(', '))}. Trục ngang: tháng.">`;
  const shockStart = state.config.shockMonth, shockEnd = shockStart + state.config.shockDuration;
  if (state.config.shockSeverity > 0 && shockStart <= state.month && shockEnd > 0) {
    const start = x(Math.max(0, shockStart)), end = x(Math.min(state.month, shockEnd));
    if (end > start) svg += `<rect x="${start}" y="${top}" width="${end - start}" height="${height - top - bottom}" fill="#f3e9d4"/>`;
  }
  for (let i = 0; i <= 4; i++) {
    const v = minY + (maxY - minY) * i / 4, yy = y(v);
    svg += `<line x1="${left}" x2="${width - right}" y1="${yy}" y2="${yy}" stroke="#e7ece7"/><text x="${left - 9}" y="${yy + 4}" text-anchor="end" font-size="11" fill="#708174">${escapeHTML(short(v))}</text>`;
  }
  const ticks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(state.month * i / 4)))];
  for (const month of ticks) svg += `<text x="${x(month)}" y="${height - 23}" text-anchor="middle" font-size="11" fill="#708174">${month}</text>`;
  svg += `<text x="${width - right}" y="${height - 4}" text-anchor="end" font-size="10" fill="#829185">Tháng</text>`;
  for (const s of series) {
    const points = history.map(row => `${x(row.month)},${y(Number(row[s.key]) || 0)}`).join(' ');
    svg += `<polyline points="${points}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (history.length === 1) svg += `<circle cx="${x(history[0].month)}" cy="${y(Number(history[0][s.key]) || 0)}" r="2.5" fill="${s.color}"/>`;
  }
  svg += '</svg><div class="legend">' + series.map(s => `<span><i class="swatch" style="background:${s.color}"></i>${escapeHTML(s.label)}</span>`).join('');
  if (state.config.shockSeverity > 0 && shockStart < state.month && shockEnd > 0) svg += '<span><i class="swatch" style="background:#decba2"></i>Cú sốc thanh khoản</span>';
  $(id).innerHTML = svg + '</div>';
}
function valueText(key, value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (key === 'status' || key === 'defaultType') return statusLabels[value] || value;
  if (key === 'type') return typeLabels[value] || value;
  if (key === 'ownerId' && value === 'MARKET_MAKER') return 'Bên mua đối chứng';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${typeLabels[k] || fieldLabels[k] || k}: ${valueText(k, v)}`).join(' · ');
  if (key === 'progress' || key === 'riskAppetite' || key === 'skill') return pct(value);
  if (typeof value === 'number') return fmt(value);
  return value;
}
function statusBadge(item) {
  const status = item.status;
  const label = status === 'ACTIVE' && item.extensionCount > 0 ? statusLabels.EXTENDED : statusLabels[status] || status;
  const tone = status.startsWith('DEFAULT') || status === 'FORECLOSED' ? 'negative'
    : status === 'EXTENDED' || (status === 'ACTIVE' && item.extensionCount > 0) ? 'pending'
    : ['REPAID', 'RELEASED', 'SOLD'].includes(status) ? 'positive' : '';
  return `<span class="status ${tone}">${escapeHTML(label)}</span>`;
}
function inspect(item, title) {
  $('inspect-title').textContent = title;
  $('inspect-fields').innerHTML = Object.entries(item).filter(([key]) => Object.hasOwn(fieldLabels, key)).map(([key, value]) =>
    `<div><dt>${escapeHTML(fieldLabels[key])}</dt><dd>${key === 'status' ? statusBadge(item) : escapeHTML(valueText(key, value))}</dd></div>`).join('');
  $('inspect-content').textContent = JSON.stringify(item, null, 2);
  $('inspect').querySelector('.raw-data').open = false;
  $('inspect').showModal();
}

function network() {
  const allInvestors = state.investors || [], allDevelopers = state.developers || [];
  const investors = allInvestors.slice(0, 100), developers = allDevelopers.slice(0, 90);
  const positions = new Map();
  const width = 950, padding = 48;
  const investorRows = Math.max(1, Math.ceil(investors.length / 12));
  const studioTop = 76 + investorRows * 64 + 50;
  const studioRows = Math.max(1, Math.ceil(developers.length / 24));
  const height = studioTop + (studioRows - 1) * 50 + 46;
  const place = (actors, maximumColumns, startY, rowGap, investor) => {
    const columns = Math.min(maximumColumns, Math.max(1, actors.length));
    const spacing = (width - padding * 2) / Math.max(1, columns - 1);
    actors.forEach((actor, i) => {
      const row = Math.floor(i / columns), column = i % columns;
      const rowCount = Math.min(columns, actors.length - row * columns);
      const startX = (width - (rowCount - 1) * spacing) / 2;
      positions.set(String(actor.id), { x: startX + column * spacing, y: startY + row * rowGap, actor, investor });
    });
  };
  place(investors, 12, 76, 64, true);
  place(developers, 24, studioTop, 50, false);
  let svg = `<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="Mạng liên kết nhà đầu tư và studio">`;
  const edgeOpacity = (state.network?.edges?.length || 0) > 500 ? '.18' : '.4';
  for (const edge of state.network?.edges || []) {
    const source = positions.get(String(edge.source ?? edge.from ?? edge[0]));
    const target = positions.get(String(edge.target ?? edge.to ?? edge[1]));
    if (source && target) svg += `<line x1="${source.x}" y1="${source.y}" x2="${target.x}" y2="${target.y}" stroke="#bfd0c3" stroke-width=".7" opacity="${edgeOpacity}"/>`;
  }
  svg += `<text class="group-label" x="24" y="27">Nhà đầu tư</text><text class="group-label" x="24" y="${studioTop - 29}">Studio</text>`;
  for (const [id, p] of positions) {
    const color = p.investor ? '#17675b' : p.actor.status === 'EXTENDED' ? '#ae813d' : String(p.actor.status).startsWith('DEFAULT') ? '#bd6460' : '#82998d';
    svg += `<circle data-agent="${escapeHTML(id)}" tabindex="0" role="button" aria-label="${escapeHTML(p.actor.name || id)}, ${escapeHTML(statusLabels[p.actor.status] || 'nhà đầu tư')}" cx="${p.x}" cy="${p.y}" r="${p.investor ? 10 : 5}" fill="${color}"><title>${escapeHTML(p.actor.name || id)} · tiền ${fmt(p.actor.cash)}</title></circle>`;
    if (p.investor) svg += `<text class="agent-label" x="${p.x}" y="${p.y - 18}" text-anchor="middle" font-size="11" fill="#5b7262">${escapeHTML(id)}</text>`;
  }
  $('network').innerHTML = svg + '</svg>';
  const limits = [];
  if (allDevelopers.length > developers.length) limits.push(`${developers.length} studio`);
  if (allInvestors.length > investors.length) limits.push(`${investors.length} nhà đầu tư`);
  $('network-note').textContent = `${allDevelopers.length} studio · ${allInvestors.length} nhà đầu tư · ${state.network?.edges?.length || 0} liên kết` + (limits.length ? ` · hiển thị ${limits.join(', ')} đầu tiên` : '');
  const open = node => { const data = positions.get(node.dataset.agent); if (data) inspect(data.actor, data.actor.name || data.actor.id); };
  $('network').querySelectorAll('circle').forEach(node => {
    node.addEventListener('click', () => open(node));
    node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(node); } });
  });
}
function table() {
  const kind = $('entity-kind').value;
  const items = state[kind] || [];
  $('entity-count').textContent = items.length > 100 ? `Hiển thị 100 / ${fmt(items.length)} bản ghi · chọn để xem chi tiết` : `${fmt(items.length)} bản ghi · chọn để xem chi tiết`;
  if (!items.length) { $('entity-table').innerHTML = '<div class="empty">Chưa có dữ liệu.</div>'; return; }
  const keys = preferred[kind].filter(k => items.some(item => k in item));
  const cell = (item, key) => key === 'status' ? statusBadge(item) : escapeHTML(valueText(key, item[key]));
  $('entity-table').innerHTML = '<table><thead><tr>' + keys.map(key => `<th scope="col">${escapeHTML(fieldLabels[key])}</th>`).join('') + '</tr></thead><tbody>' + items.slice(0, 100).map((item, i) => `<tr tabindex="0" data-index="${i}" aria-label="Xem ${escapeHTML(item.name || item.id)}">` + keys.map(key => `<td>${cell(item, key)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
  $('entity-table').querySelectorAll('tbody tr').forEach(row => {
    const open = () => { const item = items[Number(row.dataset.index)]; inspect(item, item.name || item.title || item.id); };
    row.addEventListener('click', open);
    row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
  });
}
function eventText(event) {
  switch (event.type) {
    case 'LOAN_FUNDED': return `${event.developerId} nhận ${fmt(event.amount)} từ ${event.investorId}`;
    case 'LOAN_EXTENDED': return `${event.developerId} được gia hạn ${event.extensionMonths} tháng`;
    case 'LOAN_REPAID': return `${event.developerId} trả ${fmt(event.amount)}, giữ tài nguyên` + (event.concession > 0 ? ` · giảm nợ ${fmt(event.concession)}` : '');
    case 'SETTLEMENT_GAME': return `${event.developerId}: ${event.investorAction === 'REDUCED' ? 'đề nghị giảm nợ còn' : 'giữ nghĩa vụ'} ${fmt(event.offer)} · ${event.outcome === 'PAY' ? 'thanh toán' : 'giao tài nguyên'}`;
    case 'DEFAULT_INABILITY': return `${event.developerId} vỡ nợ do thiếu tiền`;
    case 'DEFAULT_STRATEGIC': return `${event.developerId} chọn chuyển quyền tài nguyên thay trả nợ`;
    case 'ASSET_SOLD': return `${event.assetId} được bán với giá ${fmt(event.amount)}`;
    case 'PROJECT_COMPLETED': return `${event.developerId} hoàn thành sản phẩm`;
    case 'RESOURCE_REPLACED': return `${event.developerId} mua tài nguyên thay thế`;
    default: return event.message || 'Cập nhật mô phỏng';
  }
}
function renderEvents() {
  $('events').innerHTML = (state.events || []).slice(-30).reverse().map(event => {
    const context = [event.loanId, event.type === 'ASSET_SOLD' ? event.buyerId === 'MARKET_MAKER' ? 'Bên mua đối chứng' : event.buyerId : event.assetId];
    if (hasNumber(event.dueMonth)) context.push(`Hạn: tháng ${event.dueMonth}`);
    return `<li><time>Tháng ${escapeHTML(event.month)}</time><div><span class="event-title">${escapeHTML(eventText(event))}</span><span class="event-meta">${escapeHTML(context.filter(Boolean).join(' · '))}</span></div></li>`;
  }).join('') || '<li class="empty">Chưa có hoạt động.</li>';
}
function render() {
  const m = state.metrics;
  $('month-label').textContent = `Tháng ${state.month} / ${state.config.months}`;
  const shock = state.config.shockSeverity > 0 && state.month >= state.config.shockMonth && state.month < state.config.shockMonth + state.config.shockDuration;
  const cutoff = state.config.originationEndMonth;
  const runOff = cutoff >= 0 && state.month > cutoff;
  $('phase-label').textContent = state.done ? 'Đã kết thúc' : shock ? 'Cú sốc thanh khoản' : runOff ? 'Theo dõi tất toán' : 'Đang cấp vốn';
  $('phase-label').dataset.phase = state.done ? 'done' : shock ? 'shock' : runOff ? 'runoff' : 'funding';
  $('progress').max = state.config.months;
  $('progress').value = state.month;
  const lastPossibleFunding = cutoff < 0 ? state.config.months : Math.min(cutoff, state.config.months);
  const requiredHorizon = lastPossibleFunding + state.config.termMonths + (state.config.extensionPolicy === 'conditional' ? state.config.extensionMonths : 0);
  const warnings = [];
  if (state.config.months < requiredHorizon) warnings.push(`Thời gian quan sát chưa bao phủ toàn bộ hạn vay (cần đến tháng ${requiredHorizon}).`);
  if (state.done && m.openLoans) warnings.push(`Còn ${fmt(m.openLoans)} khoản mở, gồm ${fmt(m.pendingExtensionLoans)} khoản đang gia hạn.`);
  if (warnings.length) warnings.push('Khoản chưa xử lý không được tính là trả thành công.');
  $('research-status').hidden = warnings.length === 0;
  $('research-status').textContent = warnings.join(' ');
  $('metrics').innerHTML = [
    metric('Dự án hoàn thành', fmt(m.completedProjects), `${pct(m.completionRate)} số khoản đã cấp`),
    metric('Khoản đã cấp', fmt(m.fundedLoans), `${fmt(m.openLoans)} đang mở · ${fmt(m.maturedLoans)} đã xử lý`),
    metric('Tỷ lệ vỡ nợ', m.maturedLoans ? pct(m.defaultRate) : '—', `Trong ${fmt(m.maturedLoans)} khoản đã xử lý`),
    metric('Vốn khả dụng', fmt(m.investorCash), 'Tiền mặt của các nhà đầu tư'),
  ].join('');
  $('secondary-metrics').innerHTML = [
    metric('Tiếp cận vốn', pct(m.fundingRate), `${fmt(m.developerCount)} studio`),
    metric('Khoản từng gia hạn', fmt(m.extendedLoans), `${fmt(m.pendingExtensionLoans)} mở · ${fmt(m.extendedRepaidLoans)} trả · ${fmt(m.extendedDefaultedLoans)} vỡ nợ`),
    metric('Tài nguyên đã bán', fmt(m.soldAssets), `${fmt(m.unsoldAssets)} còn tồn kho`),
    metric('Giá bán bình quân', m.soldAssets ? fmt(m.averageSalePrice) : '—', `Thu hồi / gốc vỡ nợ: ${m.defaultedLoans ? pct(m.meanRecoveryRatio) : '—'}`),
    metric('Tập trung vốn (Gini)', Number(m.capitalGini).toLocaleString('vi-VN', { maximumFractionDigits: 3 }), `Tiền + gốc vay mở · lớn nhất ${pct(m.topInvestorShare)}`),
    metric('Nhận vốn trong 12 tháng', m.fundingWindowEligible ? pct(m.fundedWithin12MonthsRate) : '—', `${fmt(m.fundedWithin12Months)} / ${fmt(m.fundingWindowEligible)} studio đủ thời gian quan sát`),
    metric('Chờ vốn bình quân', fmt(m.averageFundingWait) + ' tháng', `Khoản đã cấp · ${fmt(m.waitingDevelopers)} studio còn chờ`),
    metric('Dòng tiền chiết khấu', fmt(m.investorDiscountedCashFlow), `${pct(state.config.discountRateAnnual)}/năm · chưa tính giá trị khoản mở và tồn kho`),
  ].join('');
  $('accounting-note').textContent = `Sai lệch đối soát tiền: ${fmt(state.accounting?.residual)}. Hoàn thành / 100 vốn ban đầu: ${fmt(m.completedPer100Capital)}. Vỡ nợ: ${fmt(m.inabilityDefaults)} do thiếu tiền, ${fmt(m.strategicDefaults)} do lựa chọn chiến lược.`;
  lineChart('chart-defaults', [{ key: 'maturedLoans', label: 'Đã xử lý', color: '#a3b4a9' }, { key: 'repaidLoans', label: 'Trả nợ', color: '#17675b' }, { key: 'defaultedLoans', label: 'Vỡ nợ', color: '#bd6460' }]);
  lineChart('chart-capital', [{ key: 'investorCash', label: 'Tiền khả dụng', color: '#17675b' }, { key: 'investorRealizedProfit', label: 'Lãi/lỗ đã thực hiện', color: '#a88143' }]);
  lineChart('chart-inventory', [{ key: 'soldAssets', label: 'Đã bán (lũy kế)', color: '#17675b' }, { key: 'unsoldAssets', label: 'Tồn kho', color: '#bd6460' }]);
  lineChart('chart-funding', [{ key: 'fundingRate', label: 'Được cấp vốn / studio', color: '#17675b' }, { key: 'completionRate', label: 'Hoàn thành / khoản đã cấp', color: '#7c7baa' }], { percent: true });
  lineChart('chart-extensions', [{ key: 'extendedLoans', label: 'Từng gia hạn', color: '#a3b4a9' }, { key: 'pendingExtensionLoans', label: 'Đang mở', color: '#ae813d' }, { key: 'extendedRepaidLoans', label: 'Đã trả', color: '#17675b' }, { key: 'extendedDefaultedLoans', label: 'Vỡ nợ', color: '#bd6460' }]);
  lineChart('chart-discounted', [{ key: 'investorDiscountedCashFlow', label: 'Dòng tiền ròng chiết khấu', color: '#7c7baa' }]);
  network();
  table();
  renderEvents();
  renderGameTheory();
}

const gameNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const gameMoney = cents => hasNumber(cents) ? gameNumber.format(Number(cents) / 100) : '—';
const gameResponse = action => action === 'PAY' ? 'Trả' : 'Giao';
const gameInvestor = action => action === 'REDUCED' ? 'Đề nghị giảm nợ' : 'Giữ nghĩa vụ gốc';
function gameStrategy(strategy) { return strategy.responses.map(gameResponse).join(' / '); }
function renderGameTheory() {
  const entries = (state?.loans || []).filter(loan => loan.gameTheory).slice().reverse();
  const previous = $('game-source').value || 'example';
  $('game-source').innerHTML = '<option value="example">Ví dụ điều chỉnh</option>' + entries.map(loan => `<option value="${escapeHTML(loan.id)}">${escapeHTML(loan.id)} · ${escapeHTML(loan.developerId)} · tháng ${escapeHTML(loan.gameTheory.month)}</option>`).join('');
  $('game-source').value = previous === 'example' || entries.some(loan => loan.id === previous) ? previous : 'example';
  const record = entries.find(loan => loan.id === $('game-source').value);
  const game = record?.gameTheory || gameExample;
  $('game-example-form').hidden = Boolean(record);
  $('game-mode-note').textContent = state?.config.settlementMode === 'nash'
    ? 'Lượt đang chạy sử dụng tái cơ cấu chiến lược sau bước xét gia hạn.'
    : 'Lượt đang chạy dùng quy tắc trả nợ. Chọn kịch bản Tái cơ cấu chiến lược để áp dụng trò chơi.';
  const m = state?.metrics || {};
  $('game-metrics').innerHTML = [
    metric('Khoản đã phân tích', fmt(m.gameTheoryDecisions || 0), 'Trò chơi tại đáo hạn'),
    metric('Trả theo giảm nợ', fmt(m.restructuredRepaidLoans || 0), 'Khoản đã chuyển tiền thực'),
    metric('Tổng giảm nợ', fmt(m.contractConcessions || 0), 'Không phải dòng tiền vào'),
    metric('Có Nash ngoài SPE', fmt(m.nonCredibleNashGames || 0), 'Khoản có phản ứng ngoài nhánh chưa tối ưu'),
  ].join('');
  $('game-source-note').textContent = record
    ? `${record.id} · tháng ${record.gameTheory.month} · nghĩa vụ ban đầu ${fmt(record.debt)}` + (record.status === 'REPAID' ? ` · thanh toán ${fmt(record.settlementAmount)} · giảm ${fmt(record.concession)}` : ' · chuyển quyền tài nguyên')
    : entries.length ? `${fmt(entries.length)} khoản đã có quyết định chiến lược. Có thể chọn khoản để xem dữ liệu tại lúc xử lý.` : 'Chưa có khoản được xử lý theo trò chơi. Ví dụ dưới đây có thể phân tích ngay.';
  if (!game) {
    $('game-selected').textContent = 'Đang tải tình huống…';
    $('game-payoffs').textContent = '';
    $('game-equilibrium-count').textContent = '';
    $('game-matrix').innerHTML = '';
    $('game-equilibria').innerHTML = '';
    $('game-deviation-note').textContent = '';
    return;
  }
  const selected = game.selected;
  $('game-equilibrium-count').textContent = `${game.pureNash.length} Nash thuần · ${game.subgamePerfect.length} SPE thuần`;
  $('game-selected').textContent = `${gameInvestor(selected.investorAction)}: ${gameMoney(selected.offerCents)}. Studio ${selected.outcome === 'PAY' ? 'thanh toán và giữ tài nguyên' : 'giao tài nguyên'}.`;
  $('game-payoffs').textContent = `Lợi ích studio: ${gameMoney(selected.studioPayoffCents)} · lợi ích nhà đầu tư: ${gameMoney(selected.investorPayoffCents)}. C = ${gameMoney(game.inputs.cashCents)}; D = ${gameMoney(game.inputs.debtCents)}; V = ${gameMoney(game.inputs.retentionValueCents)}; R dự báo = ${gameMoney(game.inputs.recoveryEstimateCents)}.`;
  $('game-matrix').innerHTML = '<table class="game-payoff"><thead><tr><th scope="col">Đề nghị nhà đầu tư</th>' + game.studioStrategies.map(strategy => `<th scope="col"><span class="strategy-label">${escapeHTML(gameStrategy(strategy))}</span><span class="strategy-context">Giữ nợ / Giảm nợ</span></th>`).join('') + '</tr></thead><tbody>' + game.prices.map((price, ri) => '<tr><th scope="row">' + escapeHTML(gameInvestor(price.id)) + '<span class="strategy-context">' + escapeHTML(gameMoney(price.amountCents)) + '</span></th>' + game.studioStrategies.map((strategy, ci) => {
    const payoff = game.payoffMatrix[ri][ci];
    const equilibrium = game.pureNash.find(item => item.investorAction === price.id && item.studioStrategy === strategy.id);
    const chosen = selected.investorAction === price.id && selected.studioStrategy === strategy.id;
    const marker = chosen ? 'SPE được chọn' : equilibrium?.isSubgamePerfect ? 'Nash · SPE' : equilibrium ? 'Nash' : '';
    return `<td${chosen ? ' class="game-chosen"' : ''}><span class="payoff-value">(${escapeHTML(gameMoney(payoff.studioUtilityCents))}; ${escapeHTML(gameMoney(payoff.investorCents))})</span>${marker ? `<span class="equilibrium-mark">${marker}</span>` : ''}</td>`;
  }).join('') + '</tr>').join('') + '</tbody></table>';
  $('game-equilibria').innerHTML = '<table class="game-equilibria"><thead><tr><th scope="col">Nhà đầu tư</th><th scope="col">Studio: giữ nợ / giảm nợ</th><th scope="col">Tính hoàn hảo</th></tr></thead><tbody>' + game.pureNash.map(item => {
    const strategy = game.studioStrategies.find(strategy => strategy.id === item.studioStrategy);
    return `<tr><td>${escapeHTML(gameInvestor(item.investorAction))}</td><td>${escapeHTML(gameStrategy(strategy))}</td><td>${item.isSubgamePerfect ? 'Tối ưu ở mọi nhánh (SPE)' : 'Chưa tối ưu ở mọi nhánh'}</td></tr>`;
  }).join('') + '</tbody></table>';
  $('game-deviation-note').textContent = `Với SPE được chọn, lợi ích tối đa khi một bên tự đổi chiến lược là ${gameMoney(selected.maxDeviationGainCents)}; lợi ích tăng thêm từ đổi phản ứng ở nhánh bất kỳ là ${gameMoney(selected.maxResponseRegretCents)}.`;
}
$('game-source').addEventListener('change', () => {
  $('game-form-status').textContent = '';
  renderGameTheory();
});
$('game-example-form').addEventListener('submit', async event => {
  event.preventDefault();
  const ticket = ++gameRequest;
  const input = Object.fromEntries([...new FormData($('game-example-form'))].map(([key, value]) => [key, Number(value)]));
  $('game-analyze').disabled = true;
  $('game-form-status').textContent = 'Đang phân tích…';
  try {
    const result = await api('/api/game-theory/analyze', input);
    if (ticket !== gameRequest) return;
    gameExample = result;
    $('game-form-status').textContent = 'Đã cập nhật ma trận và cân bằng.';
    renderGameTheory();
  } catch (error) {
    if (ticket === gameRequest) $('game-form-status').textContent = error.message;
  } finally { if (ticket === gameRequest) $('game-analyze').disabled = false; }
});
async function loadGameExample() {
  const ticket = ++gameRequest;
  try {
    const result = await api('/api/game-theory/example');
    if (ticket !== gameRequest) return;
    gameExample = result;
    renderGameTheory();
  } catch (error) {
    if (ticket === gameRequest) {
      $('game-form-status').textContent = 'Không tải được ví dụ: ' + error.message;
      $('game-selected').textContent = 'Chưa có dữ liệu phân tích.';
    }
  }
}

function activateView(name, focus = false) {
  document.querySelectorAll('[role="tab"]').forEach(tab => {
    const selected = tab.dataset.view === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !selected;
    if (selected && focus) tab.focus();
  });
}
document.querySelectorAll('[role="tab"]').forEach(tab => {
  tab.addEventListener('click', () => activateView(tab.dataset.view));
  tab.addEventListener('keydown', event => {
    const tabs = [...document.querySelectorAll('[role="tab"]')], index = tabs.indexOf(tab);
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next !== undefined) { event.preventDefault(); activateView(tabs[next].dataset.view, true); }
  });
});
function readConfig() {
  return Object.fromEntries([...new FormData($('config-form'))].map(([key, value]) => [key, stringConfigKeys.includes(key) ? value : Number(value)]));
}
function presetConfig(preset) {
  const communityInvestors = { community20: 20, community40: 40, 'community20-none': 20, nash: 20 };
  const community = Object.hasOwn(communityInvestors, preset);
  const extensionPreset = community || ['extension6', 'extension3', 'none', 'extension6-tight', 'none-tight'].includes(preset);
  const config = { ...defaults,
    months: extensionPreset ? 162 : 120,
    originationEndMonth: extensionPreset ? 120 : -1,
    extensionPolicy: extensionPreset && !preset.startsWith('none') && preset !== 'community20-none' ? 'conditional' : 'none',
    extensionMonths: preset === 'extension3' ? 3 : 6,
    investors: community ? communityInvestors[preset] : 8,
    investorCapital: community ? 5600 / communityInvestors[preset] : preset.endsWith('-tight') ? 300 : 700,
    topology: preset === 'hub' ? 'hub' : 'distributed',
    resaleMode: preset === 'fixed' ? 'fixed' : 'market',
    settlementMode: preset === 'nash' ? 'nash' : 'myopic',
    restructuringDiscount: 0.2,
    shockSeverity: preset === 'baseline' ? 0 : defaults.shockSeverity };
  if (preset === 'illiquid') Object.assign(config, { buyers: 3, buyerRefill: 1, shockMonth: 30, shockSeverity: 0.9, shockDuration: 30 });
  return config;
}
function matchPreset() {
  if (!defaults) return;
  const config = readConfig();
  $('preset').value = [...$('preset').options].find(option => option.value !== 'custom' && Object.entries(presetConfig(option.value)).every(([key, value]) => config[key] === value))?.value || 'custom';
}
function updateConfigStatus() {
  $('shock-label').textContent = pct(Number($('shockSeverity').value));
  const config = readConfig();
  $('config-status').hidden = !state || Object.keys(config).every(key => config[key] === state.config[key]);
  // Readonly inputs remain in FormData, preserving all configuration fields.
  for (const id of ['extensionMonths', 'extensionMinProgress']) $(id).readOnly = config.extensionPolicy === 'none';
  $('fixedRecovery').readOnly = config.resaleMode !== 'fixed';
  $('restructuringDiscount').readOnly = config.settlementMode !== 'nash';
}
function applyConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    const input = $(key);
    if (input && input.matches('input,select')) input.value = value;
  }
  updateConfigStatus();
}
$('config-form').addEventListener('submit', event => {
  event.preventDefault();
  if (Number($('linksPerDeveloper').value) > Number($('investors').value)) {
    $('notice').textContent = 'Số liên kết mỗi studio không được lớn hơn số nhà đầu tư.';
    $('linksPerDeveloper').closest('details').open = true;
    $('linksPerDeveloper').focus();
    return;
  }
  mutate('/api/reset', readConfig());
});
$('preset').addEventListener('change', () => {
  if (defaults && $('preset').value !== 'custom') applyConfig(presetConfig($('preset').value));
});
$('config-form').addEventListener('input', event => {
  if (event.target.id === 'preset') return;
  updateConfigStatus();
  matchPreset();
});
$('config-form').addEventListener('change', event => {
  if (event.target.id === 'preset') return;
  updateConfigStatus();
  matchPreset();
});
$('step').addEventListener('click', () => mutate('/api/step', { count: 1 }));
$('step-year').addEventListener('click', () => mutate('/api/step', { count: 12 }));
$('run').addEventListener('click', () => mutate('/api/run'));
$('play').addEventListener('click', () => {
  if (playing) { stop(); setBusy(busy); return; }
  if (busy || !state || state.done) return;
  playing = true;
  $('play').textContent = 'Tạm dừng';
  const tick = async () => {
    if (!playing) return;
    await mutate('/api/step', { count: 1 }, true);
    if (playing) timeout = setTimeout(tick, 300);
  };
  tick();
});
$('entity-kind').addEventListener('change', () => state && table());
$('close-dialog').addEventListener('click', () => $('inspect').close());
$('open-help').addEventListener('click', () => $('help').showModal());
$('close-help').addEventListener('click', () => $('help').close());

const experimentMetricLabels = {
  completedProjects: 'Dự án hoàn thành', completedPer100Capital: 'Hoàn thành / 100 vốn ban đầu',
  fundedWithin12MonthsRate: 'Nhận vốn trong 12 tháng', averageFundingWait: 'Chờ vốn bình quân',
  fundingRate: 'Tỷ lệ được cấp vốn', defaultRate: 'Tỷ lệ vỡ nợ',
  investorRealizedProfit: 'Lãi/lỗ đã thực hiện', investorDiscountedCashFlow: 'Dòng tiền chiết khấu',
  extendedLoans: 'Khoản từng gia hạn', pendingExtensionLoans: 'Khoản đang gia hạn',
  extendedRepaidLoans: 'Trả nợ sau gia hạn', extendedDefaultedLoans: 'Vỡ nợ sau gia hạn',
  completedAfterExtension: 'Hoàn thành sau gia hạn',
  fundedLoans: 'Khoản đã cấp', openLoans: 'Khoản còn mở', unsoldAssets: 'Tài nguyên tồn kho',
  averageSalePrice: 'Giá bán bình quân', capitalGini: 'Tập trung vốn (Gini)',
  gameTheoryDecisions: 'Khoản phân tích chiến lược', nashReducedOffers: 'Đề nghị giảm nợ được chọn',
  restructuredRepaidLoans: 'Trả theo thỏa thuận giảm nợ', contractConcessions: 'Tổng nợ được giảm',
  nonCredibleNashGames: 'Khoản có Nash ngoài SPE', maxEquilibriumDeviationGain: 'Lợi ích tối đa khi tự đổi chiến lược',
};
function experimentTable() {
  if (!experiments) return;
  const key = $('experiment-metric').value;
  const isRate = ['fundingRate', 'defaultRate', 'fundedWithin12MonthsRate'].includes(key);
  const precise = value => hasNumber(value) ? Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 3 }) : '—';
  const formatValue = value => isRate && hasNumber(value) ? precise(value * 100) + '%' : precise(value);
  const formatEffect = value => isRate && hasNumber(value) ? precise(value * 100) + ' đpt' : precise(value);
  const labels = Object.fromEntries(experiments.design.scenarios.map(s => [s.id, s.label.replace('Vốn cơ sở', 'Vốn')]));
  const rows = experiments.summary.filter(row => row.metric === key);
  $('experiment-note').textContent = `${experiments.design.seeds} seed · ${experiments.design.scenarios.length} kịch bản · ${experiments.design.months} tháng`
    + (experiments.design.originationEndMonth === undefined ? ' · còn khoản chưa đáo hạn cuối kỳ' : '');
  $('experiment-population-note').textContent = $('experiment-set').value === 'nash'
    ? 'Bộ tái cơ cấu dùng 20 nhà đầu tư, vốn cơ sở 280/người. Dữ liệu đã lưu, không tự đổi theo lượt mô phỏng hiện tại.'
    : 'Bộ kết quả dùng 8 nhà đầu tư mỗi kịch bản, độc lập với lượt mô phỏng hiện tại.';
  const metricNotes = {
    completedAfterExtension: 'Chỉ ghi nhận thời điểm hoàn thành; không phải số dự án được cứu nhờ gia hạn.',
    investorDiscountedCashFlow: 'Chưa định giá khoản mở và tồn kho. Không đồng nhất với lợi nhuận hoặc số dư tiền.',
    defaultRate: 'Tính trên khoản đã đáo hạn và xử lý.',
    averageFundingWait: 'Chỉ tính studio đã nhận vốn.',
    fundedWithin12MonthsRate: 'Chỉ tính studio đủ thời gian quan sát, có xét mốc dừng cấp vốn.',
    contractConcessions: 'Chênh lệch giữa nghĩa vụ gốc và số tiền thực trả ở các khoản chấp nhận giảm nợ. Không phải dòng tiền vào.',
    nonCredibleNashGames: 'Số trò chơi có ít nhất một Nash thuần chưa tối ưu ở mọi nhánh, dù có thể không nằm trên đường đi được chọn.',
    maxEquilibriumDeviationGain: 'Lợi ích tăng tối đa khi một bên tự đổi chiến lược ở cân bằng cục bộ được chọn; bằng 0 khi thỏa điều kiện Nash.',
  };
  $('experiment-metric-note').textContent = metricNotes[key] || '';
  $('experiment-metric-note').hidden = !metricNotes[key];
  $('experiment-table').innerHTML = '<table><thead><tr><th scope="col">Kịch bản</th><th scope="col">Trung bình</th><th scope="col">Khoảng tin cậy 95%</th><th scope="col">Số seed</th></tr></thead><tbody>' + rows.map(row => `<tr><td>${escapeHTML(labels[row.scenario] || row.scenario)}</td><td>${escapeHTML(formatValue(row.mean))}</td><td>[${escapeHTML(formatValue(row.ci95Low))}; ${escapeHTML(formatValue(row.ci95High))}]</td><td>${row.n}</td></tr>`).join('') + '</tbody></table>';
  const effects = (experiments.effects || []).filter(row => row.metric === key);
  $('experiment-effects').innerHTML = effects.length ? '<table><thead><tr><th scope="col">Chính sách thử − tham chiếu</th><th scope="col">Chênh lệch</th><th scope="col">Khoảng tin cậy 95%</th></tr></thead><tbody>' + effects.map(row => `<tr><td>${escapeHTML(labels[row.treatment] || row.treatment)} − ${escapeHTML(labels[row.reference] || row.reference)}</td><td>${escapeHTML(formatEffect(row.mean))}</td><td>[${escapeHTML(formatEffect(row.ci95Low))}; ${escapeHTML(formatEffect(row.ci95High))}]</td></tr>`).join('') + '</tbody></table>' : '<div class="empty">Chưa có so sánh theo cặp.</div>';
}
$('experiment-metric').addEventListener('change', experimentTable);
async function loadExperiments() {
  const ticket = ++experimentRequest;
  const selectedStudy = $('experiment-set').value;
  const extensionStudy = selectedStudy === 'extensions';
  const nashStudy = selectedStudy === 'nash';
  const previousMetric = $('experiment-metric').value;
  experiments = null;
  $('experiment-metric').disabled = true;
  $('experiment-note').textContent = 'Đang tải kết quả…';
  $('experiment-metric-note').hidden = true;
  $('experiment-table').innerHTML = '';
  $('experiment-effects').innerHTML = '';
  try {
    const result = await api(nashStudy ? '/api/game-theory-experiments' : extensionStudy ? '/api/extension-experiments' : '/api/experiments');
    if (ticket !== experimentRequest) return;
    experiments = result;
    const available = new Set(result.summary.map(row => row.metric));
    $('experiment-metric').innerHTML = Object.entries(experimentMetricLabels).filter(([key]) => available.has(key)).map(([key, label]) => `<option value="${key}">${escapeHTML(label)}</option>`).join('');
    $('experiment-metric').value = available.has(previousMetric) ? previousMetric : extensionStudy || nashStudy ? 'completedProjects' : 'fundingRate';
    experimentTable();
  } catch (error) {
    if (ticket === experimentRequest) { experiments = null; $('experiment-note').textContent = error.message; }
  } finally { if (ticket === experimentRequest) $('experiment-metric').disabled = false; }
}
$('experiment-set').addEventListener('change', loadExperiments);
async function init() {
  setBusy(true);
  try {
    [defaults, state] = await Promise.all([api('/api/defaults'), api('/api/state')]);
    applyConfig(state.config);
    matchPreset();
    render();
  } catch (error) {
    $('notice').textContent = 'Không tải được mô phỏng: ' + error.message;
    $('phase-label').textContent = 'Mất kết nối';
  } finally { setBusy(false); }
  await Promise.all([loadExperiments(), loadGameExample()]);
}
init();
