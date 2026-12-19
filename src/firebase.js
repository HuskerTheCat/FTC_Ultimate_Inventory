import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, sendEmailVerification, signOut,
} from 'firebase/auth';
import {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager, terminate, clearIndexedDbPersistence,
  doc, getDoc, getDocFromServer, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, query, where, orderBy, limit, onSnapshot,
  increment, serverTimestamp, writeBatch, deleteField, disableNetwork, enableNetwork,
} from 'firebase/firestore';

let auth;
let db;

export function connect(config) {
  const app = initializeApp(config);
  auth = getAuth(app);
  // Local cache keeps the inventory usable offline; edits sync when the device reconnects.
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  // Firebase reserves "demo-" project IDs for the local emulators (npm run emulators).
  if (config.projectId.startsWith('demo-')) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
}

// Pull to refresh: drops the connection to the server and makes a new one, so every list is fetched fresh. Changes not sent
// yet are kept on this device and go out once it's back.
export const reconnect = () => disableNetwork(db).then(() => enableNetwork(db));

export const watchUser = (callback) => onAuthStateChanged(auth, callback);
export const signIn = (email, password) => signInWithEmailAndPassword(auth, email, password);
export const signUp = (email, password) => createUserWithEmailAndPassword(auth, email, password);
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);
export const sendVerification = (user) => sendEmailVerification(user);
// True once the user has opened their verification link. Then refreshes the sign-in token the rules check it in.
export async function checkVerified(user) {
  await user.reload();
  if (user.emailVerified) await user.getIdToken(true);
  return user.emailVerified;
}
export const logOut = () => signOut(auth);

// Wipes the copy of the team's data this device keeps for offline use, so the next person to use it can't read it.
// Firebase can't be used again until the app restarts.
export async function clearDeviceData() {
  await terminate(db);
  await clearIndexedDbPersistence(db);
}

// Makes sure the signed-in user is on the team. The owner creates the team on first sign-in;
// everyone else joins with the secret from their join code, which the security rules verify.
// Signing in by team number brings no secret, so only existing members get in that way.
// Joining needs the privacy policy accepted, even with an account that already exists.
// Returns 'created' when this call created the team, 'joined' when it added this user to it, and false for someone already on it.
export async function ensureMembership(user, connection, name, acceptedPrivacy) {
  const memberRef = doc(db, 'members', user.uid);
  if (await isMember(memberRef)) return false;
  if (!connection.secret) throw new Error(`You’re not on ${connection.teamName}. Ask your team admin for the join code.`);
  if (!acceptedPrivacy) throw new Error(`Accept the privacy policy to join ${connection.teamName}.`);
  // New members confirm their email first, so a mistyped one can't be taken over later with Forgot password?.
  if (!user.emailVerified) throw Object.assign(new Error('Confirm your email to join.'), { code: 'unverified' });
  const created = connection.role === 'owner' && await createTeam(user, connection);
  await setDoc(memberRef, { email: user.email, name, secret: connection.secret, joinedAt: serverTimestamp() });
  return created ? 'created' : 'joined';
}

async function createTeam(user, connection) {
  try {
    await setDoc(doc(db, 'team', 'info'), { name: connection.teamName, secret: connection.secret, owner: user.uid });
    return true;
  } catch (error) {
    // Already created on an earlier attempt; joining below still checks the secret.
    if (error.code !== 'permission-denied') throw error;
    return false;
  }
}

async function isMember(memberRef) {
  try {
    return (await getDoc(memberRef)).exists();
  } catch (error) {
    if (error.code === 'permission-denied') return false;
    throw error;
  }
}

// False when the team's published rules are older than the ones this app was built with (see the top of firestore.rules).
export async function rulesUpToDate() {
  try {
    await getDocFromServer(doc(db, 'rulesVersion', String(__RULES_VERSION__)));
    return true;
  } catch (error) {
    if (error.code === 'permission-denied') return false;
    throw error;
  }
}

