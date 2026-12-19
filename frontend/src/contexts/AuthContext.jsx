import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '../services/firebase';
import { api } from '../services/api';

const AuthContext = createContext(null);

function friendlyFirebaseError(error) {
  const code = error?.code || '';
  const map = {
    'auth/invalid-credential': 'Invalid email or password.',
    'auth/user-not-found': 'No account found with this email address.',
    'auth/wrong-password': 'Incorrect password.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/network-request-failed': 'Network error. Check your connection and try again.',
    'auth/user-disabled': 'This account has been disabled.',
  };
  return map[code] || error?.message || 'Authentication failed.';
}

export function AuthProvider({ children }) {
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');

  const refreshProfile = useCallback(async () => {
    if (!auth?.currentUser) {
      setProfile(null);
      return null;
    }
    const me = await api.getMe();
    setProfile(me);
    return me;
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return undefined;
    }

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthError('');
      if (!user) {
        setProfile(null);
        setLoading(false);
        return;
      }
      try {
        const me = await api.getMe();
        setProfile(me);
      } catch (err) {
        setProfile(null);
        setAuthError(err.message || 'Unable to load authorized user profile from backend.');
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const loginWithRole = useCallback(async (email, password, expectedRole) => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error(
        'Firebase client configuration is missing. Configure frontend/.env before signing in.'
      );
    }
    setAuthError('');
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const me = await api.getMe();
      if (me.role !== expectedRole) {
        await signOut(auth);
        setProfile(null);
        throw new Error(
          expectedRole === 'institute_admin'
            ? 'This account is not an authorized institute administrator.'
            : 'Please use Institute Login for administrator accounts.'
        );
      }
      setFirebaseUser(cred.user);
      setProfile(me);
      return me;
    } catch (err) {
      const message = err?.code ? friendlyFirebaseError(err) : err.message;
      setAuthError(message);
      throw new Error(message);
    }
  }, []);

  const logout = useCallback(async () => {
    if (auth) {
      await signOut(auth);
    }
    setFirebaseUser(null);
    setProfile(null);
    setAuthError('');
  }, []);

  const sendPasswordReset = useCallback(async (email) => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error('Firebase client configuration is missing.');
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      throw new Error(friendlyFirebaseError(err));
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth?.currentUser) {
      throw new Error('No signed-in account found.');
    }
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      throw new Error(friendlyFirebaseError(err));
    }
  }, []);

  const updatePreferredCategory = useCallback(
    async (categoryId) => {
      const updated = await api.updateMe({ preferred_travel_category: categoryId });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              preferred_travel_category: updated.preferred_travel_category,
            }
          : prev
      );
      return updated;
    },
    []
  );

  const value = {
    firebaseUser,
    profile,
    loading,
    authError,
    isFirebaseConfigured,
    isAuthenticated: Boolean(firebaseUser && profile),
    isStudent: profile?.role === 'student',
    isInstituteAdmin: profile?.role === 'institute_admin',
    loginWithRole,
    logout,
    refreshProfile,
    sendPasswordReset,
    resendVerificationEmail,
    updatePreferredCategory,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
