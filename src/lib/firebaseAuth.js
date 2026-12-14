// Carregamento sob demanda do SDK modular de autenticação externa (firebase/app e firebase/auth).
// Nunca importar firebase estaticamente: o bundle inicial (index-*.js) não pode carregar esse código.
import { mapFirebaseAuthError } from './authErrors.js';

let cachedKey = '';
let cachedBundlePromise = null;

function configKey(cfg) {
  return [cfg?.apiKey || '', cfg?.authDomain || '', cfg?.projectId || '', cfg?.emulatorHost || ''].join('|');
}

function normalizeEmulatorUrl(host) {
  const raw = String(host || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `http://${raw}`;
}

function wrapError(err) {
  const message = mapFirebaseAuthError(err);
  const wrapped = new Error(message);
  wrapped.code = err?.code || 'auth/unknown';
  wrapped.cause = err;
  return wrapped;
}

/** Inicializa o app e o módulo de autenticação sob demanda com a configuração vinda de /api/auth/config. */
export async function initFirebaseAuth(firebaseConfig) {
  if (!firebaseConfig?.apiKey || !firebaseConfig?.projectId) {
    const err = new Error('Essa forma de entrada não está ativa agora.');
    err.code = 'auth/operation-not-allowed';
    throw err;
  }

  const key = configKey(firebaseConfig);
  if (cachedBundlePromise && cachedKey === key) {
    return cachedBundlePromise;
  }

  cachedKey = key;
  cachedBundlePromise = (async () => {
    const [appMod, authMod] = await Promise.all([
      import('firebase/app'),
      import('firebase/auth'),
    ]);

    const appName = `praxis-auth-${firebaseConfig.projectId}`;
    const existing = appMod.getApps().find((a) => a.name === appName);
    const app = existing || appMod.initializeApp(
      {
        apiKey: firebaseConfig.apiKey,
        authDomain: firebaseConfig.authDomain || `${firebaseConfig.projectId}.firebaseapp.com`,
        projectId: firebaseConfig.projectId,
      },
      appName,
    );

    const auth = authMod.getAuth(app);
    auth.languageCode = 'pt-BR';

    const emulatorUrl = normalizeEmulatorUrl(firebaseConfig.emulatorHost);
    if (emulatorUrl && !auth.emulatorConfig) {
      authMod.connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
    }

    return { app, auth, authMod };
  })().catch((err) => {
    cachedKey = '';
    cachedBundlePromise = null;
    throw wrapError(err);
  });

  return cachedBundlePromise;
}

/** Abre o popup do Google e devolve o ID token fresco + metadados do usuário. */
export async function signInWithGoogle(firebaseConfig) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await authMod.signInWithPopup(auth, provider);
    const idToken = await authMod.getIdToken(cred.user, true);
    return {
      user: cred.user,
      idToken,
      email: cred.user?.email || '',
      emailVerified: Boolean(cred.user?.emailVerified),
    };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Entra com e-mail e senha e devolve o ID token fresco. */
export async function signInWithEmail(firebaseConfig, email, password) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    const cred = await authMod.signInWithEmailAndPassword(auth, String(email || '').trim(), String(password || ''));
    const idToken = await authMod.getIdToken(cred.user, true);
    return {
      user: cred.user,
      idToken,
      email: cred.user?.email || '',
      emailVerified: Boolean(cred.user?.emailVerified),
    };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Cria uma conta com e-mail e senha e envia o e-mail de confirmação. */
export async function createEmailAccount(firebaseConfig, email, password) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    const cred = await authMod.createUserWithEmailAndPassword(auth, String(email || '').trim(), String(password || ''));
    await authMod.sendEmailVerification(cred.user);
    return {
      user: cred.user,
      email: cred.user?.email || String(email || '').trim(),
      emailVerified: Boolean(cred.user?.emailVerified),
    };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Reenvia o e-mail de confirmação para o usuário atual. */
export async function resendEmailVerification(firebaseConfig) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    if (!auth.currentUser) {
      const err = new Error('Entre de novo com seu e-mail para reenviar a confirmação.');
      err.code = 'auth/requires-recent-login';
      throw err;
    }
    await authMod.sendEmailVerification(auth.currentUser);
    return { sent: true };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Recarrega o usuário atual e confere se o e-mail já foi confirmado; se sim, devolve ID token fresco. */
export async function checkEmailVerification(firebaseConfig) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    if (!auth.currentUser) {
      return { verified: false, idToken: null, email: '', user: null };
    }
    await authMod.reload(auth.currentUser);
    const verified = Boolean(auth.currentUser.emailVerified);
    const idToken = verified ? await authMod.getIdToken(auth.currentUser, true) : null;
    return {
      verified,
      idToken,
      email: auth.currentUser.email || '',
      user: auth.currentUser,
    };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Garante um ID token fresco do usuário autenticado atualmente. */
export async function getFreshIdToken(firebaseConfig) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    if (!auth.currentUser) return null;
    return await authMod.getIdToken(auth.currentUser, true);
  } catch (err) {
    throw wrapError(err);
  }
}

/** Reautentica com Google (popup novo) para ações sensíveis (vincular ou excluir conta). */
export async function reauthGoogle(firebaseConfig) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = auth.currentUser
      ? await authMod.reauthenticateWithPopup(auth.currentUser, provider)
      : await authMod.signInWithPopup(auth, provider);
    const idToken = await authMod.getIdToken(cred.user, true);
    return {
      user: cred.user,
      idToken,
      email: cred.user?.email || '',
    };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Reautentica conta de e-mail/senha para ações sensíveis (exclusão sem senha da Praxis). */
export async function reauthEmail(firebaseConfig, email, password) {
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    const cleanEmail = String(email || '').trim();
    const pwd = String(password || '');
    let cred;
    if (auth.currentUser && auth.currentUser.email?.toLowerCase() === cleanEmail.toLowerCase()) {
      const credential = authMod.EmailAuthProvider.credential(cleanEmail, pwd);
      cred = await authMod.reauthenticateWithCredential(auth.currentUser, credential);
    } else {
      cred = await authMod.signInWithEmailAndPassword(auth, cleanEmail, pwd);
    }
    const idToken = await authMod.getIdToken(cred.user, true);
    return {
      user: cred.user,
      idToken,
      email: cred.user?.email || cleanEmail,
    };
  } catch (err) {
    throw wrapError(err);
  }
}

/** Apaga o usuário atual do provedor externo após a exclusão confirmada na Praxis. */
export async function deleteFirebaseUser(firebaseConfig) {
  if (!firebaseConfig) return { deleted: false };
  try {
    const { auth, authMod } = await initFirebaseAuth(firebaseConfig);
    if (!auth.currentUser) return { deleted: false };
    await authMod.deleteUser(auth.currentUser);
    return { deleted: true };
  } catch {
    return { deleted: false };
  }
}

/** Encerra a sessão no provedor externo, se estiver carregado. */
export async function signOut(firebaseConfig) {
  if (!cachedBundlePromise && !firebaseConfig) return;
  try {
    const bundle = cachedBundlePromise ? await cachedBundlePromise : await initFirebaseAuth(firebaseConfig);
    await bundle.authMod.signOut(bundle.auth);
  } catch {
    // limpeza silenciosa: não trava o logout da Praxis
  }
}
