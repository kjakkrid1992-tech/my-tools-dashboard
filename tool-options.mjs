const base = 'https://kjakkrid1992-tech.github.io/';
const scheduler = base + 'Shift-Scheduler/v8/';

// Published paths are not always the root of a repository. Keep known tools
// immediately usable, including when the public GitHub API is rate limited.
export const presets = [
    { displayName: 'Shift Scheduler V8', url: scheduler, category: 'พนักงาน', keywords: 'จัดกะ ตารางเวร ลงเวลา เงินเบิก เงินเดือน' },
    { displayName: 'Shift Scheduler (รุ่นเดิม)', url: base + 'Shift-Scheduler/', category: 'พนักงาน', keywords: 'จัดกะ ตารางเวร' },
    { displayName: 'เครื่องคิดต้นทุน', url: base + 'cost-calculator/', category: 'ต้นทุน', keywords: 'คำนวณต้นทุน ราคา' },
    { displayName: 'จัดออเดอร์สต็อก', url: base + 'Low-stock-Chat-Order-Builder/', category: 'สต๊อก', keywords: 'สต็อก สั่งของ' },
    { displayName: 'Preset ตอบแชท', url: base + 'Preset-Chat/', category: 'ตอบลูกค้า', keywords: 'ข้อความ แชต' },
    { displayName: 'ตอบราคาส่ง', url: base + 'quote-generator/', category: 'ตอบลูกค้า', keywords: 'ใบเสนอราคา' },
    { displayName: 'อัปเดตสต๊อก', url: base + 'Stock-Updater/', category: 'สต๊อก', keywords: 'สต็อก Loyverse TikTok Shopee' }
];

export function pageKey(value) {
    try {
        const url = new URL(value);
        return url.origin + url.pathname.replace(/(?:\/index\.html|\/)$/, '');
    } catch {
        return '';
    }
}

export const needsTab = url => pageKey(url) === pageKey(scheduler);

export async function discoverTools(request = fetch) {
    const response = await request('https://api.github.com/users/kjakkrid1992-tech/repos?sort=updated&per_page=100',
        { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('GitHub unavailable');
    const known = new Set(presets.map(tool => pageKey(tool.url)));
    const extra = [];
    for (const repo of await response.json()) {
        if (!repo.has_pages || repo.archived || repo.private || !/^[\w.-]+$/.test(repo.name) ||
            ['my-tools-dashboard', '.', '..'].includes(repo.name)) continue;
        const url = base + repo.name + '/';
        if (known.has(pageKey(url))) continue;
        known.add(pageKey(url));
        extra.push({ displayName: repo.name, url });
    }
    const checked = await Promise.allSettled(extra.map(tool =>
        request(tool.url, { method: 'HEAD', signal: AbortSignal.timeout(6000) })));
    return extra.filter((_, i) => checked[i].status === 'fulfilled' && checked[i].value.ok);
}
