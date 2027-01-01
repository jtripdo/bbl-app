// Payroll loop with an outside bookkeeper:
// 1) report(): hours, overtime and card tips per person for a 2-week pay period, from the app time clock,
//    emailed to the bookkeeper as a table + spreadsheet.
// 2) readRun()/saveRun(): the finished payroll the bookkeeper sends back (photo or PDF) is read, each
//    person is matched to the team, and the real wages, owner pay, tips and employer taxes are saved
//    for the P&L. Nothing is saved until the owner checks it.
const { getFirestore } = require("firebase-admin/firestore");
const clock = require("./clock");

const TZ = "{{brand.timezone}}";
class PayrollError extends Error {}
const db = () => getFirestore();
const r2 = (n) => Math.round(n * 100) / 100;
const dayOf = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const DOW = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
const addDays = (key, n) => new Date(Date.parse(key + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const dowOf = (key) => new Date(key + "T12:00:00Z").getUTCDay();

async function weekStartDow() {
  try { const d = await require("./square").square("GET", "/labor/workweek-configs"); const c = (d.workweek_configs || [])[0]; return DOW[String((c && c.start_of_week) || "MON").slice(0, 3)] ?? 1; } catch (e) { return 1; }
}
function checkRange(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "") || from > to) throw new PayrollError("Pick a pay period.");
  if (Date.parse(to) - Date.parse(from) > 40 * 86400000) throw new PayrollError("Pick a shorter period.");
}

// Florida minimum wage (state constitution, Sept 30 each year). Tipped staff may be paid the lower cash wage
// only if wage + tips reaches the full minimum (tip credit $3.02). From 2027 it follows inflation: add the new row.
const FL_MIN = [{ from: "2025-09-30", min: 14, tipped: 10.98 }, { from: "2026-09-30", min: 15, tipped: 11.98 }];
const minFor = (day) => FL_MIN.filter((x) => x.from <= day).pop() || FL_MIN[0];

const MAX_SHIFT = 16; // hours; anything longer is treated as a missed clock-out

