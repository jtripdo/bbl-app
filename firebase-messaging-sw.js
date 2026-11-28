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
