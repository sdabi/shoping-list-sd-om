import { firebaseConfig } from "./config.js";
import { CATEGORIES, CAT, COMMON, guessCategory, relatedTo, norm, canon } from "./categories.js";

const $ = id => document.getElementById(id);
const DEMO = !firebaseConfig.apiKey;

// ---------- שכבת נתונים: Firebase (מסונכרן) או מקומי (הדגמה) ----------
let store;

if (DEMO) {
  const KEY = "shopping-items";
  const load = () => JSON.parse(localStorage.getItem(KEY) || "[]");
  let listener = () => {};
  const LKEY = "shared-learned";
  const loadL = () => JSON.parse(localStorage.getItem(LKEY) || "{}");
  const HKEY = "shopping-history";
  const loadH = () => JSON.parse(localStorage.getItem(HKEY) || "{}");
  const emit = () => listener(load(), loadL(), loadH());
  const save = items => { localStorage.setItem(KEY, JSON.stringify(items)); emit(); };
  store = {
    onAuth: cb => cb({ email: "demo" }),
    signIn: async () => {},
    signOut: async () => {},
    subscribe: cb => { listener = cb; emit(); },
    learn: async (key, val) => { localStorage.setItem(LKEY, JSON.stringify({ ...loadL(), [key]: val })); emit(); },
    clearBought: async bought => {
      const h = loadH();
      for (const i of bought) { const k = norm(i.name); h[k] = { n: i.name, c: (h[k]?.c || 0) + 1 }; }
      localStorage.setItem(HKEY, JSON.stringify(h));
      const ids = bought.map(i => i.id);
      save(load().filter(i => !ids.includes(i.id)));
    },
    add: async (name, category) => save([...load(), { id: crypto.randomUUID(), name, category, done: false, createdAt: Date.now(), addedBy: "" }]),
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
  const LEARNED = "_learned", HISTORY = "_history";

  store = {
    onAuth: cb => auth.onAuthStateChanged(a, cb),
    signIn: (email, pw) => auth.signInWithEmailAndPassword(a, email, pw),
    signOut: () => { unsub?.(); return auth.signOut(a); },
    subscribe: cb => {
      unsub?.();
      unsub = fs.onSnapshot(col, snap => {
        // מסמך מיוחד ברשימה שמחזיק את מה שהאפליקציה למדה (פריטים חדשים וקטגוריות), משותף לשניכם.
        // ועוד מסמך שסופר כמה פעמים כל פריט נקנה (בשביל מסך ההיסטוריה).
        const learnedDoc = snap.docs.find(d => d.id === LEARNED);
        const historyDoc = snap.docs.find(d => d.id === HISTORY);
        const list = snap.docs.filter(d => !d.id.startsWith("_")).map(d => {
          const x = d.data();
          return { id: d.id, ...x, createdAt: x.createdAt?.toMillis?.() ?? Date.now() };
        });
        cb(list, learnedDoc?.data()?.k || {}, historyDoc?.data()?.h || {});
      });
    },
    learn: (key, val) => fs.setDoc(fs.doc(col, LEARNED), { k: { [key]: val } }, { merge: true }),
    add: (name, category) => fs.addDoc(col, { name, category, done: false, createdAt: fs.serverTimestamp(), addedBy: a.currentUser?.email || "" }),
    update: (id, data) => fs.updateDoc(fs.doc(col, id), data),
    remove: async ids => {
      const batch = fs.writeBatch(db);
      ids.forEach(id => batch.delete(fs.doc(col, id)));
      await batch.commit();
    },
    // "נקה קנויים": מוסיפים 1 לספירה של כל פריט בהיסטוריה ומוחקים אותו מהרשימה, בפעולה אחת.
    clearBought: async bought => {
      const batch = fs.writeBatch(db);
      const h = {};
      for (const i of bought) h[norm(i.name)] = { n: i.name, c: fs.increment(1) };
      batch.set(fs.doc(col, HISTORY), { h }, { merge: true });
      bought.forEach(i => batch.delete(fs.doc(col, i.id)));
      await batch.commit();
    },
  };
}

// ---------- ממשק ----------
let items = [];
let me = "";
let lastAdded = null; // הפריט האחרון שנוסף, בשביל ההצעות "אולי גם"
let flashName = null;  // פריט שנוסף עכשיו: גוללים אליו ומדגישים אותו לרגע
let bought = {};       // היסטוריה: { שם-מנורמל: { n: שם, c: כמה פעמים נקנה } }
let view = "list";     // "list" או "history"

function shortName(email) { return email ? email.split("@")[0] : ""; }

// זיכרון מקומי: קטגוריות ששיניתם ידנית, ושמות פריטים שהוספתם בעבר.
const LS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const learned = LS("cat-overrides", {});
let history = LS("item-history", []);
const remember = name => {
  history = [name, ...history.filter(h => norm(h) !== norm(name))].slice(0, 300);
  localStorage.setItem("item-history", JSON.stringify(history));
};

let shared = {}; // מה שהאפליקציה למדה, משותף לשני הטלפונים: { שם-מנורמל: { n: שם, c: קטגוריה } }
const learnedCat = name => { const k = norm(name); return canon(shared[k]?.c) || canon(learned[k]); };
const learn = (name, category) => {
  const k = norm(name), cur = shared[k];
  if (cur && cur.n === name && cur.c === category) return;
  shared[k] = { n: name, c: category };
  store.learn(k, { n: name, c: category });
};

const catOf = item => canon(item.category) || learnedCat(item.name) || guessCategory(item.name);

// לחיצה ארוכה על פריט (חצי שנייה) פותחת את בחירת הקטגוריה.
let longPressed = false;
function onLongPress(el, fn) {
  let t = null, x = 0, y = 0;
  const cancel = () => { clearTimeout(t); t = null; };
  el.addEventListener("pointerdown", e => {
    longPressed = false; x = e.clientX; y = e.clientY;
    cancel();
    t = setTimeout(() => { longPressed = true; navigator.vibrate?.(15); fn(); }, 500);
  });
  el.addEventListener("pointermove", e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel(); });
  ["pointerup", "pointercancel", "pointerleave"].forEach(ev => el.addEventListener(ev, cancel));
  el.addEventListener("contextmenu", e => e.preventDefault());
}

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
  name.onclick = () => { if (!longPressed) check.onclick(); };
  onLongPress(li, () => openSheet(item));


  const del = document.createElement("button");
  del.className = "del";
  del.textContent = "×";
  del.setAttribute("aria-label", "מחק");
  del.onclick = () => store.remove([item.id]);

  li.append(check, name, del);
  if (flashName && !item.done && norm(item.name) === flashName) {
    flashName = null;
    li.classList.add("flash");
    setTimeout(() => li.classList.remove("flash"), 1500);
    // גוללים רק את הרשימה (לא את המסך), כך שתיבת הכתיבה נשארת במקום.
    requestAnimationFrame(() => {
      const main = document.querySelector("main");
      const r = li.getBoundingClientRect(), m = main.getBoundingClientRect();
      if (r.top < m.top + 30 || r.bottom > m.bottom - 8)
        main.scrollBy({ top: r.top - m.top - (m.height - r.height) / 2, behavior: "smooth" });
    });
  }
  return li;
}

