import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Heart, Loader2, LogOut, Package, ShieldCheck, ShoppingBag } from 'lucide-react';
import { Monogram } from '../components/Logo';
import { EmptyState, Field, Notice, PageHeader } from '../components/ui';
import { useAccount } from '../context/AccountContext';
import { useStore } from '../context/StoreContext';
import { site } from '../data/site';
import { fetchMyOrders, NotConfiguredError } from '../utils/api';
import { formatPrice, isValidEmail } from '../utils/format';

/**
 * One page for everyone. Signed out, it is the sign-in form — the shop owner
 * uses the same one, and is sent on to the admin site. Signed in, it is the
 * shopper's own dashboard.
 */

const BAG_TILES = (cart, wishlist) => [
  { to: '/cart', icon: ShoppingBag, title: 'Shopping bag', count: cart.count, unit: cart.count === 1 ? 'piece' : 'pieces' },
  { to: '/wishlist', icon: Heart, title: 'Wishlist', count: wishlist.length, unit: 'saved' },
];

function Tiles({ cart, wishlist }) {
  return (
    <div className="acct__tiles">
      {BAG_TILES(cart, wishlist).map(({ to, icon: Icon, title, count, unit }) => (
        <Link key={to} to={to} className="acct__tile">
          <span className="acct__icon">
            <Icon size={20} strokeWidth={1.4} />
          </span>
          <span className="acct__info">
            <span className="acct__tile-title">{title}</span>
            <span className="acct__count">
              <strong>{count}</strong> {unit}
            </span>
          </span>
          <ArrowRight size={18} strokeWidth={1.4} className="acct__arrow" />
        </Link>
      ))}
    </div>
  );
}

// --- signed out --------------------------------------------------------------