// True when the team's published rules let anyone in, like Firebase's "test mode" rules or rules that allow any signed-in
// user (anyone can make an account). No rule in firestore.rules matches rulesCheck/open, so reading it is only allowed then.
export async function rulesOpen() {
  try {
    await getDocFromServer(doc(db, 'rulesCheck', 'open'));
    return true;
  } catch (error) {
    if (error.code === 'permission-denied') return false;
    throw error;
  }
}

// Timestamps of edits that haven't reached the server yet are estimated, so sorting by them works offline.
const watchCollection = (name, callback, onError) =>
  onSnapshot(collection(db, name), (snap) =>
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }))), onError);

// Every doc in a collection, read once (from the server when online), for a team backup.
export const getCollection = async (name) => (await getDocs(collection(db, name))).docs.map((d) => ({ id: d.id, ...d.data() }));

export const watchParts = (callback, onError) => watchCollection('parts', callback, onError);
export const watchProjects = (callback, onError) => watchCollection('projects', callback, onError);
export const watchUses = (callback, onError) => watchCollection('uses', callback, onError);
export const watchLocations = (callback, onError) => watchCollection('locations', callback, onError);
export const watchOrders = (callback, onError) => watchCollection('orders', callback, onError);
export const watchBuilds = (callback, onError) => watchCollection('builds', callback, onError);

// The team's fixed list of places parts can be. Parts store the location's name, not its id.
// A location with a grid ({ rows, cols }) has spots, and a part there can name its spot.
export const addLocation = (name, grid) => addDoc(collection(db, 'locations'), { name, ...grid });
// Sets a location's grid, or with null takes it off.
export const setGrid = (id, grid) => updateDoc(doc(db, 'locations', id), grid ?? { rows: deleteField(), cols: deleteField() });
export const deleteLocation = (id) => deleteDoc(doc(db, 'locations', id));

// One doc per printed QR label, named by the label's key, so the app can show which labels still need printing.
export const watchPrinted = (callback, onError) => watchCollection('printed', callback, onError);

export async function markPrinted(keys) {
  for (let i = 0; i < keys.length; i += 500) {
    const batch = writeBatch(db);
    for (const key of keys.slice(i, i + 500)) batch.set(doc(db, 'printed', key), { at: serverTimestamp() });
    await batch.commit();
  }
}

export const MAIN_PROJECT = 'main';

// Every team has a "Main Inventory" project with a fixed id, made by whoever signs in first.
export async function ensureMainProject() {
  const ref = doc(db, 'projects', MAIN_PROJECT);
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { name: 'Main Inventory', source: '' });
}

export const renameLocation = (id, name) => updateDoc(doc(db, 'locations', id), { name });

// Made on the device, so the app can switch to a new project before it reaches the server (or while offline).
export const newProjectId = () => doc(collection(db, 'projects')).id;

// A project either holds its own parts (source '') or uses parts from the inventory project named by source.
// A packing list (kind 'packing') uses parts too, but only holds the ones checked off as packed.
export const createProject = (id, name, source, kind) => setDoc(doc(db, 'projects', id), { name, source, ...(kind && { kind }) });

export const renameProject = (id, name) => updateDoc(doc(db, 'projects', id), { name });

// Made on the device, so a new part can be undone before it reaches the server.
export const newPartId = () => doc(collection(db, 'parts')).id;

// Writes whole new parts ([[id, part]]).
export async function saveParts(changes, user) {
  for (let i = 0; i < changes.length; i += 500) {
    const batch = writeBatch(db);
    for (const [id, part] of changes.slice(i, i + 500)) {
      batch.set(doc(db, 'parts', id), { ...part, updatedBy: user.email, updatedAt: serverTimestamp() });
    }
    await batch.commit();
  }
}

// Changes some fields of existing parts ([[id, fields]]). A field set to null is taken off the part.
export async function updateParts(changes, user) {
  for (let i = 0; i < changes.length; i += 500) {
    const batch = writeBatch(db);
    for (const [id, fields] of changes.slice(i, i + 500)) {
      const values = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value ?? deleteField()]));
      batch.update(doc(db, 'parts', id), { ...values, updatedBy: user.email, updatedAt: serverTimestamp() });
    }
    await batch.commit();
  }
}

