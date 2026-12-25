import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth'
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { firebaseConfig } from './firebase.js'

/** Sign-in name of the one owner account. Not a secret: the code is its password. Matches firestore.rules. */
const OWNER_EMAIL = 'tracker@kaleblink.com'

export const CODE_LENGTH = 6
// Field limits match isValidMedia() in firestore.rules.
export const TITLE_MAX = 200
export const CREATOR_MAX = 200
export const NOTES_MAX = 2000
export const RATING_MAX = 5

// A second app instance keeps the owner session apart from the anonymous one the
// play screen signs in, so starting a game never logs the owner out.
const app = initializeApp(firebaseConfig, 'tracker')
const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence],
})
const db = getFirestore(app)
const mediaRef = collection(db, 'media')

export const watchLogin = (onChange) => onAuthStateChanged(auth, (user) => onChange(Boolean(user)))

export const logIn = (code) => signInWithEmailAndPassword(auth, OWNER_EMAIL, code)

export const logOut = () => signOut(auth)

export const watchMedia = (onItems, onError) =>
  onSnapshot(
    mediaRef,
    (snap) => {
      onItems(
        snap.docs.map((entry) => {
          const data = entry.data({ serverTimestamps: 'estimate' })
          return { ...data, id: entry.id, createdAt: data.createdAt?.toMillis() ?? 0 }
        }),
      )
    },
    onError,
  )

export const addMedia = (fields) =>
  addDoc(mediaRef, {
    rating: null,
    notes: '',
    finishedOn: null,
    ...fields,
    createdAt: serverTimestamp(),
  })

export const updateMedia = (id, fields) => updateDoc(doc(mediaRef, id), fields)

export const deleteMedia = (id) => deleteDoc(doc(mediaRef, id))
