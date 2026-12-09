import { firebaseConfig } from "./config.js";

const $ = id => document.getElementById(id);
const DEMO = !firebaseConfig.apiKey;

// ---------- שכבת נתונים: Firebase (מסונכרן) או מקומי (הדגמה) ----------
let store;

if (DEMO) {
  const KEY = "shopping-items";
  const load = () => JSON.parse(localStorage.getItem(KEY) || "[]");
  let listener = () => {};
  const save = items => { localStorage.setItem(KEY, JSON.stringify(items)); listener(items); };
  store = {
    onAuth: cb => cb({ email: "demo" }),
    signIn: async () => {},
    signOut: async () => {},
    subscribe: cb => { listener = cb; cb(load()); },
    add: async name => save([...load(), { id: crypto.randomUUID(), name, done: false, createdAt: Date.now(), addedBy: "" }]),
    update: async (id, data) => save(load().map(i => i.id === id ? { ...i, ...data } : i)),
    remove: async ids => save(load().filter(i => !ids.includes(i.id))),
  };
  $("demo-banner").classList.remove("hidden");
  $("logout").classList.add("hidden");
} else {
  const V = "10.12.2";
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const auth = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);

  const app = initializeApp(firebaseConfig);
  const a = auth.getAuth(app);
  // שמירת עותק מקומי, כך שהרשימה נפתחת מיד וגם עובדת בסופר בלי קליטה.
  const db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache() });
  const col = fs.collection(db, "items");
  let unsub = null;

  store = {
    onAuth: cb => auth.onAuthStateChanged(a, cb),
    signIn: (email, pw) => auth.signInWithEmailAndPassword(a, email, pw),
    signOut: () => { unsub?.(); return auth.signOut(a); },
    subscribe: cb => {
      unsub?.();
      unsub = fs.onSnapshot(col, snap => cb(snap.docs.map(d => {
        const x = d.data();
        return { id: d.id, ...x, createdAt: x.createdAt?.toMillis?.() ?? Date.now() };
      })));
    },
    add: name => fs.addDoc(col, { name, done: false, createdAt: fs.serverTimestamp(), addedBy: a.currentUser?.email || "" }),
    update: (id, data) => fs.updateDoc(fs.doc(col, id), data),
    remove: async ids => {
      const batch = fs.writeBatch(db);
      ids.forEach(id => batch.delete(fs.doc(col, id)));
      await batch.commit();
    },
  };
}

// ---------- ממשק ----------
let items = [];
let me = "";

function shortName(email) { return email ? email.split("@")[0] : ""; }

function row(item) {
  const li = document.createElement("li");
  if (item.done) li.className = "done";

  const check = document.createElement("button");
  check.className = "check";
  check.setAttribute("aria-label", item.done ? "החזר לרשימה" : "סמן כנקנה");
  check.onclick = () => store.update(item.id, { done: !item.done });

  const name = document.createElement("div");
  name.className = "name";
  name.textContent = item.name;
  if (item.addedBy && item.addedBy !== me && !item.done) {
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = "נוסף ע״י " + shortName(item.addedBy);
    name.appendChild(who);
  }
  name.onclick = check.onclick;

  const del = document.createElement("button");
  del.className = "del";
  del.textContent = "×";
  del.setAttribute("aria-label", "מחק");
  del.onclick = () => store.remove([item.id]);

  li.append(check, name, del);
  return li;
}

function render() {
  const todo = items.filter(i => !i.done).sort((a, b) => b.createdAt - a.createdAt);
  const done = items.filter(i => i.done).sort((a, b) => a.name.localeCompare(b.name, "he"));

  $("todo").replaceChildren(...todo.map(row));
  $("todo").classList.toggle("hidden", !todo.length);
  $("empty").classList.toggle("hidden", !!todo.length);
  $("done").replaceChildren(...done.map(row));
  $("done-wrap").classList.toggle("hidden", !done.length);
  $("done-title").textContent = `נקנו (${done.length})`;
  $("count").textContent = todo.length ? `${todo.length} פריטים לקנות` : "";
}

$("add-form").onsubmit = e => {
  e.preventDefault();
  const input = $("new-item");
  const name = input.value.trim();
  input.value = "";
  if (!name) return;
  // אם הפריט כבר קיים ברשימה (גם אם סומן כנקנה) – מחזירים אותו במקום ליצור כפילות.
  const existing = items.find(i => i.name.trim().toLowerCase() === name.toLowerCase());
  if (existing) { if (existing.done) store.update(existing.id, { done: false }); }
  else store.add(name);
  input.focus();
};

$("clear-done").onclick = () => {
  const ids = items.filter(i => i.done).map(i => i.id);
  if (ids.length && confirm(`למחוק ${ids.length} פריטים שנקנו?`)) store.remove(ids);
};

$("login-form").onsubmit = async e => {
  e.preventDefault();
  $("login-err").textContent = "";
  try { await store.signIn($("email").value.trim(), $("password").value); }
  catch { $("login-err").textContent = "המייל או הסיסמה לא נכונים"; }
};

$("logout").onclick = () => { if (confirm("לצאת מהחשבון?")) store.signOut(); };

store.onAuth(user => {
  $("login").classList.toggle("hidden", !!user);
  $("app").classList.toggle("hidden", !user);
  if (user) {
    me = user.email || "";
    store.subscribe(list => { items = list; render(); });
  } else {
    items = [];
  }
});
