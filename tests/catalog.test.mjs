import assert from 'node:assert/strict';
import test from 'node:test';
import { exportCatalog, filterTools, parseCatalog, planImport, readTool, sortTools, toolUrl, touchRecent } from '../catalog.mjs';

const preset = readTool('preset', { displayName: 'Preset-Chat', url: 'https://example.com/preset/', order: 1,
    keywords: 'ตอบแชท ข้อความ', category: 'ตอบลูกค้า', favorite: true });
const inventory = readTool('inventory', { displayName: 'Inventory', url: 'https://example.com/inventory/', order: 0,
    category: 'สต๊อก', business: 'ร้านค้า' });

test('legacy shape loads without migrating and URL parsing rejects unusable values', () => {
    const legacy = readTool('old', { displayName: 'Old', url: 'http://example.com/old/', order: 2 });
    assert.equal(legacy.favorite, false);
    assert.equal(legacy.openMode, 'tab');
    assert.equal(legacy.revision, 0);
    assert.equal(legacy.url, 'http://example.com/old/');
    assert.equal(toolUrl('javascript:alert(1)'), '');
    assert.equal(toolUrl('https://test:secret@example.com/'), '');
    assert.equal(toolUrl('https://'), '');
});

test('searches Thai aliases and keeps shared tools visible under a business filter', () => {
    assert.deepEqual(filterTools([preset, inventory], 'ตอบแชท preset', '', 'ร้านค้า'), [preset]);
    assert.deepEqual(filterTools([preset, inventory], '', 'สต๊อก', 'ที่พัก'), []);
});

test('backup round trips ordering and favorites without including activity data', () => {
    const backup = exportCatalog([preset, { ...inventory, privateNote: 'keep out', lastOpened: 123 }]);
    assert.deepEqual(parseCatalog(backup), sortTools([preset, inventory]));
    assert(!backup.includes('privateNote') && !backup.includes('lastOpened'));
    assert.throws(() => parseCatalog('{"version":2,"tools":[]}'), /รองรับ/);
});

test('import classifies new, identical, conflict and overlapping destinations', () => {
    const incoming = [preset, { ...inventory, id: 'other-inv', displayName: 'Shop stock' },
        { ...preset, id: 'new-id', url: 'https://example.org/' }, { ...preset, id: 'again' }];
    assert.deepEqual(planImport(incoming, [preset, inventory]).map(row => row.kind), ['same', 'conflict', 'new', 'blocked']);
    assert.equal(planImport([{ ...preset, url: inventory.url }], [preset, inventory])[0].kind, 'blocked');
});

test('recent list contains at most eight distinct tools', () => {
    assert.deepEqual(touchRecent(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
    const full = 'abcdefghij'.split('');
    assert.deepEqual(touchRecent(full, 'z'), ['z', ...full.slice(0, 7)]);
});
