// Background phone alerts for the BBL team app (Firebase Cloud Messaging).
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey:"AIzaSyCV4nlJD5Uq6pS-P_sabpzHUjgi2kf_6Uk",
  authDomain:"bbl-app-d58e6.firebaseapp.com",
  projectId:"bbl-app-d58e6",
  storageBucket:"bbl-app-d58e6.firebasestorage.app",
  messagingSenderId:"159270496914",
  appId:"1:159270496914:web:8076c4dda73557bc2f544b"
});
firebase.messaging(); // shows notifications sent while the app is closed
// Tapping an alert opens (or focuses) the team app.
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    const w=list.find(c=>c.url.includes('app.html'));
    return w?w.focus():clients.openWindow('app.html');
  }));
});
