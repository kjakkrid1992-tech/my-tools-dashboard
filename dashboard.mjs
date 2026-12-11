import { exportCatalog, filterTools, MAX_BACKUP_BYTES, parseCatalog, planImport, toolFields } from './catalog.mjs';
import { connectRemote } from './remote.mjs';

const $ = id => document.getElementById(id);
const text = (tag, content, className = '') => {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
};
const symbol = name => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', `./icons.svg#${name}`);
    svg.append(use);
    return svg;
};
const button = (label, icon, act) => {
    const node = text('button', label, 'button');
    node.type = 'button';
    node.prepend(symbol(icon));
    node.addEventListener('click', act);
    return node;
};
const show = (id, message, tone = '') => {
    const node = $(id);
    node.textContent = message;
    node.hidden = !message;
    node.dataset.tone = tone;
};
const wide = matchMedia('(min-width: 48rem)');
const modeButtons = [...document.querySelectorAll('.catalog-modes [data-mode]')];
const state = { tools: [], recent: [], store: null, view: 'catalog', mode: 'all', saving: false, ready: false, cache: false, session: 0 };
let service, embedded, editing, deleting, previewRows, importedTools, previewCatalog, activeImport, historyStop, repos, repoCheck;

function setSync(message = '', tone = '') {
    show('sync-status', message || (state.saving ? 'กำลังบันทึก…' : state.cache ? 'กำลังเชื่อมต่อ…' : state.ready ? 'ซิงก์แล้ว' : 'กำลังโหลด…'),
        tone || (state.ready && !state.cache && !state.saving ? 'ok' : ''));
}

function displayView(view) {
    state.view = view;
    for (const name of ['catalog', 'manage', 'embed']) $(`${name}-view`).hidden = name !== view;
    $('open-manage').hidden = view === 'manage';
    if (view !== 'embed') clearFrame();
    if (view === 'manage') renderManage();
}

function clearFrame() {
    embedded = null;
    const frame = $('tool-frame');
    if (frame.getAttribute('src') !== 'about:blank') frame.src = 'about:blank';
    $('external-tool').removeAttribute('href');
    $('embed-title').textContent = '';
    frame.title = 'เครื่องมือ';
}

function openFrame(tool) {
    if (state.view !== 'embed') displayView('embed');
    embedded = tool;
    $('embed-title').textContent = tool.displayName;
    $('tool-frame').title = tool.displayName;
    $('external-tool').href = tool.url;
    if ($('tool-frame').getAttribute('src') !== tool.url) $('tool-frame').src = tool.url;
}

function remember(tool) {
    if (!state.store || state.recent[0] === tool.id) return;
    const session = state.session;
    state.store.recordRecent(tool.id).catch(() => {
        if (session === state.session) setSync('ใช้ล่าสุดยังไม่ซิงก์', 'error');
    });
}

function canEmbed(tool) {
    return wide.matches && tool.openMode === 'embed' && tool.url.startsWith('https://');
}

function card(tool) {
    const node = $('tool-template').content.firstElementChild.cloneNode(true);
    const launch = node.querySelector('.tool-launch');
    node.querySelector('.tool-name').textContent = tool.displayName || 'เครื่องมือไม่มีชื่อ';
    launch.title = tool.displayName;
    node.querySelector('.tool-meta').textContent = tool.url
        ? [tool.category, tool.business].filter(Boolean).join(' · ') || new URL(tool.url).hostname
        : 'แก้ URL ในเมนูจัดการ';
    launch.dataset.toolId = tool.id;
    if (tool.url) launch.href = tool.url;
    else launch.setAttribute('aria-disabled', 'true');
    if (canEmbed(tool)) launch.querySelector('.launch-arrow use').setAttribute('href', './icons.svg#panel-top');
    launch.addEventListener('click', event => {
        if (!tool.url) return;
        if (canEmbed(tool) && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            openFrame(tool);
            $('close-embed').focus();
        }
        remember(tool);
    });
    const pin = node.querySelector('.pin');
    pin.disabled = !state.ready || state.cache;
    pin.dataset.pin = tool.id;
    pin.setAttribute('aria-pressed', String(tool.favorite));
    pin.setAttribute('aria-label', `${tool.favorite ? 'เลิกปักหมุด' : 'ปักหมุด'} ${tool.displayName}`);
    pin.addEventListener('click', () => write('บันทึกรายการโปรดแล้ว', () =>
        state.store.save({ ...tool, favorite: !tool.favorite }, tool, state.tools)));
    return node;
}