function render() {
  const inHistory = view === "history";
  $("list-view").classList.toggle("hidden", inHistory);
  $("history-view").classList.toggle("hidden", !inHistory);
  $("addbar").classList.toggle("hidden", inHistory);
  $("toggle-view").textContent = inHistory ? "🛒 רשימת הקניות" : "🕰️ היסטוריה";
  $("title").textContent = inHistory ? "🕰️ היסטוריה" : "🛒 רשימת קניות";
  if (inHistory) return renderHistory();
  const todo = items.filter(i => !i.done);
  const done = items.filter(i => i.done).sort((a, b) => a.name.localeCompare(b.name, "he"));

  // רשימה אחת, מסודרת לפי סדר הקטגוריות, ובתוך כל קטגוריה לפי א-ב.
  const order = Object.fromEntries(CATEGORIES.map((c, i) => [c.id, i]));
  const sorted = todo.map(i => ({ i, o: order[catOf(i)] }))
    .sort((a, b) => a.o - b.o || a.i.name.localeCompare(b.i.name, "he")).map(x => x.i);
  const ul = document.createElement("ul");
  ul.append(...sorted.map(row));
  $("todo").replaceChildren(...(sorted.length ? [ul] : []));
  $("empty").classList.toggle("hidden", !!todo.length);
  $("empty").textContent = done.length ? "הכול נקנה, כל הכבוד! 🎉" : "הרשימה ריקה. מה צריך לקנות? 🛍️";
  $("done").replaceChildren(...done.map(row));
  $("done-wrap").classList.toggle("hidden", !done.length);
  $("done-title").textContent = `✅ נקנו (${done.length})`;
  $("count").textContent = todo.length ? `${todo.length} פריטים לקנות` : "";
  renderChips();
}

