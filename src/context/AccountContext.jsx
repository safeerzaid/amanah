import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { fetchMe, signIn as apiSignIn, signOut as apiSignOut, signUp as apiSignUp } from '../utils/api';

/**
 * Who is signed in, for the whole storefront.
 *
 * `customer` is the shopper, or null. `isAdmin` is only a hint for where the
 * account icon should point: the admin's real session is a cookie on the admin
 * site's own domain, which this site cannot see. Nothing here grants access —
 * the backend checks every request itself.
 */

const ADMIN_HINT = 'amanah.isAdmin';

const AccountContext = createContext({
  customer: null,
  isAdmin: false,
  loading: true,
  signIn: async () => {},
  signUp: async () => {},
  signOut: () => {},
});

export const useAccount = () => useContext(AccountContext);

const readAdminHint = () => {
  try {
    return localStorage.getItem(ADMIN_HINT) === '1';
  } catch {
    return false;
  }
};

const writeAdminHint = (on) => {
  try {
    if (on) localStorage.setItem(ADMIN_HINT, '1');
    else localStorage.removeItem(ADMIN_HINT);
  } catch {
    /* private mode */
  }
};

export function AccountProvider({ children }) {
  const [customer, setCustomer] = useState(null);
  const [isAdmin, setIsAdmin] = useState(readAdminHint);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stale = false;
    fetchMe()
      .then((me) => {
        if (stale) return;
        setCustomer(me);
        // A shopper signing in is not the admin.
        if (me) {
          setIsAdmin(false);
          writeAdminHint(false);
        }
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, []);

  const signIn = useCallback(async (email, password) => {
    const result = await apiSignIn(email, password);
    if (result.role === 'admin') {
      setIsAdmin(true);
      writeAdminHint(true);
      return result; // the caller sends the browser to the admin site
    }
    setCustomer(result.customer);
    setIsAdmin(false);
    writeAdminHint(false);
    return result;
  }, []);

  const signUp = useCallback(async (details) => {
    const me = await apiSignUp(details);
    setCustomer(me);
    return me;
  }, []);

  const signOut = useCallback(() => {
    apiSignOut();
    setCustomer(null);
    setIsAdmin(false);
    writeAdminHint(false);
  }, []);

  const value = useMemo(
    () => ({ customer, isAdmin, loading, signIn, signUp, signOut, setCustomer }),
    [customer, isAdmin, loading, signIn, signUp, signOut],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}
