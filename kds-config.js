// Kitchen screen settings (already filled in for the BBL App Firebase project).

// Same Firebase config your BBL app already uses
// (Firebase console > Project settings > Your apps > Config).
export const firebaseConfig = {
  apiKey: "{{brand.firebase.apiKey}}",
  authDomain: "{{brand.firebase.projectId}}.firebaseapp.com",
  projectId: "{{brand.firebase.projectId}}",
  storageBucket: "{{brand.firebase.projectId}}.firebasestorage.app",
  messagingSenderId: "{{brand.firebase.senderId}}",
  appId: "{{brand.firebase.appId}}",
};

// Replace {{brand.firebase.projectId}} with your Firebase Project ID.
export const functionsBase = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net";

// Ticket timer colors (minutes since the ticket appeared).
export const yellowAfterMin = 8;
export const redAfterMin = 15;

// Pre-orders appear on the kitchen screen this many minutes before their pickup time.
export const showPreordersMin = 10;

// Logo shown in the top bar (file in your bbl-app repo).
export const logoUrl = "logo-dark.png";
