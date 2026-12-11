export const MAX_IMPORT = 300;
export const MAX_BACKUP_BYTES = 4 * 1024 * 1024;
export const RECENT_LIMIT = 8;
const FORMAT = 'my-tools-dashboard';
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const collator = new Intl.Collator('th', { numeric: true, sensitivity: 'base' });

const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export function toolUrl(value) {
    try {
        const url = new URL(typeof value === 'string' ? value.trim() : '');
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) return '';
        return url.href;
    } catch {
        return '';
    }
}

export function toolFields(value) {
    return {
        displayName: text(value.displayName, 120),
        url: toolUrl(value.url),
        category: text(value.category, 60),
        business: text(value.business, 80),
        keywords: text(value.keywords, 200),
        favorite: value.favorite === true,
        openMode: value.openMode === 'embed' ? 'embed' : 'tab'
    };
}

export function validatedTool(value) {
    const result = toolFields(value);
    if (!result.displayName) throw new Error('กรุณากรอกชื่อเครื่องมือ');
    if (!result.url) throw new Error('กรุณาระบุ URL ที่ขึ้นต้นด้วย https:// หรือ http:// และไม่มีชื่อผู้ใช้หรือรหัสผ่าน');
    return result;
}

export function readTool(id, value) {
    return {
        id, ...toolFields(value),
        order: Number.isSafeInteger(value.order) && value.order >= 0 && value.order < 1000000000 ? value.order : 0,
        revision: Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0
    };
}

export function sortTools(tools) {
    return [...tools].sort((a, b) => a.order - b.order || collator.compare(a.displayName, b.displayName) || a.id.localeCompare(b.id));
}

export function filterTools(tools, search = '', category = '', business = '') {
    const folded = value => value.normalize('NFKC').toLocaleLowerCase('th');
    const words = folded(search.trim()).split(/\s+/).filter(Boolean);
    return tools.filter(tool => {
        if (category && tool.category !== category || business && tool.business && tool.business !== business) return false;
        const haystack = folded([tool.displayName, tool.url, tool.category, tool.business, tool.keywords].join(' '));
        return words.every(word => haystack.includes(word));
    });
}

export function touchRecent(ids, id) {
    return [id, ...ids.filter(previous => previous !== id)].slice(0, RECENT_LIMIT);
}

export function matchingFields(a, b) {
    return JSON.stringify(toolFields(a)) === JSON.stringify(toolFields(b));
}

export function exportCatalog(tools, date = new Date()) {
    return JSON.stringify({
        format: FORMAT, version: 1, exportedAt: date.toISOString(),
        tools: sortTools(tools).map(tool => ({ id: tool.id, ...toolFields(tool), order: tool.order }))
    }, null, 2);
}

export function parseCatalog(raw) {
    if (new TextEncoder().encode(raw).length > MAX_BACKUP_BYTES) throw new Error('ไฟล์สำรองต้องมีขนาดไม่เกิน 4 MB');
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error('ไฟล์นี้ไม่ใช่ JSON ที่อ่านได้'); }
    if (data?.format !== FORMAT || data.version !== 1 || !Array.isArray(data.tools)) throw new Error('ไฟล์ไม่ใช่ข้อมูลสำรองของ My Tools รุ่นที่รองรับ');
    if (data.tools.length > MAX_IMPORT) throw new Error(`นำเข้าได้ไม่เกิน ${MAX_IMPORT} รายการต่อไฟล์`);
    const ids = new Set();
    return sortTools(data.tools.map((tool, index) => {
        if (!tool || typeof tool.id !== 'string' || !ID.test(tool.id) || ids.has(tool.id)) {
            throw new Error(`รหัสรายการที่ ${index + 1} ผิดรูปแบบหรือซ้ำกัน`);
        }
        ids.add(tool.id);
        return { ...readTool(tool.id, tool), ...validatedTool(tool) };
    }));
}

export function planImport(incoming, existing) {
    const byId = new Map(existing.map(tool => [tool.id, tool]));
    const byUrl = new Map();
    for (const tool of existing) {
        if (!tool.url) continue;
        const matches = byUrl.get(tool.url) ?? [];
        matches.push(tool);
        byUrl.set(tool.url, matches);
    }
    const claimed = new Set();
    const claimedUrls = new Set();
    return incoming.map(tool => {
        const sameId = byId.get(tool.id);
        const sameUrl = byUrl.get(tool.url) ?? [];
        const current = sameId ?? sameUrl[0];
        if (claimedUrls.has(tool.url) || current && claimed.has(current.id) ||
            sameUrl.some(match => match.id !== current.id)) return { tool, kind: 'blocked' };
        claimedUrls.add(tool.url);
        if (current) claimed.add(current.id);
        const kind = !current ? 'new' : matchingFields(tool, current) ? 'same' : 'conflict';
        return { tool, current, kind };
    });
}