export const changeQuantity = (id, delta, user) =>
  updateDoc(doc(db, 'parts', id), { quantity: increment(delta), updatedBy: user.email, updatedAt: serverTimestamp() });

// A use says how many of an inventory part a project is using. One use per project and part.
const useRef = (projectId, partId) => doc(db, 'uses', `${projectId}_${partId}`);

// `packed` is only set for packing list items.
export const setUse = (projectId, partId, quantity, packed) => quantity > 0
  ? setDoc(useRef(projectId, partId), { projectId, partId, quantity, ...(packed !== undefined && { packed }) })
  : deleteDoc(useRef(projectId, partId));

// The order list: parts the team is waiting on. partId is the inventory part it's for, or '' for a new part.
// status is 'ordered' or 'arrived'; orders without one still need to be ordered.
export const addOrder = (order) => addDoc(collection(db, 'orders'), order);

// Replaces an order with its changed version.
export const saveOrder = (id, order) => setDoc(doc(db, 'orders', id), order);

// Moves `count` of an arrived order into the inventory: creates newPart, or adds them to the order's part.
// The order is marked arrived once all of it has; otherwise it keeps what's still to come and a new arrived order holds `count`.
export async function receiveOrder(order, newPart, user, count) {
  const batch = writeBatch(db);
  const changed = { updatedBy: user.email, updatedAt: serverTimestamp() };
  if (newPart) batch.set(doc(collection(db, 'parts')), { ...newPart, ...changed });
  else batch.update(doc(db, 'parts', order.partId), { quantity: increment(count), ...changed });
  const { id, ...data } = order;
  if (count < order.quantity) {
    batch.update(doc(db, 'orders', id), { quantity: order.quantity - count });
    batch.set(doc(collection(db, 'orders')), { ...data, quantity: count, status: 'arrived' });
  } else batch.update(doc(db, 'orders', id), { status: 'arrived' });
  await batch.commit();
}

// Deletes orders for good (arrived ones, whose parts are already in the inventory).
export async function deleteOrders(ids) {
  const batch = writeBatch(db);
  for (const id of ids) batch.delete(doc(db, 'orders', id));
  await batch.commit();
}

// The make list: parts the team makes itself (3D prints, CNC and laser cut parts). partId is the part it makes.
// status is 'making' or 'made'; items without one are still to make.
// Made on the device, so adding an item can be undone before it reaches the server.
export const newBuildId = () => doc(collection(db, 'builds')).id;

// Writes a make list item: a new one, a changed one, or one brought back.
export const saveBuild = (id, build) => setDoc(doc(db, 'builds', id), build);

// Moves `count` of a make list item to `status`: the whole item, or a new item `newId` with `count` while the rest stays.
function moveBuild(batch, build, status, count, newId) {
  const { id, ...data } = build;
  if (count < build.quantity) {
    batch.update(doc(db, 'builds', id), { quantity: build.quantity - count });
    batch.set(doc(db, 'builds', newId), { ...data, quantity: count, status });
  } else batch.update(doc(db, 'builds', id), { status });
}

// Starts making `count` of an item. `newId` (from newBuildId) holds them when it's only some, so it can be undone.
export async function startBuild(build, count, newId) {
  const batch = writeBatch(db);
  moveBuild(batch, build, 'making', count, newId);
  await batch.commit();
}

// Adds `count` made parts to stock and moves them to made.
export async function makeBuild(build, user, count) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'parts', build.partId), { quantity: increment(count), updatedBy: user.email, updatedAt: serverTimestamp() });
  moveBuild(batch, build, 'made', count, newBuildId());
  await batch.commit();
}

export async function deleteBuilds(ids) {
  const batch = writeBatch(db);
  for (const id of ids) batch.delete(doc(db, 'builds', id));
  await batch.commit();
}

