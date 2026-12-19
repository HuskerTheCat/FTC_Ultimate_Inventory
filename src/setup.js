// Checks a new team's Firebase project before the team is created, so a missed setup step shows up as what to fix
// instead of as a failed sign-in later. Reads without signing in, over Firebase's REST APIs, like joincode.js.
import RULES from '../firestore.rules?raw';
import { findTeam } from './joincode.js';

export { RULES };

// Pages of the team's own project in the Firebase console.
export const consolePage = (projectId, page) => `https://console.firebase.google.com/project/${projectId}/${page}`;
export const AUTH_PAGE = 'authentication/providers';
export const RULES_PAGE = 'firestore/databases/-default-/rules';
const DATABASE_PAGE = 'firestore';
const SETTINGS_PAGE = 'settings/general';

// What Firebase Auth answers a sign-in with when email sign-in is off, or Authentication was never started.
export const AUTH_OFF_CODES = ['auth/operation-not-allowed', 'auth/configuration-not-found'];
const AUTH_OFF = /^(CONFIGURATION_NOT_FOUND|OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED)/;

async function get(url, init) {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error('Can’t reach Firebase. Check your internet connection.');
  }
}

// Firebase reserves "demo-" project IDs for the local emulators (npm run emulators).
const local = (projectId) => projectId.startsWith('demo-');

// Each check answers null when its steps are done, or the first problem as { check, step, text, page } with a console page to fix it in.

// Signs in as a made-up user: the answer says whether email sign-in is on, without making an account.
export async function authProblem({ apiKey, projectId }) {
  const host = local(projectId) ? 'http://127.0.0.1:9099/identitytoolkit.googleapis.com' : 'https://identitytoolkit.googleapis.com';
  const response = await get(`${host}/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'setup-check@example.com', password: 'setup-check' }),
  });
  const { message } = (await response.json()).error;
  if (message.startsWith('API key not valid')) return { check: 'project', step: 4, text: 'The pasted connection info doesn’t match a Firebase project. Copy the firebaseConfig again.', page: SETTINGS_PAGE };
  if (AUTH_OFF.test(message)) return { check: 'auth', step: 2, text: 'Email/Password sign-in isn’t turned on.', page: AUTH_PAGE };
  return null;
}

// Reads one doc: 'exists', 'allowed' (no such doc, but the rules let anyone read it), 'denied' by the rules,
// or 'no-database' (Firestore not created yet, or the project ID is wrong).
async function readDoc(projectId, path) {
  const host = local(projectId) ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com';
  const response = await get(`${host}/v1/projects/${projectId}/databases/(default)/documents/${path}`);
  if (response.ok) return 'exists';
  const { message, details } = (await response.json()).error;
  if (response.status === 404 && message.startsWith('Document')) return 'allowed';
  // A project without Firestore, or a wrong project ID, answers 403 too, but with details saying why. The rules' 403 has none.
  if (response.status === 403 && !details) return 'denied';
  return 'no-database';
}

// The app's rules let anyone read join/info (it has to be readable to join) and no one read rulesCheck/open (see firebase.js).
export async function databaseProblem(projectId) {
  const join = await readDoc(projectId, 'join/info');
  // A database Firebase is still making, or rules just published, can answer wrongly for a minute or so (no database, or the old
  // rules), so both say to give it a minute. The setup screen keeps checking meanwhile (see recheckSetup in main.js).
  if (join === 'no-database') return { check: 'database', step: 3, text: 'There’s no Firestore database yet. Just made it? It can take a minute to show up here.', page: DATABASE_PAGE };
  if (join === 'denied') return { check: 'rules', step: 3, text: 'The app’s rules aren’t published yet. Just published them? They can take a minute to start working.', page: RULES_PAGE };
  // The owner can sign in to it from here, which also puts it back on the central team list if it went missing (see main.js).
  // A deleted team's inventory and accounts are still in the project, and the rules keep its admin as the owner, so a new
  // team can't start over in it. Its admin can bring it back, or delete the project to start fresh (see deleteTeam in main.js).
  if (join === 'exists') {
    const deleted = await findTeam(projectId).then(() => false, (error) => error.code === 'team-deleted');
    return deleted
      ? { check: 'rules', text: 'This Firebase project’s team was deleted, but its inventory is still in it. To start fresh, delete the project in Firebase and make a new one.', existingTeam: true, deleted }
      : { check: 'rules', text: 'This Firebase project already has a team.', existingTeam: true };
  }
  if (await readDoc(projectId, 'rulesCheck/open') !== 'denied') {
    return { check: 'rules', step: 3, text: 'The published rules let anyone read your inventory (test mode). Publish the app’s rules instead.', page: RULES_PAGE };
  }
  return null;
}
