// A pretend Firebase for bee•bl's filming: the real app runs on made-up demo data in memory.
// Nothing is read from or written to the real database.
const SEED = window.__BEEBL_SEED || {};
const store = {};             // path -> {id: data}
for (const [c, rows] of Object.entries(SEED)) { store[c] = {}; rows.forEach((r, i) => { const {id = c + i, ...d} = r; store[c][id] = d; }); }
const listeners = new Set();
let n = 0;
const ts = ms => ({seconds: Math.floor(ms / 1000), nanoseconds: 0, toMillis: () => ms, toDate: () => new Date(ms)});
const fix = v => (v && v.__ts) ? ts(Date.now()) : (v && v.__union) ? v : v;

export const initializeApp = () => ({}); export const getApps = () => [{}]; export const getApp = () => ({});
// auth
const user = {uid: 'demo', email: 'demo@example.com', getIdToken: async () => 'demo'};
export const getAuth = () => ({currentUser: user});
export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(user), 0); return () => {}; };
export const signInWithEmailAndPassword = async () => ({user}); export const signOut = async () => {};
export const sendPasswordResetEmail = async () => {}; export const updatePassword = async () => {};
// firestore
export const initializeFirestore = () => ({}); export const getFirestore = () => ({});
export const persistentLocalCache = () => ({}); export const persistentMultipleTabManager = () => ({});
export const serverTimestamp = () => ({__ts: 1});
export const arrayUnion = (...v) => ({__union: v}); export const arrayRemove = (...v) => ({__remove: v});
export const increment = v => ({__inc: v}); export const deleteField = () => ({__del: 1});
export const Timestamp = {now: () => ts(Date.now()), fromMillis: ts, fromDate: d => ts(+d)};
export const collection = (db, ...p) => ({kind: 'col', path: p.join('/'), filters: [], order: [], lim: 0});
export const doc = (a, ...p) => {
  if (a && a.kind === 'col') return {kind: 'doc', col: a.path, id: p[0] || ('auto' + (++n))};
  const parts = p.join('/').split('/'); const id = parts.pop(); return {kind: 'doc', col: parts.join('/'), id};
};
export const where = (f, op, v) => ({w: [f, op, v]}); export const orderBy = (f, dir = 'asc') => ({o: [f, dir]}); export const limit = k => ({l: k});
export const query = (c, ...cs) => ({...c, filters: [...c.filters, ...cs.filter(x => x.w).map(x => x.w)], order: [...c.order, ...cs.filter(x => x.o).map(x => x.o)], lim: (cs.find(x => x.l) || {}).l || c.lim});
const val = (d, f) => f === '__name__' ? d.id : f.split('.').reduce((a, k) => a == null ? a : a[k], d);
const cmp = (a, b) => { a = a && a.toMillis ? a.toMillis() : a; b = b && b.toMillis ? b.toMillis() : b; return a < b ? -1 : a > b ? 1 : 0; };
const test = (d, [f, op, v]) => { const x = val(d, f);
  switch (op) { case '==': return cmp(x, v) === 0 && x !== undefined; case '!=': return x !== v; case '<': return cmp(x, v) < 0; case '<=': return cmp(x, v) <= 0;
    case '>': return cmp(x, v) > 0; case '>=': return cmp(x, v) >= 0; case 'in': return v.includes(x); case 'not-in': return !v.includes(x);
    case 'array-contains': return (x || []).includes(v); case 'array-contains-any': return (x || []).some(y => v.includes(y)); } return true; };
const snapDoc = (col, id) => { const data = store[col] && store[col][id]; return {id, ref: {kind: 'doc', col, id}, exists: () => !!data, data: () => data ? JSON.parse(JSON.stringify(data), (k, v) => v && v.seconds !== undefined && v.nanoseconds !== undefined ? ts(v.seconds * 1000) : v) : undefined}; };
const run = q => {
  let docs = Object.keys(store[q.path] || {}).map(id => snapDoc(q.path, id));
  docs = docs.filter(s => q.filters.every(w => test({id: s.id, ...s.data()}, w)));
  for (const [f, dir] of q.order.slice().reverse()) docs.sort((a, b) => cmp(val(a.data(), f), val(b.data(), f)) * (dir === 'desc' ? -1 : 1));
  if (q.lim) docs = docs.slice(0, q.lim);
  return {docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn), docChanges: () => docs.map(d => ({type: 'added', doc: d}))};
};
export const getDoc = async r => snapDoc(r.col, r.id);
export const getDocs = async q => run(q);
export const getCountFromServer = async q => ({data: () => ({count: run(q).size})});
export const onSnapshot = (r, a, b) => {
  const cb = typeof a === 'function' ? a : b;
  const fire = () => { try { cb(r.kind === 'doc' ? snapDoc(r.col, r.id) : run(r)); } catch (e) { console.error(e); } };
  const L = {fire}; listeners.add(L); setTimeout(fire, 20);
  return () => listeners.delete(L);
};
const changed = () => setTimeout(() => listeners.forEach(l => l.fire()), 10);
const apply = (old, d) => { const o = {...(old || {})};
  for (const [k, v] of Object.entries(d)) {
    if (v && v.__ts) o[k] = {seconds: Math.floor(Date.now() / 1000), nanoseconds: 0};
    else if (v && v.__union) o[k] = [...new Set([...(o[k] || []), ...v.__union])];
    else if (v && v.__remove) o[k] = (o[k] || []).filter(x => !v.__remove.includes(x));
    else if (v && v.__inc) o[k] = (o[k] || 0) + v.__inc;
    else if (v && v.__del) delete o[k];
    else o[k] = v; }
  return o; };
export const setDoc = async (r, d, opt) => { store[r.col] = store[r.col] || {}; store[r.col][r.id] = apply(opt && opt.merge ? store[r.col][r.id] : {}, d); changed(); };
export const updateDoc = async (r, d) => { store[r.col] = store[r.col] || {}; store[r.col][r.id] = apply(store[r.col][r.id], d); changed(); };
export const addDoc = async (c, d) => { const r = doc(c); await setDoc(r, d); return r; };
export const deleteDoc = async r => { if (store[r.col]) delete store[r.col][r.id]; changed(); };
export const writeBatch = () => { const ops = []; return {set: (r, d, o) => ops.push(() => setDoc(r, d, o)), update: (r, d) => ops.push(() => updateDoc(r, d)), delete: r => ops.push(() => deleteDoc(r)), commit: async () => { for (const f of ops) await f(); }}; };
export const runTransaction = async (db, fn) => fn({get: getDoc, set: setDoc, update: updateDoc, delete: deleteDoc});
// messaging / functions / storage (unused while filming)
export const getMessaging = () => ({}); export const getToken = async () => ''; export const onMessage = () => () => {}; export const isSupported = async () => false;
export const getFunctions = () => ({}); export const httpsCallable = () => async () => ({data: {}});
export const getStorage = () => ({}); export const ref = () => ({}); export const uploadBytes = async () => ({}); export const getDownloadURL = async () => '';