// ---------- היסטוריה ----------
// פריטים שנקנו בעבר, מהנקנה ביותר למטה. לחיצה מוסיפה לרשימת הקניות.
function renderHistory() {
  const onList = new Set(items.filter(i => !i.done).map(i => norm(i.name)));
  const list = Object.values(bought).filter(x => x && x.n && x.c > 0)
    .sort((a, b) => b.c - a.c || a.n.localeCompare(b.n, "he"));
  $("history").replaceChildren(...list.map(x => {
    const li = document.createElement("li");
    const added = onList.has(norm(x.n));
    li.className = "hist" + (added ? " on-list" : "");
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = x.n;
    const meta = document.createElement("span");
    meta.className = "times";
    meta.textContent = added ? "✓ ברשימה" : (x.c === 1 ? "נקנה פעם אחת" : `נקנה ${x.c} פעמים`);
    li.append(name, meta);
    li.onclick = () => { if (!added) addItem(x.n); };
    return li;
  }));
  $("history").classList.toggle("hidden", !list.length);
  $("history-empty").classList.toggle("hidden", !!list.length);
  $("count").textContent = list.length ? `${list.length} פריטים שנקנו בעבר` : "";
}

$("toggle-view").onclick = () => {
  view = view === "list" ? "history" : "list";
  document.querySelector("main").scrollTop = 0;
  render();
};

// ---------- הוספה והצעות ----------
function addItem(raw) {
  const name = raw.trim();
  if (!name) return;
  // אם הפריט כבר קיים ברשימה (גם אם סומן כנקנה) – מחזירים אותו במקום ליצור כפילות.
  const existing = items.find(i => norm(i.name) === norm(name));
  let category;
  if (existing) {
    category = catOf(existing);
    if (existing.done) store.update(existing.id, { done: false });
  } else {
    category = learnedCat(name) || guessCategory(name);
    store.add(name, category);
  }
  remember(name);
  learn(existing ? existing.name : name, category);
  if (view === "history") { render(); return; }
  lastAdded = { name, category };
  flashName = norm(name);
  render();
}

function renderChips() {
  const q = norm($("new-item").value);
  const onList = new Set(items.filter(i => !i.done).map(i => norm(i.name)));
  let label = "", list = [];
  if (q) {
    const pool = [...new Set([...Object.values(shared).map(v => v.n), ...history, ...items.map(i => i.name), ...COMMON])];
    const hits = pool.filter(n => norm(n).includes(q) && !onList.has(norm(n)));
    // התאמה מדויקת קודם, אחריה מה שמתחיל במה שהקלדתם, ואז השאר.
    const rank = n => norm(n) === q ? 0 : norm(n).startsWith(q) ? 1 : 2;
    hits.sort((a, b) => rank(a) - rank(b));
    list = hits.slice(0, 8);
  } else if (lastAdded) {
    label = "אולי גם:";
    list = relatedTo(lastAdded.name, lastAdded.category).filter(n => !onList.has(norm(n))).slice(0, 6);
  }
  const box = $("chips");
  box.replaceChildren();
  if (!list.length) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  if (label) {
    const l = document.createElement("span");
    l.className = "chips-label";
    l.textContent = label;
    box.append(l);
  }
  for (const n of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = n;
    b.onpointerdown = e => e.preventDefault(); // שהמקלדת לא תיסגר
    b.onclick = () => { $("new-item").value = ""; addItem(n); };
    box.append(b);
  }
}

