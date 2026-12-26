import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverTools, needsTab, pageKey, presets } from '../tool-options.mjs';
import { validatedTool } from '../catalog.mjs';

const host = 'https://kjakkrid1992-tech.github.io/';
test('known tools are available without a network request, with separate scheduler releases', () => {
    const urls = presets.map(tool => validatedTool(tool).url);
    assert.equal(new Set(urls.map(pageKey)).size, urls.length);
    assert.equal(presets.find(tool => tool.displayName === 'Shift Scheduler V8').url, host + 'Shift-Scheduler/v8/');
    assert.ok(urls.includes(host + 'Shift-Scheduler/'));
    assert.ok(!urls.includes(host + 'my-tools-dashboard/'));
});

test('V8 path variants use a new tab and match already saved entries', () => {
    const base = host + 'Shift-Scheduler/v8';
    for (const suffix of ['', '/', '/#schedule', '/index.html?cache=2']) {
        assert.equal(pageKey(base + suffix), base);
        assert.ok(needsTab(base + suffix));
    }
    assert.ok(!needsTab(host + 'Shift-Scheduler/'));
    assert.ok(!needsTab(''));
});

test('discovery only adds reachable, public Pages sites that are not already in the picker', async () => {
    const sites = ['Shift-Scheduler','my-tools-dashboard','new','new','offline','bad','../other','hidden','old','none'];
    const requests = [];
    const tools = await discoverTools(async (url, options) => {
        if (options.method !== 'HEAD') return {ok:true, json:async () => sites.map(name =>
            ({name, has_pages:name !== 'none', private:name === 'hidden', archived:name === 'old'}))};
        requests.push(url);
        if (url === host + 'offline/') throw new Error('network');
        return {ok:url !== host + 'bad/'};
    });
    assert.deepEqual(requests, ['new','offline','bad'].map(name => host + name + '/'));
    assert.deepEqual(tools, [{displayName:'new',url:host+'new/'}]);
});
