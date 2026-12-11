// Read-only: are the automatic on-hand switches on, and are sales coming off? Counts only.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const s = (await db.collection("settings").doc("stock").get()).data() || {};
  console.log("switches: sales", s.sales !== false, "| tossed", s.tossed !== false, "| ingredients", s.ingredients !== false);
  const o = await db.collection("stockOrders").orderBy("atMs", "desc").limit(5).get();
  console.log("sales taken off so far:", (await db.collection("stockOrders").get()).size, "| newest:", o.docs[0] ? new Date(o.docs[0].data().atMs).toISOString() : "none");
  const items = (await db.collection("stockItems").get()).docs.map((d) => d.data()).filter((i) => i.active !== false);
  console.log("prepped items:", items.length, "| never counted:", items.filter((i) => i.onHand == null).length);
})().catch((e) => { console.error(e.message); process.exit(1); });