$("new-item").oninput = renderChips;

$("add-form").onsubmit = e => {
  e.preventDefault();
  const input = $("new-item");
  const name = input.value;
  input.value = "";
  addItem(name);
  input.focus();
};

// ---------- שינוי קטגוריה ----------
function openSheet(item) {
  $("sheet-title").textContent = `לאיזו קטגוריה להעביר את "${item.name}"?`;
  const current = catOf(item);
  $("sheet-list").replaceChildren(...CATEGORIES.map(c => {
    const b = document.createElement("button");
    b.className = "sheet-opt" + (c.id === current ? " current" : "");
    b.textContent = `${c.emoji} ${c.name}`;
    b.onclick = () => {
      learned[norm(item.name)] = c.id;
      localStorage.setItem("cat-overrides", JSON.stringify(learned));
      store.update(item.id, { category: c.id });
      learn(item.name, c.id);
      closeSheet();
    };
    return b;
  }));
  $("sheet").classList.remove("hidden");
}
function closeSheet() { $("sheet").classList.add("hidden"); }
$("sheet-cancel").onclick = closeSheet;
$("sheet").onclick = e => { if (e.target.id === "sheet") closeSheet(); };

$("clear-done").onclick = () => {
  const done = items.filter(i => i.done);
  if (done.length && confirm(`למחוק ${done.length} פריטים שנקנו? הם יישמרו בהיסטוריה.`)) store.clearBought(done);
};

$("login-form").onsubmit = async e => {
  e.preventDefault();
  $("login-err").textContent = "";
  try { await store.signIn($("email").value.trim(), $("password").value); }
  catch { $("login-err").textContent = "המייל או הסיסמה לא נכונים"; }
};

$("logout").onclick = () => { if (confirm("לצאת מהחשבון?")) store.signOut(); };

// עדכון לפריטים קיימים: מוצרי אפייה, דגנים ושימורים אוחדו ל"מוצרי מזווה".
// בטוח להריץ בכל עדכון: אחרי שפריט עודכן, התנאי כבר לא מתקיים.
function migrate() {
  for (const i of items) {
    if (norm(i.name) === norm("חמוצים")) store.update(i.id, { name: "מלפפון חמוץ", category: "pantry" });
    else if (["baking", "grains", "canned"].includes(i.category)) store.update(i.id, { category: "pantry" });
    else if (i.category === "hummus" && guessCategory(i.name) === "pantry" && !learnedCat(i.name))
      store.update(i.id, { category: "pantry" });
  }
}

// כשהמקלדת נפתחת, מתאימים את גובה האפליקציה לחלק הגלוי של המסך,
// כך שתיבת הכתיבה יושבת בדיוק מעל המקלדת והמסך לא קופץ.
function fitToViewport() {
  const vv = window.visualViewport;
  const app = $("app");
  if (!vv) return;
  app.style.height = vv.height + "px";
  app.style.top = vv.offsetTop + "px";
  document.body.classList.toggle("kb", vv.height < window.innerHeight - 120);
}
window.visualViewport?.addEventListener("resize", fitToViewport);
window.visualViewport?.addEventListener("scroll", fitToViewport);
window.addEventListener("scroll", () => { if (window.scrollY) window.scrollTo(0, 0); });
fitToViewport();

store.onAuth(user => {
  $("login").classList.toggle("hidden", !!user);
  $("app").classList.toggle("hidden", !user);
  if (user) {
    me = user.email || "";
    store.subscribe((list, learnedMap, historyMap) => { items = list; shared = learnedMap || {}; bought = historyMap || {}; migrate(); render(); });
  } else {
    items = [];
  }
});