function populateFilter(id, values, defaultLabel) {
    const field = $(id);
    const selected = field.value;
    field.replaceChildren(new Option(defaultLabel, ''), ...values.map(value => new Option(value, value)));
    field.value = values.includes(selected) ? selected : '';
}

function renderCatalog() {
    if (!state.store) return;
    const filtered = filterTools(state.tools, $('search').value, $('category').value, $('business').value);
    const active = document.activeElement;
    const pinned = filtered.filter(tool => tool.favorite);
    let visible = [...pinned, ...filtered.filter(tool => !tool.favorite)];
    if (state.mode === 'favorites') visible = pinned;
    if (state.mode === 'recent') {
        const byId = new Map(filtered.map(tool => [tool.id, tool]));
        visible = state.recent.map(id => byId.get(id)).filter(Boolean);
    }
    $('all-tools').replaceChildren(...visible.map(card));
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === state.mode));
    let message = '';
    if (!state.ready || !state.tools.length && state.cache) message = 'กำลังโหลดเครื่องมือ…';
    else if (!state.tools.length) message = 'ยังไม่มีเครื่องมือ เพิ่มรายการได้จากเมนูจัดการ';
    else if (!visible.length) {
        if (state.mode === 'favorites' && !state.tools.some(tool => tool.favorite)) message = 'กดดาวข้างเครื่องมือเพื่อปักเป็นรายการโปรด';
        else if (state.mode === 'recent' && !state.recent.length) message = 'เครื่องมือที่เปิดล่าสุดจะแสดงที่นี่';
        else message = 'ไม่พบเครื่องมือที่ตรงกับตัวกรอง';
    }
    show('catalog-message', message);
    if (active?.dataset.pin) {
        const samePin = [...$('all-tools').querySelectorAll('[data-pin]')].find(node => node.dataset.pin === active.dataset.pin);
        const focus = samePin ?? modeButtons.find(button => button.dataset.mode === state.mode);
        focus?.focus({ preventScroll: true });
    }
}