// ---------- trash ----------
// Deleting a part, project or order moves it to the trash, with the project uses deleted along with it,
// so it can be brought back. An entry is { kind, docId, name, data, uses }, stored under its kind and doc id.
const TRASH_COLLECTIONS = { part: 'parts', project: 'projects', order: 'orders' };
const trashRef = ({ kind, docId }) => doc(db, 'trash', `${kind}_${docId}`);

export const watchTrash = (callback, onError) => watchCollection('trash', callback, onError);

export async function moveToTrash({ kind, docId, name, data, uses }, user) {
  const batch = writeBatch(db);
  batch.set(trashRef({ kind, docId }), { kind, docId, name, data, uses, deletedBy: user.email, deletedAt: serverTimestamp() });
  for (const use of uses) batch.delete(useRef(use.projectId, use.partId));
  batch.delete(doc(db, TRASH_COLLECTIONS[kind], docId));
  await batch.commit();
}

// Writes the doc and its uses back under their old ids, so QR labels and project uses work again.
export async function restoreFromTrash(entry, user) {
  const batch = writeBatch(db);
  const data = entry.kind === 'part' ? { ...entry.data, updatedBy: user.email, updatedAt: serverTimestamp() } : entry.data;
  batch.set(doc(db, TRASH_COLLECTIONS[entry.kind], entry.docId), data);
  for (const use of entry.uses) batch.set(useRef(use.projectId, use.partId), use);
  batch.delete(trashRef(entry));
  await batch.commit();
}

export const deleteFromTrash = (entry) => deleteDoc(trashRef(entry));

// There is no server to clear old entries, so each device deletes the ones older than `before` when the app opens.
export async function clearTrash(before) {
  const old = (await getDocs(query(collection(db, 'trash'), where('deletedAt', '<', before)))).docs;
  for (let i = 0; i < old.length; i += 500) {
    const batch = writeBatch(db);
    for (const d of old.slice(i, i + 500)) batch.delete(d.ref);
    await batch.commit();
  }
}

export async function getTeam() {
  return (await getDoc(doc(db, 'team', 'info'))).data();
}

// The key that lets the owner take the team off the developer's team list (see hub.js). Only the owner can read it.
export const saveOwnerKey = (ownerKey) => setDoc(doc(db, 'team', 'owner'), { ownerKey });

// Undefined until the team has been put on the list.
export const getOwnerKey = async () => (await getDoc(doc(db, 'team', 'owner'))).data()?.ownerKey;

export const setTeamSecret = (secret) => updateDoc(doc(db, 'team', 'info'), { secret });

// Public, so a short join code can find the team: holds no secret, only what the app needs to start Firebase.
export const setJoinInfo = ({ apiKey, authDomain, appId }, name) => setDoc(doc(db, 'join', 'info'), { apiKey, authDomain, appId, name });
// A deleted team blanks it, so join codes and sign-in by number can't find the team any more (see findTeam in joincode.js).
// The rules don't let the owner delete it, only write it.
export const closeJoinInfo = () => setJoinInfo({ apiKey: '', authDomain: '', appId: '' }, '');

export const watchMembers = (callback, onError) =>
  onSnapshot(collection(db, 'members'), (snap) => callback(snap.docs.map((d) => ({ uid: d.id, email: d.data().email, name: d.data().name }))), onError);

export const setMyName = (uid, name) => updateDoc(doc(db, 'members', uid), { name });

// The change log only grows: the security rules don't let anyone edit or delete entries.
export const logChange = (member, action, part, details) =>
  addDoc(collection(db, 'log'), { at: serverTimestamp(), by: member.uid, byName: member.name, action, part, details });

export const watchLog = (callback, onError) =>
  onSnapshot(query(collection(db, 'log'), orderBy('at', 'desc'), limit(300)),
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }))), onError);

// Replaces the team secret in the same write, so the join code the removed person still has can never get them back in.
export async function removeMember(uid, secret) {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'members', uid));
  batch.update(doc(db, 'team', 'info'), { secret });
  await batch.commit();
}
