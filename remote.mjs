import { matchingFields, planImport, readTool, sortTools, touchRecent, validatedTool } from './catalog.mjs';

const firebaseConfig = {
    apiKey: 'AIzaSyA1vFYbYFHr5n2G8ULRfuLcg0CDp4MuOQo',
    authDomain: 'my-tools-v2-5cf61.firebaseapp.com',
    projectId: 'my-tools-v2-5cf61',
    storageBucket: 'my-tools-v2-5cf61.appspot.com',
    messagingSenderId: '789124530524',
    appId: '1:789124530524:web:50dddbcc66e94ff0fec199'
};

export async function connectRemote() {
    const [web, fs, login] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'),
        import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js')
    ]);
    const app = web.initializeApp(firebaseConfig);
    const db = fs.getFirestore(app);
    const auth = login.getAuth(app);
    return {
        observeUser: (receive, fail) => login.onAuthStateChanged(auth, receive, fail),
        signIn: () => login.signInWithPopup(auth, new login.GoogleAuthProvider()),
        signOut: () => login.signOut(auth),
        scope: uid => connectCatalog(db, fs, uid)
    };
}

export function connectCatalog(db, api, uid) {
    const { collection, doc, query, orderBy, limit, onSnapshot, getDocFromServer, getDocsFromServer,
        runTransaction, serverTimestamp } = api;
    const tools = collection(db, 'users', uid, 'tools');
    const history = collection(db, 'users', uid, 'toolHistory');
    const catalog = doc(db, 'users', uid, 'dashboard', 'catalog');
    const preferences = doc(db, 'users', uid, 'dashboard', 'preferences');
    const deserialize = snapshot => sortTools(snapshot.docs.map(item => readTool(item.id, item.data())));
    const nextPosition = items => items.reduce((next, tool) => Math.max(next, tool.order + 1), 0);
    const changed = () => new Error('รายการเปลี่ยนจากอีกหน้าต่าง กรุณาเปิดใหม่แล้วลองอีกครั้ง');

    function requireOriginal(snapshot, original) {
        if (!snapshot.exists()) throw changed();
        const saved = readTool(snapshot.id, snapshot.data());
        if (!matchingFields(saved, original)) throw changed();
        return saved;
    }

    function commit(action, label, write) {
        const historyRef = doc(history);
        return runTransaction(db, async operation => {
            const state = (await operation.get(catalog)).data() ?? {};
            const result = await write(operation, state);
            if (!result) return;
            operation.set(catalog, { revision: (state.revision ?? 0) + 1, nextOrder: result.nextOrder ?? state.nextOrder ?? 0 });
            operation.set(historyRef, { action, label, count: result.count ?? 1, createdAt: serverTimestamp() });
        });
    }

    return {
        observeTools: (receive, fail) => onSnapshot(tools, { includeMetadataChanges: true }, snapshot =>
            receive(deserialize(snapshot), snapshot.metadata.fromCache), fail),
        observeRecent: (receive, fail) => onSnapshot(preferences, snapshot => receive(snapshot.data()?.recent ?? []), fail),
        observeHistory: (receive, fail) => onSnapshot(query(history, orderBy('createdAt', 'desc'), limit(50)), snapshot =>
            receive(snapshot.docs.map(item => ({ ...item.data(), id: item.id, time: item.data().createdAt?.toMillis() }))), fail),

        save(form, original, displayed) {
            const fields = validatedTool(form);
            const ref = original ? doc(tools, original.id) : doc(tools);
            return commit(original ? 'edit' : 'add', fields.displayName, async (operation, state) => {
                if (original) {
                    const saved = requireOriginal(await operation.get(ref), original);
                    if (matchingFields(saved, fields)) return;
                    operation.set(ref, { ...fields, order: saved.order, revision: saved.revision + 1, updatedAt: serverTimestamp() });
                    return {};
                }
                const order = Math.max(state.nextOrder ?? 0, nextPosition(displayed));
                operation.set(ref, { ...fields, order, revision: 1, updatedAt: serverTimestamp() });
                return { nextOrder: order + 1 };
            });
        },

        delete(original) {
            const ref = doc(tools, original.id);
            return commit('delete', original.displayName, async operation => {
                requireOriginal(await operation.get(ref), original);
                operation.delete(ref);
                return {};
            });
        },

        move(original, neighbor) {
            return commit('reorder', original.displayName, async operation => {
                const refs = [doc(tools, original.id), doc(tools, neighbor.id)];
                const snapshots = await Promise.all(refs.map(ref => operation.get(ref)));
                const left = requireOriginal(snapshots[0], original);
                const right = requireOriginal(snapshots[1], neighbor);
                if (left.order !== original.order || right.order !== neighbor.order) throw changed();
                if (left.order === right.order) throw new Error('พบลำดับซ้ำ กรุณากดจัดลำดับใหม่ก่อนเลื่อนรายการ');
                operation.update(refs[0], { order: right.order });
                operation.update(refs[1], { order: left.order });
                return {};
            });
        },

        recordRecent(id) {
            return runTransaction(db, async operation => {
                const saved = (await operation.get(preferences)).data()?.recent ?? [];
                if (saved[0] !== id) operation.set(preferences, { recent: touchRecent(saved, id) });
            });
        },

        async importTools(incoming, selected, displayed) {
            const initial = (await getDocFromServer(catalog)).data()?.revision ?? 0;
            const live = deserialize(await getDocsFromServer(tools));
            const oldRows = planImport(incoming, displayed);
            const rows = planImport(incoming, live);
            const choice = new Set(selected);
            const changes = rows.filter(row => choice.has(row.tool.id));
            for (const row of changes) {
                const original = oldRows.find(item => item.tool.id === row.tool.id);
                if (original?.kind !== row.kind || row.current?.id !== original.current?.id ||
                    row.current && !matchingFields(row.current, original.current)) throw changed();
            }
            await commit('import', '', async (operation, state) => {
                if ((state.revision ?? 0) !== initial) throw changed();
                let next = Math.max(state.nextOrder ?? 0, nextPosition(live));
                const allowed = changes.filter(row => row.kind === 'new' || row.kind === 'conflict');
                const destinations = allowed.map(row => doc(tools, row.current?.id ?? row.tool.id));
                const saved = await Promise.all(destinations.map(ref => operation.get(ref)));
                allowed.forEach((row, index) => {
                    const current = row.current ? requireOriginal(saved[index], row.current) : null;
                    if (!current && saved[index].exists()) throw changed();
                    operation.set(destinations[index], { ...validatedTool(row.tool), order: current?.order ?? next++,
                        revision: (current?.revision ?? 0) + 1, updatedAt: serverTimestamp() });
                });
                return allowed.length ? { nextOrder: next, count: allowed.length } : undefined;
            });
        },

        normalizeOrder(displayed) {
            return commit('reorder', '', async operation => {
                const changedPositions = displayed.filter((tool, index) => tool.order !== index);
                if (changedPositions.length > 300) throw new Error('จัดลำดับใหม่ได้สูงสุด 300 รายการต่อครั้ง');
                const refs = changedPositions.map(tool => doc(tools, tool.id));
                const snapshots = await Promise.all(refs.map(ref => operation.get(ref)));
                changedPositions.forEach((original, index) => {
                    const current = requireOriginal(snapshots[index], original);
                    if (current.order !== original.order) throw changed();
                    operation.update(refs[index], { order: displayed.indexOf(original) });
                });
                return changedPositions.length ? { count: changedPositions.length } : undefined;
            });
        }
    };
}