function updateFilters() {
    const values = key => [...new Set(state.tools.map(tool => tool[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
    const categories = values('category');
    const businesses = values('business');
    populateFilter('category', categories, 'ทุกหมวด');
    populateFilter('business', businesses, 'ทุกธุรกิจ');
    $('category-options').replaceChildren(...categories.map(value => new Option(value)));
    $('business-options').replaceChildren(...businesses.map(value => new Option(value)));
}

function renderManage() {
    const ready = state.ready && !state.cache;
    $('new-tool').disabled = !ready;
    $('import-tools').disabled = !ready;
    $('export-tools').disabled = !state.ready || !state.tools.length;
    $('normalize-order').hidden = new Set(state.tools.map(tool => tool.order)).size === state.tools.length;
    $('normalize-order').disabled = !ready;
    $('manage-list').replaceChildren(...state.tools.map((tool, index) => {
        const row = text('li', '', 'manage-row');
        row.dataset.tool = tool.id;
        const label = text('div', '', 'tool-info');
        label.append(text('strong', tool.displayName || 'เครื่องมือไม่มีชื่อ'), text('span', tool.url || 'URL ต้องแก้ไข', 'tool-meta'));
        const actions = text('div', '', 'row-actions');
        function move(offset) {
            const neighbor = state.tools[index + offset];
            if (neighbor) write('บันทึกลำดับแล้ว', () => state.store.move(tool, neighbor));
        }
        const up = button('ขึ้น', 'arrow-up', () => move(-1));
        const down = button('ลง', 'arrow-down', () => move(1));
        up.disabled = index === 0 || !ready;
        down.disabled = index === state.tools.length - 1 || !ready;
        const edit = button('แก้ไข', 'pencil', () => openEditor(tool));
        const remove = button('ลบ', 'trash-2', () => {
            deleting = tool;
            show('delete-error', '');
            $('delete-question').textContent = `ลบ ${tool.displayName} ออกจากรายการเครื่องมือของคุณหรือไม่`;
            $('delete-dialog').showModal();
        });
        edit.disabled = remove.disabled = !ready;
        actions.append(up, down, edit, remove);
        row.append(label, actions);
        return row;
    }));
    show('manage-message', !ready ? 'รอการเชื่อมต่อก่อนแก้ไขรายการ' : !state.tools.length ? 'กดเพิ่มเครื่องมือเพื่อเริ่มจัดรายการ' : '');
}

async function write(success, operation, errorId, dialog) {
    if (!state.store || !state.ready || state.cache || state.saving) return false;
    const session = state.session;
    const submit = dialog?.querySelector('[type="submit"]');
    state.saving = true;
    if (submit) submit.disabled = true;
    if (errorId) show(errorId, '');
    setSync();
    try {
        await operation();
        if (session !== state.session) return false;
        dialog?.close();
        setSync(success, 'ok');
        return true;
    } catch (error) {
        if (session !== state.session) return false;
        const message = error.code ? 'บันทึกไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองอีกครั้ง' : error.message;
        if (errorId) show(errorId, message, 'error');
        setSync(message, 'error');
        return false;
    } finally {
        if (session === state.session) state.saving = false;
        if (submit) submit.disabled = false;
    }
}

const editFields = { displayName: 'edit-name', url: 'edit-url', category: 'edit-category', business: 'edit-business', keywords: 'edit-keywords', openMode: 'edit-mode' };

function openEditor(tool = null) {
    editing = tool;
    $('edit-form').reset();
    $('github-field').hidden = Boolean(tool);
    $('repo-label').hidden = true;
    $('edit-title').textContent = tool ? 'แก้ไขเครื่องมือ' : 'เพิ่มเครื่องมือ';
    show('edit-error', '');
    show('repo-status', '');
    const fields = toolFields(tool ?? {});
    for (const [key, id] of Object.entries(editFields)) $(id).value = fields[key];
    $('edit-favorite').checked = fields.favorite;
    $('edit-dialog').showModal();
    $('edit-name').focus();
}

async function loadRepositories() {
    const session = state.session;
    $('load-repos').disabled = true;
    show('repo-status', 'กำลังโหลดเว็บที่เผยแพร่บน GitHub…');
    try {
        if (!repos) {
            const response = await fetch('https://api.github.com/users/kjakkrid1992-tech/repos?sort=updated&per_page=100', { signal: AbortSignal.timeout(8000) });
            if (!response.ok) throw new Error();
            repos = (await response.json()).filter(repo => repo.has_pages && !repo.archived).map(repo => repo.name);
        }
        if (session !== state.session || !$('edit-dialog').open || editing) return;
        $('github-repo').replaceChildren(new Option('เลือก Repository', ''), ...repos.map(repo => new Option(repo, repo)));
        $('repo-label').hidden = !repos.length;
        show('repo-status', repos.length ? '' : 'ยังไม่พบเว็บ GitHub Pages กรอก URL ได้โดยตรง');
    } catch {
        if (session === state.session && $('edit-dialog').open) show('repo-status', 'โหลด GitHub ไม่สำเร็จ กรอก URL ได้โดยตรง');
    } finally {
        $('load-repos').disabled = false;
    }
}

function resetImport() {
    importedTools = previewRows = previewCatalog = null;
    $('import-form').reset();
    $('import-list').replaceChildren();
    $('apply-import').disabled = true;
    show('import-summary', '');
    show('import-error', '');
}

const importLabels = { new: 'รายการใหม่', conflict: 'ชื่อหรือรายละเอียดต่างจากรายการเดิม', same: 'ตรงกับรายการเดิม', blocked: 'รายการซ้ำหรือชนกับหลายรายการ' };
function renderImport() {
    previewCatalog = state.tools;
    previewRows = planImport(importedTools, previewCatalog);
    $('import-list').replaceChildren(...previewRows.map(row => {
        const item = text('li', '');
        const label = text('label', '', 'check');
        const choice = document.createElement('input');
        choice.type = 'checkbox';
        choice.value = row.tool.id;
        choice.checked = row.kind === 'new';
        choice.disabled = row.kind !== 'new' && row.kind !== 'conflict';
        const details = row.kind === 'conflict' ? `${importLabels.conflict} · ติ๊กเพื่ออัปเดต ${row.current.displayName}` : importLabels[row.kind];
        label.append(choice, text('span', `${row.tool.displayName} · ${details}`));
        item.append(label);
        return item;
    }));
    show('import-summary', `${previewRows.length} รายการ · เลือกเฉพาะรายการที่ต้องการนำเข้า`);
    $('apply-import').disabled = !selectedImport().length;
}

function selectedImport() {
    return [...$('import-list').querySelectorAll('input:checked:not(:disabled)')].map(input => input.value);
}

function download() {
    const parts = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date());
    const file = new Blob([exportCatalog(state.tools)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `my-tools-${parts}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function openHistory() {
    $('history-dialog').showModal();
    $('history-list').replaceChildren();
    show('history-status', 'กำลังโหลดประวัติ…');
    const session = state.session;
    const labels = { add: 'เพิ่ม', edit: 'แก้ไข', delete: 'ลบ', reorder: 'จัดลำดับ', import: 'นำเข้า' };
    const format = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
    historyStop = state.store.observeHistory(entries => {
        if (session !== state.session || !$('history-dialog').open) return;
        show('history-status', entries.length ? 'แสดงสูงสุด 50 เหตุการณ์ล่าสุด' : 'ยังไม่มีประวัติการจัดการ');
        $('history-list').replaceChildren(...entries.map(entry => {
            const item = text('li', '');
            item.append(text('strong', `${labels[entry.action] ?? 'อัปเดต'} ${entry.label || entry.count + ' รายการ'}`),
                text('span', entry.time ? format.format(entry.time) : 'กำลังบันทึก', 'muted'));
            return item;
        }));
    }, () => show('history-status', 'โหลดประวัติไม่สำเร็จ'));
}

let stopTools, stopRecent;
function beginSession(user) {
    const session = ++state.session;
    stopTools?.(); stopRecent?.(); historyStop?.();
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    editing = deleting = null;
    resetImport();
    state.tools = []; state.recent = []; state.ready = false; state.cache = false; state.saving = false;
    state.mode = 'all';
    state.store = user ? service.scope(user.uid) : null;
    $('search').value = $('category').value = $('business').value = '';
    for (const id of ['all-tools', 'manage-list', 'history-list']) $(id).replaceChildren();
    $('account-menu').open = false;
    $('app').hidden = !user;
    $('login').hidden = Boolean(user);
    $('account-name').textContent = user?.displayName || 'บัญชี Google';
    displayView('catalog');
    if (!user) return;
    setSync();
    renderCatalog();
    stopTools = state.store.observeTools((tools, cache) => {
        if (state.session !== session) return;
        state.tools = tools;
        state.cache = cache;
        state.ready = true;
        if (embedded) {
            const current = tools.find(tool => tool.id === embedded.id);
            if (!current?.url || !canEmbed(current)) displayView('catalog');
            else openFrame(current);
        }
        updateFilters();
        renderCatalog();
        if (state.view === 'manage') renderManage();
        setSync();
    }, () => {
        if (session !== state.session) return;
        setSync('โหลดรายการไม่สำเร็จ', 'error');
        show('catalog-message', 'โหลดรายการไม่สำเร็จ ลองเปิดหน้านี้ใหม่');
    });
    stopRecent = state.store.observeRecent(ids => {
        if (session !== state.session) return;
        state.recent = ids;
        renderCatalog();
    }, () => {});
}

for (const id of ['category', 'business']) $(id).addEventListener('change', renderCatalog);
$('search').addEventListener('input', renderCatalog);
for (const button of modeButtons) button.addEventListener('click', () => {
    state.mode = button.dataset.mode;
    renderCatalog();
});
wide.addEventListener('change', () => {
    if (embedded && !wide.matches) displayView('catalog');
    renderCatalog();
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('account-menu').open) {
        $('account-menu').open = false;
        $('account-menu').querySelector('summary').focus();
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && state.store && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        displayView('catalog');
        $('account-menu').open = false;
        $('search').focus();
    }
});
for (const control of document.querySelectorAll('[data-close]')) control.addEventListener('click', () => {
    if (!state.saving) control.closest('dialog').close();
});
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('cancel', event => {
    if (state.saving) event.preventDefault();
});
$('open-manage').addEventListener('click', () => { displayView('manage'); $('close-manage').focus(); });
$('close-manage').addEventListener('click', () => { displayView('catalog'); $('open-manage').focus(); });
$('close-embed').addEventListener('click', () => { displayView('catalog'); $('search').focus(); });
$('refresh-embed').addEventListener('click', () => { if (embedded) $('tool-frame').src = embedded.url; });
$('new-tool').addEventListener('click', () => openEditor());
$('load-repos').addEventListener('click', loadRepositories);
$('edit-dialog').addEventListener('close', () => repoCheck?.abort());
$('github-repo').addEventListener('change', async () => {
    const repo = $('github-repo').value;
    repoCheck?.abort();
    if (!repo) return;
    const check = repoCheck = new AbortController();
    const candidate = `https://kjakkrid1992-tech.github.io/${encodeURIComponent(repo)}/`;
    const previousName = $('edit-name').value;
    const previousUrl = $('edit-url').value;
    show('repo-status', 'กำลังตรวจว่าเปิดเว็บไซต์ได้…');
    try {
        const result = await fetch(candidate, { method: 'HEAD', signal: AbortSignal.any([check.signal, AbortSignal.timeout(6000)]) });
        if (!result.ok) throw new Error();
        if (check.signal.aborted || !$('edit-dialog').open) return;
        if ($('edit-name').value === previousName) $('edit-name').value = repo;
        if ($('edit-url').value === previousUrl) $('edit-url').value = candidate;
        show('repo-status', 'ตรวจแล้วว่าเปิดเว็บไซต์ได้');
    } catch {
        if (!check.signal.aborted && $('edit-dialog').open) {
            show('repo-status', 'ยืนยัน URL ของเว็บนี้ไม่ได้ กรุณากรอกลิงก์ที่เปิดได้โดยตรง');
        }
    }
});
$('edit-form').addEventListener('submit', event => {
    event.preventDefault();
    const fields = Object.fromEntries(Object.entries(editFields).map(([key, id]) => [key, $(id).value]));
    fields.favorite = $('edit-favorite').checked;
    write('บันทึกเครื่องมือแล้ว', () => state.store.save(fields, editing, state.tools), 'edit-error', $('edit-dialog'));
});
$('delete-form').addEventListener('submit', event => {
    event.preventDefault();
    if (deleting) write('ลบเครื่องมือแล้ว', () => state.store.delete(deleting), 'delete-error', $('delete-dialog'));
});
$('normalize-order').addEventListener('click', () => write('บันทึกลำดับแล้ว', () => state.store.normalizeOrder(state.tools)));
$('export-tools').addEventListener('click', download);
$('import-tools').addEventListener('click', () => { resetImport(); $('import-dialog').showModal(); });
$('backup-file').addEventListener('change', async () => {
    const token = activeImport = Symbol();
    const file = $('backup-file').files[0];
    resetImport();
    if (!file) return;
    try {
        if (file.size > MAX_BACKUP_BYTES) throw new Error('ไฟล์สำรองต้องมีขนาดไม่เกิน 4 MB');
        const contents = await file.text();
        if (token !== activeImport || !$('import-dialog').open) return;
        importedTools = parseCatalog(contents);
        renderImport();
    } catch (error) {
        if (token === activeImport) show('import-error', error.message, 'error');
    }
});
$('import-dialog').addEventListener('close', () => { activeImport = null; });
$('import-list').addEventListener('change', () => { $('apply-import').disabled = !selectedImport().length; });
$('import-form').addEventListener('submit', async event => {
    event.preventDefault();
    const selected = selectedImport();
    if (!selected.length || state.saving) return;
    const success = await write('นำเข้ารายการแล้ว', () => state.store.importTools(importedTools, selected, previewCatalog), 'import-error', $('import-dialog'));
    if (!success && $('import-dialog').open && importedTools) renderImport();
});
$('show-history').addEventListener('click', openHistory);
$('history-dialog').addEventListener('close', () => { historyStop?.(); historyStop = null; });
document.addEventListener('click', event => {
    if ($('account-menu').open && !$('account-menu').contains(event.target)) $('account-menu').open = false;
});
$('sign-out').addEventListener('click', async () => {
    $('account-menu').open = false;
    try { await service.signOut(); } catch { setSync('ออกจากระบบไม่สำเร็จ', 'error'); }
});
$('sign-in').addEventListener('click', async () => {
    $('sign-in').disabled = true;
    show('login-status', 'กำลังเข้าสู่ระบบ…');
    try { await service.signIn(); show('login-status', ''); }
    catch { show('login-status', 'เข้าสู่ระบบไม่สำเร็จ ลองเปิดเว็บในเบราว์เซอร์แล้วกดอีกครั้ง'); }
    finally { $('sign-in').disabled = false; }
});

try {
    service = await connectRemote();
    service.observeUser(beginSession, () => show('login-status', 'ติดต่อระบบเข้าสู่ระบบไม่สำเร็จ'));
    $('sign-in').disabled = false;
} catch {
    show('login-status', 'ติดต่อ Firebase ไม่สำเร็จ กรุณาโหลดหน้าใหม่');
}