// ---------- 1) the pay-period report ----------
async function report(from, to) {
  const st = await clock.settings();
  if (!from || !to) ({ from, to } = clock.period(st, addDays(dayOf(Date.now()), -1)));
  checkRange(from, to);
  const wsd = await weekStartDow();
  let wkFrom = from; while (dowOf(wkFrom) !== wsd) wkFrom = addDays(wkFrom, -1);
  const [list, team, rs] = await Promise.all([clock.punchesBetween(wkFrom, to), clock.staffList(), clock.rates()]);
  const byUid = Object.fromEntries(team.map((t) => [t.uid, t]));
  const people = {}, weekHours = {}, long = [];
  let open = 0;
  for (const p of list) {
    if (!p.out) { if (dayOf(p.in) >= from) open++; continue; }
    const day = dayOf(p.in);
    let wk = day; while (dowOf(wk) !== wsd) wk = addDays(wk, -1);
    const h = clock.paidMs(p) / 3600000;
    // Nobody works one shift this long: it's a missed clock-out. Leave it out and flag it, so one
    // forgotten punch can't turn into hundreds of overtime hours.
    if (h > MAX_SHIFT) { if (day >= from) long.push({ id: p.id, name: (byUid[p.uid] || {}).name || p.name || "", day, hours: r2(h) }); continue; }
    const before = weekHours[p.uid + wk] || 0;
    weekHours[p.uid + wk] = before + h;
    if (day < from) continue; // only counted toward that week's overtime
    const ot = Math.max(0, before + h - 40) - Math.max(0, before - 40);
    const t = byUid[p.uid] || { name: p.name, role: p.role };
    const x = (people[p.uid] = people[p.uid] || { uid: p.uid, name: t.name || p.name, role: t.role || p.role || "staff", rate: Number(p.rate) || Number((rs[p.uid] || {}).rate) || 0, regHours: 0, otHours: 0, regPay: 0, otPay: 0, shifts: 0, fixed: 0, tipsOk: (rs[p.uid] || {}).tips !== false });
    const rate = Number(p.rate) || x.rate;
    x.regHours += h - ot; x.otHours += ot; x.regPay += (h - ot) * rate; x.otPay += ot * rate * 1.5; x.shifts++;
    if ((p.edits || []).length) x.fixed++;
  }
  // Card tips left in Square during the period, split by hours among tip-eligible staff.
  let tips = 0;
  try { const s = await require("./backoffice").sales(from, to, null, { registerOnly: true }); tips = s.days.reduce((a, d) => a + (d.tips || 0), 0) / 100; } catch (e) { tips = null; }
  const staff = Object.values(people).filter((p) => p.role !== "owner");
  const owners = Object.values(people).filter((p) => p.role === "owner");
  const tipHours = staff.filter((p) => p.tipsOk).reduce((a, p) => a + p.regHours + p.otHours, 0);
  for (const p of staff) {
    p.tips = st.tipMethod === "hours" && tips && tipHours && p.tipsOk ? r2(tips * (p.regHours + p.otHours) / tipHours) : 0;
    p.regHours = r2(p.regHours); p.otHours = r2(p.otHours); p.regPay = r2(p.regPay); p.otPay = r2(p.otPay); p.gross = r2(p.regPay + p.otPay);
  }
  // Rounding: make tip shares add up to the total exactly.
  const tipSum = r2(staff.reduce((a, p) => a + p.tips, 0));
  if (tips && staff.length && tipSum && Math.abs(tipSum - r2(tips)) >= 0.01) { const top = staff.filter((p) => p.tips).sort((a, b) => b.tips - a.tips)[0]; if (top) top.tips = r2(top.tips + r2(tips) - tipSum); }
  staff.sort((a, b) => a.name.localeCompare(b.name));
  // Minimum wage check for each person (regular hours; overtime is paid at 1.5× on top).
  const mw = minFor(to);
  for (const p of staff) {
    const hrs = p.regHours + p.otHours;
    p.minWage = null;
    if (!hrs || !(p.rate > 0)) continue;
    if (p.rate < mw.tipped) p.minWage = `Pay rate $${p.rate.toFixed(2)} is below Florida's tipped minimum ($${mw.tipped.toFixed(2)}).`;
    else if (p.rate < mw.min) {
      const short = r2(hrs * mw.min - (hrs * p.rate + p.tips));
      if (short > 0) p.minWage = `Wage + tips are $${short.toFixed(2)} short of Florida's $${mw.min.toFixed(2)} minimum for ${r2(hrs)} hrs: the business must pay the difference.`;
    }
  }
  const missingRate = staff.filter((p) => !(p.rate > 0)).map((p) => p.name);
  const sent = (await db().collection("payrollPeriods").doc(from).get()).data() || null;
  return {
    from, to, staff, owners: owners.map((o) => ({ name: o.name, hours: r2(o.regHours + o.otHours) })),
    totals: { regHours: r2(staff.reduce((a, p) => a + p.regHours, 0)), otHours: r2(staff.reduce((a, p) => a + p.otHours, 0)), gross: r2(staff.reduce((a, p) => a + p.gross, 0)), tips: tips === null ? null : r2(tips) },
    minWage: mw, open, long, missingRate, tipMethod: st.tipMethod, accountantEmail: st.accountantEmail, sent: sent && sent.sentAt ? { at: sent.sentAt, by: sent.sentBy, to: sent.to } : null,
  };
}

function csv(r) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Employee", "Pay rate", "Regular hours", "Overtime hours", "Regular pay", "Overtime pay (1.5x)", "Gross pay", "Card tips"]];
  for (const p of r.staff) rows.push([p.name, p.rate.toFixed(2), p.regHours, p.otHours, p.regPay.toFixed(2), p.otPay.toFixed(2), p.gross.toFixed(2), p.tips.toFixed(2)]);
  rows.push(["TOTAL", "", r.totals.regHours, r.totals.otHours, "", "", r.totals.gross.toFixed(2), r.totals.tips == null ? "" : r.totals.tips.toFixed(2)]);
  for (const o of r.owners) rows.push([o.name + " (owner, salary; hours for reference)", "", o.hours, "", "", "", "", ""]);
  return rows.map((x) => x.map(q).join(",")).join("\r\n");
}

