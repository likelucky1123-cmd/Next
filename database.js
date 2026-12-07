import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp, query, orderBy, getDocs, writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { db } from "./firebase.js";

const userRoot = (uid) => doc(db, "users", uid);
const userCollection = (uid, name) => collection(db, "users", uid, name);
const userDocument = (uid, name, id) => doc(db, "users", uid, name, id);

export async function ensureUserProfile(user) {
  const ref = userRoot(user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      email: user.email || "",
      nickname: user.displayName || (user.email ? user.email.split("@")[0] : "Moonlight"),
      avatarUrl: "",
      theme: "light",
      preference: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } else {
    await updateDoc(ref, { email: user.email || "", updatedAt: serverTimestamp() });
  }
}

export function listenProfile(uid, callback, onError) {
  return onSnapshot(userRoot(uid), (snap) => callback(snap.exists() ? snap.data() : null), onError);
}

export async function saveProfile(uid, data) {
  await setDoc(userRoot(uid), { ...data, updatedAt: serverTimestamp() }, { merge: true });
}

export function listenCollection(uid, name, callback, onError) {
  return onSnapshot(query(userCollection(uid, name), orderBy("createdAt", "desc")), (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, onError);
}

export async function createItem(uid, name, data) {
  return addDoc(userCollection(uid, name), { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

export async function updateItem(uid, name, id, data) {
  return updateDoc(userDocument(uid, name, id), { ...data, updatedAt: serverTimestamp() });
}

export async function removeItem(uid, name, id) {
  return deleteDoc(userDocument(uid, name, id));
}

export async function exportUserData(uid) {
  const profileSnap = await getDoc(userRoot(uid));
  const result = { profile: profileSnap.exists() ? profileSnap.data() : {} };
  for (const name of ["tasks", "appointments", "classes"]) {
    const snap = await getDocs(userCollection(uid, name));
    result[name] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  return result;
}

export async function importAppointments(uid, appointments) {
  const batch = writeBatch(db);
  appointments.forEach((item) => {
    const ref = doc(userCollection(uid, "appointments"));
    batch.set(ref, { ...item, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  });
  await batch.commit();
}