function SignInForm() {
  const { signIn, signUp } = useAccount();
  const [mode, setMode] = useState('in'); // 'in' | 'up'
  const [values, setValues] = useState({ email: '', password: '', firstName: '', lastName: '', phone: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (e) => setValues((v) => ({ ...v, [e.target.name]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');

    if (!isValidEmail(values.email)) return setError('Enter a valid email address.');
    if (mode === 'up') {
      if (values.password.length < 8) return setError('Choose a password of at least 8 characters.');
      if (!values.firstName.trim() || !values.lastName.trim()) return setError('Enter your first and last name.');
    } else if (!values.password) {
      return setError('Enter your password.');
    }

    setBusy(true);
    try {
      if (mode === 'up') {
        await signUp({
          email: values.email.trim(),
          password: values.password,
          firstName: values.firstName.trim(),
          lastName: values.lastName.trim(),
          phone: values.phone.trim(),
        });
      } else {
        const result = await signIn(values.email.trim(), values.password);
        // The shop owner carries on to the admin site, where signing in sets
        // that site's own session.
        if (result.role === 'admin' && result.adminUrl) {
          window.location.assign(result.adminUrl);
          return;
        }
      }
    } catch (err) {
      setError(err instanceof NotConfiguredError ? 'Accounts are not connected yet.' : err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const signingUp = mode === 'up';

  return (
    <section className="container acct page-pad-b">
      <div className="acct__hero">
        <Monogram tone="gold" className="acct__mark" />
        <div>
          <h2 className="acct__title">{signingUp ? 'Create your account' : 'Sign in'}</h2>
          <p className="acct__text">
            {signingUp
              ? 'An account keeps your order history and saves your delivery details for next time.'
              : 'Sign in to see your orders and saved details. Shop owners sign in here too.'}
          </p>
        </div>
      </div>

      <form className="form acct__form" onSubmit={submit} noValidate>
        {signingUp && (
          <div className="form-grid">
            <Field label="First name" id="ac-firstName">
              <input id="ac-firstName" name="firstName" value={values.firstName} onChange={set} autoComplete="given-name" />
            </Field>
            <Field label="Last name" id="ac-lastName">
              <input id="ac-lastName" name="lastName" value={values.lastName} onChange={set} autoComplete="family-name" />
            </Field>
          </div>
        )}

        <Field label="Email" id="ac-email">
          <input id="ac-email" name="email" type="email" value={values.email} onChange={set} autoComplete="email" />
        </Field>

        <Field label="Password" id="ac-password">
          <input
            id="ac-password"
            name="password"
            type="password"
            value={values.password}
            onChange={set}
            autoComplete={signingUp ? 'new-password' : 'current-password'}
          />
        </Field>

        {signingUp && (
          <Field label="Phone" id="ac-phone" optional>
            <input id="ac-phone" name="phone" value={values.phone} onChange={set} autoComplete="tel" />
          </Field>
        )}

        {error && (
          <Notice tone="warn" title={signingUp ? 'Could not create the account' : 'Could not sign in'}>
            <p>{error}</p>
          </Notice>
        )}

        <button type="submit" className="btn btn--primary btn--block btn--lg" disabled={busy}>
          {busy ? (
            <>
              <Loader2 size={17} className="spin" /> Please wait…
            </>
          ) : (
            <>{signingUp ? 'Create account' : 'Sign in'}</>
          )}
        </button>

        <p className="acct__switch">
          {signingUp ? 'Already have an account?' : 'New to Amanah?'}{' '}
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setMode(signingUp ? 'in' : 'up');
              setError('');
            }}
          >
            {signingUp ? 'Sign in' : 'Create one'}
          </button>
        </p>
      </form>
    </section>
  );
}

// --- signed in ---------------------------------------------------------------

const STATUS_LABEL = {
  PAID: 'Paid',
  SHIPPED: 'Shipped',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
};

function Orders() {
  const [state, setState] = useState({ status: 'loading', orders: [] });

  useEffect(() => {
    let stale = false;
    fetchMyOrders()
      .then((orders) => !stale && setState({ status: 'ok', orders }))
      .catch(() => !stale && setState({ status: 'error', orders: [] }));
    return () => {
      stale = true;
    };
  }, []);

  if (state.status === 'loading') {
    return (
      <p className="muted acct__orders-msg">
        <Loader2 size={15} className="spin" /> Loading your orders…
      </p>
    );
  }
  if (state.status === 'error') return <p className="muted acct__orders-msg">We could not load your orders just now.</p>;
  if (state.orders.length === 0) {
    return <p className="muted acct__orders-msg">No orders yet. Your past orders will appear here.</p>;
  }

  return (
    <ul className="acct__orders">
      {state.orders.map((o) => (
        <li key={o.id} className="acct__order">
          <div className="acct__order-head">
            <strong>Order {o.reference}</strong>
            <span className="badge">{STATUS_LABEL[o.status] ?? o.status}</span>
            <span className="muted small">{new Date(o.placedAt).toLocaleDateString('en-CA', { dateStyle: 'medium' })}</span>
            <span className="acct__order-total">{formatPrice(o.total)}</span>
          </div>
          <ul className="acct__order-items">
            {o.items.map((i, n) => (
              <li key={`${o.id}-${n}`}>
                {i.name}
                {i.variant ? ` (${Object.values(i.variant).join(', ')})` : ''} × {i.qty}
                <span className="muted"> · {formatPrice(i.price * i.qty)}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function Dashboard({ customer }) {
  const { signOut } = useAccount();
  const { cart, wishlist } = useStore();

  return (
    <section className="container acct page-pad-b">
      <div className="acct__hero">
        <Monogram tone="gold" className="acct__mark" />
        <div>
          <h2 className="acct__title">Hello, {customer.firstName}</h2>
          <p className="acct__text">
            Signed in as {customer.email}.{' '}
            <button type="button" className="link-btn" onClick={signOut}>
              <LogOut size={14} strokeWidth={1.5} /> Sign out
            </button>
          </p>
        </div>
      </div>

      <Tiles cart={cart} wishlist={wishlist} />

      <div className="card acct__card">
        <h3 className="acct__section-title">
          <Package size={18} strokeWidth={1.4} /> Your orders
        </h3>
        <Orders />
      </div>
    </section>
  );
}

// --- the page ----------------------------------------------------------------

export default function Account() {
  const { customer, isAdmin, loading } = useAccount();
  const { cart, wishlist } = useStore();

  useEffect(() => {
    document.title = `Account | ${site.name}`;
  }, []);

  if (loading) {
    return (
      <>
        <PageHeader title="Your Amanah" crumbs={[{ label: 'Account' }]} />
        <div className="container page-pad-b">
          <EmptyState icon={Loader2} title="One moment" text="Checking whether you are signed in." />
        </div>
      </>
    );
  }

  // The shop owner's session lives on the admin site, which this site cannot
  // read, so all that can be offered here is the way back to it.
  if (isAdmin && !customer) {
    return (
      <>
        <PageHeader title="Your Amanah" crumbs={[{ label: 'Account' }]} />
        <section className="container acct page-pad-b">
          <div className="acct__hero">
            <Monogram tone="gold" className="acct__mark" />
            <div>
              <h2 className="acct__title">
                <ShieldCheck size={20} strokeWidth={1.4} /> Shop owner
              </h2>
              <p className="acct__text">You manage this shop. The dashboard is on the admin site.</p>
              {site.adminUrl && (
                <a href={site.adminUrl} className="btn btn--primary">
                  Open the admin dashboard <ArrowRight size={16} strokeWidth={1.5} />
                </a>
              )}
            </div>
          </div>
          <Tiles cart={cart} wishlist={wishlist} />
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Your Amanah" crumbs={[{ label: 'Account' }]} />
      {customer ? <Dashboard customer={customer} /> : <SignInForm />}
    </>
  );
}