async function send(who, from, to, note) {
  const r = await report(from, to);
  if (!r.accountantEmail) throw new PayrollError("Add your bookkeeper's email first (Time Clock → Pay rates & settings).");
  if (r.open) throw new PayrollError(`${r.open} shift${r.open > 1 ? "s are" : " is"} still clocked in for this period. Fix ${r.open > 1 ? "them" : "it"} first.`);
  if (r.long.length) throw new PayrollError(`${r.long.map((x) => `${x.name}'s ${x.day} shift shows ${x.hours} hours`).join("; ")}. That looks like a missed clock-out. Fix it in Time Clock first.`);
  if (r.missingRate.length) throw new PayrollError("Set a pay rate for: " + r.missingRate.join(", ") + ".");
  const mail = require("./mail");
  const $ = (n) => "$" + n.toFixed(2);
  const lbl = (s) => new Date(s + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const html = `<p>Hi! Here are {{brand.name}}'s hours for the pay period <b>${lbl(r.from)} – ${lbl(r.to)}</b>. A spreadsheet is attached.</p>
  ${note ? `<p>${mail.esc(clean(note, 500))}</p>` : ""}
  <table cellpadding="6" style="border-collapse:collapse;font-size:14px"><tr style="background:#EDE3CC"><th align="left">Employee</th><th>Rate</th><th>Reg hrs</th><th>OT hrs</th><th>Gross</th><th>Card tips</th></tr>
  ${r.staff.map((p) => `<tr><td>${mail.esc(p.name)}</td><td>${$(p.rate)}</td><td>${p.regHours}</td><td>${p.otHours}</td><td>${$(p.gross)}</td><td>${$(p.tips)}</td></tr>`).join("")}
  <tr style="font-weight:bold"><td>Total</td><td></td><td>${r.totals.regHours}</td><td>${r.totals.otHours}</td><td>${$(r.totals.gross)}</td><td>${r.totals.tips == null ? "" : $(r.totals.tips)}</td></tr></table>
  ${r.staff.filter((p) => p.minWage).map((p) => `<p style="font-size:13px;color:#a33"><b>${mail.esc(p.name)}:</b> ${mail.esc(p.minWage)}</p>`).join("")}
  ${r.owners.length ? `<p style="font-size:13px">Owners are paid by salary (hours shown for reference): ${r.owners.map((o) => `${mail.esc(o.name)} ${o.hours} hrs`).join(", ")}.</p>` : ""}
  <p style="font-size:13px">Overtime = time-and-a-half past 40 hours in a workweek. Card tips are split by hours worked among tipped staff. Gross pay is before taxes and deductions.</p>
  <p>When payroll is done, please send back the payroll register / summary so we can record it. Thank you!</p>`;
  await mail.send([{ email: r.accountantEmail }], `{{brand.name}} payroll hours · ${lbl(r.from)} – ${lbl(r.to)}`, mail.layout("payroll hours", html), "internal",
    { attachments: [{ name: `BBL-payroll-${r.from}-to-${r.to}.csv`, content: Buffer.from(csv(r)).toString("base64") }] });
  await db().collection("payrollPeriods").doc(r.from).set({ from: r.from, to: r.to, sentAt: Date.now(), sentBy: who.name || "", to: r.accountantEmail, totals: r.totals }, { merge: true });
  return report(r.from, r.to);
}

// ---------- 2) the finished payroll coming back ----------
const NUM = { type: "NUMBER" };
const SCHEMA = {
  type: "OBJECT",
  properties: {
    payDate: { type: "STRING", description: "Check/pay date YYYY-MM-DD" },
    periodFrom: { type: "STRING", description: "Pay period start YYYY-MM-DD" },
    periodTo: { type: "STRING", description: "Pay period end YYYY-MM-DD" },
    people: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          hours: NUM, regularPay: NUM, overtimePay: NUM, otherPay: { ...NUM, description: "Bonus, salary, holiday or other non-tip earnings" },
          tips: { ...NUM, description: "Credit card / reported tips paid through payroll" },
          grossPay: { ...NUM, description: "Total gross earnings including tips" },
          employeeTaxes: { ...NUM, description: "Taxes withheld from the employee (federal income, SS, Medicare)" },
          deductions: { ...NUM, description: "Other employee deductions" },
          netPay: NUM,
          isOwnerOrOfficer: { type: "BOOLEAN", description: "True if listed as owner, officer, member or salaried owner pay" },
        },
        required: ["name", "grossPay"],
      },
    },
    employerTaxes: {
      type: "OBJECT",
      properties: { socialSecurity: NUM, medicare: NUM, futa: { ...NUM, description: "Federal unemployment" }, suta: { ...NUM, description: "State unemployment / Florida reemployment tax" }, other: NUM, total: NUM },
    },
    benefits: { ...NUM, description: "Employer-paid benefits (health, workers comp, retirement match), if shown" },
    fees: { ...NUM, description: "Payroll service/processing fees, if shown" },
    totalGross: NUM, totalNet: NUM,
    totalRegularPay: NUM, totalOvertimePay: NUM, totalOtherPay: { ...NUM, description: "Other pays total" }, totalTips: NUM,
    totalEmployeeWithholding: { ...NUM, description: "Total taxes withheld from employees" }, totalDeductions: NUM,
    employeeCount: { ...NUM, description: "Number of employees paid, if shown (e.g. '2 Deps', '# of Employees')" },
  },
  required: ["people"],
};
const PROMPT = "These pages are a completed payroll report (payroll register, payroll summary, or pay stubs) for one pay period of a small restaurant. " +
  "List every person paid with their hours, regular pay, overtime pay, other pay, tips paid through payroll, gross pay, taxes withheld from them, other deductions and net pay. " +
  "Mark owners/officers/members. Read the EMPLOYER taxes (the company's share: Social Security, Medicare, FUTA, state unemployment/reemployment, other) separately from the employee withholdings. " +
  "Include employer-paid benefits and payroll service fees if shown, and the report's total gross and total net. Use 0 when something isn't shown. Never guess a number that isn't printed. Dates as YYYY-MM-DD.";

