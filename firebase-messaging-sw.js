// Background phone alerts for the BBL team app (Firebase Cloud Messaging).
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey:"{{brand.firebase.apiKey}}",
  authDomain:"{{brand.firebase.projectId}}.firebaseapp.com",
  projectId:"{{brand.firebase.projectId}}",
  storageBucket:"{{brand.firebase.projectId}}.firebasestorage.app",
  messagingSenderId:"{{brand.firebase.senderId}}",
  appId:"{{brand.firebase.appId}}"
});
firebase.messaging(); // shows notifications sent while the app is closed
// Tapping an alert opens (or focuses) the app it's for: the team app, or the customer BBL app.
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    const link=(e.notification.data&&e.notification.data.link)||'app.html';
    const page=link.split(/[?#]/)[0].split('/').pop()||'app.html';
    const w=list.find(c=>c.url.includes(page));
    return w?w.focus().then(c=>c.navigate?c.navigate(link):c):clients.openWindow(link);
  }));
});