const n = (v) => r2(Number(v) || 0);
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
function matchStaff(name, team) {
  const a = norm(name), parts = a.split(" ");
  let m = team.find((t) => norm(t.name) === a);
  if (!m) m = team.find((t) => { const b = norm(t.name).split(" "); return b[0] && parts.includes(b[0]) && (!b[1] || parts.some((p) => p[0] === b[1][0])); });
  if (!m) m = team.find((t) => parts.includes(norm(t.name).split(" ")[0]));
  return m || null;
}

// Second look when the first read missed the people (registers often put names in columns or on stubs).
const PEOPLE_PROMPT = "This is a completed payroll report for a small restaurant. It lists employees, but they can appear in many layouts: rows in a register, " +
  "columns across the page, names written 'Last, First', one pay stub per person, or a 'Payroll Details' / 'Employee Summary' section. " +
  "Find EVERY employee or owner who was paid and return one entry per person with their name, hours, regular pay, overtime pay, other pay, tips, gross pay, " +
  "taxes withheld from them, other deductions and net pay. Use 0 when something isn't shown. Never guess a number that isn't printed.";
const PEOPLE_SCHEMA = { type: "OBJECT", properties: { people: SCHEMA.properties.people }, required: ["people"] };

async function readRun(files) {
  const out = await require("./docreader").read(files, PROMPT, SCHEMA);
  const gross0 = (out.people || []).reduce((a, p) => a + (Number(p && p.grossPay) || 0), 0);
  if (!(out.people || []).length || (Number(out.totalGross) && Math.abs(Number(out.totalGross) - gross0) > 1)) {
    try {
      const again = await require("./docreader").read(files, PEOPLE_PROMPT, PEOPLE_SCHEMA);
      const gross1 = (again.people || []).reduce((a, p) => a + (Number(p && p.grossPay) || 0), 0);
      const target = Number(out.totalGross) || 0;
      if ((again.people || []).length && (!target || Math.abs(target - gross1) < Math.abs(target - gross0))) out.people = again.people;
    } catch (e) { /* keep the first read */ }
  }
  const team = await clock.staffList();
  const people = (out.people || []).filter((p) => p && p.name).map((p) => {
    const m = matchStaff(p.name, team);
    const owner = !!p.isOwnerOrOfficer || (m && m.role === "owner");
    return { name: clean(p.name, 60), uid: m ? m.uid : "", teamName: m ? m.name : "", kind: owner ? "owner" : "staff",
      hours: n(p.hours), regularPay: n(p.regularPay), overtimePay: n(p.overtimePay), otherPay: n(p.otherPay), tips: n(p.tips), grossPay: n(p.grossPay), employeeTaxes: n(p.employeeTaxes), deductions: n(p.deductions), netPay: n(p.netPay) };
  });
  // A payroll SUMMARY only has totals, no one person's pay. Save it as one "All staff" line.
  let summaryOnly = false;
  if (!people.length && n(out.totalGross)) {
    summaryOnly = true;
    const c = Math.round(Number(out.employeeCount) || 0);
    people.push({ name: `All staff${c ? ` (${c} people)` : ""}`, uid: "", teamName: "", kind: "staff", allStaff: true, hours: 0,
      regularPay: n(out.totalRegularPay), overtimePay: n(out.totalOvertimePay), otherPay: n(out.totalOtherPay), tips: n(out.totalTips), grossPay: n(out.totalGross),
      employeeTaxes: n(out.totalEmployeeWithholding), deductions: n(out.totalDeductions), netPay: n(out.totalNet) });
  }
  const et = out.employerTaxes || {};
  const employerTaxes = { socialSecurity: n(et.socialSecurity), medicare: n(et.medicare), futa: n(et.futa), suta: n(et.suta), other: n(et.other) };
  const etSum = r2(Object.values(employerTaxes).reduce((a, b) => a + b, 0));
  const grossSum = r2(people.reduce((a, p) => a + p.grossPay, 0));
  const checks = [];
  if (n(out.totalGross) && Math.abs(n(out.totalGross) - grossSum) > 1) checks.push(`People add up to $${grossSum.toFixed(2)} but the report's total gross says $${n(out.totalGross).toFixed(2)}. Check for a missing person.`);
  if (n(et.total) && Math.abs(n(et.total) - etSum) > 1) checks.push(`Employer taxes add up to $${etSum.toFixed(2)} but the report says $${n(et.total).toFixed(2)}.`);
  for (const p of people) {
    const parts = r2(p.regularPay + p.overtimePay + p.otherPay + p.tips);
    if (parts && Math.abs(parts - p.grossPay) > 1) checks.push(`${p.name}: pay lines add up to $${parts.toFixed(2)} but gross says $${p.grossPay.toFixed(2)}.`);
    if (!p.uid && !p.allStaff) checks.push(`${p.name} isn't matched to anyone on your team. Pick who it is.`);
  }
  if (summaryOnly) checks.unshift("This is the payroll summary, so it only has totals. It's saved as one line for all staff. If you want each person's pay, also upload the payroll register (the page with each name).");
  if (!etSum) checks.push("No employer taxes were found. If the report has a page for company/employer taxes, add it.");
  const ok = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : "");
  return { payDate: ok(out.payDate), periodFrom: ok(out.periodFrom), periodTo: ok(out.periodTo), people, employerTaxes, benefits: n(out.benefits), fees: n(out.fees), totalGross: n(out.totalGross) || grossSum, totalNet: n(out.totalNet), checks, team: team.filter((t) => t.active).map((t) => ({ uid: t.uid, name: t.name, role: t.role })) };
}

async function saveRun(who, b) {
  const run = b.run || {};
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
  if (!ok(run.periodFrom) || !ok(run.periodTo) || run.periodFrom > run.periodTo) throw new PayrollError("Check the pay period dates.");
  if (!ok(run.payDate)) throw new PayrollError("Check the pay date.");
  const people = (run.people || []).slice(0, 60).map((p) => ({ name: clean(p.name, 60), uid: clean(p.uid, 60), kind: p.kind === "owner" ? "owner" : "staff", hours: n(p.hours), regularPay: n(p.regularPay), overtimePay: n(p.overtimePay), otherPay: n(p.otherPay), tips: n(p.tips), grossPay: n(p.grossPay), employeeTaxes: n(p.employeeTaxes), deductions: n(p.deductions), netPay: n(p.netPay) }));
  if (!people.length) throw new PayrollError("No one is on this payroll.");
  const et = run.employerTaxes || {};
  const employerTaxes = { socialSecurity: n(et.socialSecurity), medicare: n(et.medicare), futa: n(et.futa), suta: n(et.suta), other: n(et.other) };
  const sum = (f, k) => r2(people.filter(f).reduce((a, p) => a + p[k], 0));
  const staff = (p) => p.kind === "staff", own = (p) => p.kind === "owner";
  const doc = {
    payDate: run.payDate, periodFrom: run.periodFrom, periodTo: run.periodTo, people, employerTaxes,
    benefits: n(run.benefits), fees: n(run.fees),
    // What the P&L uses, already split:
    totals: {
      staffWages: r2(sum(staff, "regularPay") + sum(staff, "otherPay")), staffOvertime: sum(staff, "overtimePay"), tipsPaid: sum(() => true, "tips"),
      ownerPay: r2(sum(own, "grossPay") - sum(own, "tips")), employerTaxes: r2(Object.values(employerTaxes).reduce((a, x) => a + x, 0)),
      benefits: n(run.benefits), fees: n(run.fees), gross: sum(() => true, "grossPay"), net: sum(() => true, "netPay"),
    },
    savedBy: who.name || "", savedAt: Date.now(),
  };
  const id = `${run.periodFrom}_${run.payDate}`;
  await db().collection("payrollRuns").doc(id).set(doc);
  await db().collection("payrollPeriods").doc(run.periodFrom).set({ from: run.periodFrom, to: run.periodTo, runId: id, recordedAt: Date.now() }, { merge: true });
  return { id, ...doc };
}

async function runs() {
  const s = await db().collection("payrollRuns").orderBy("payDate", "desc").limit(26).get();
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
async function removeRun(id) { await db().collection("payrollRuns").doc(clean(id, 60)).delete(); return runs(); }

module.exports = { report, csv, send, readRun, saveRun, runs, removeRun, matchStaff, PayrollError };
