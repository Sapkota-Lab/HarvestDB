import LabBrand from "./LabBrand";
import Wordmark from "./Wordmark";

export default function Navbar({ activeView, onNavigate, views, user, onLogout }) {
  const items = [
    { view: views.FIELD_ENTRY, label: "Field Entry" },
    { view: views.QUERY, label: "Query Records" },
    { view: views.SEED_INVENTORY, label: "Seed Inventory" }
  ];
  const email = user?.email ?? "";

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <div className="nav-identity">
          <Wordmark />
          <LabBrand />
        </div>

        <nav className="main-nav" aria-label="Main navigation">
          {items.map((item) => (
            <button
              key={item.view}
              className={activeView === item.view ? "active" : ""}
              aria-current={activeView === item.view ? "page" : undefined}
              onClick={() => onNavigate(item.view)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="nav-account">
          {email ? (
            <span className="nav-user-email" title={email}>{email}</span>
          ) : null}
          <button className="logout-button" onClick={onLogout} type="button">
            Log out
          </button>
        </div>
      </div>
    </header>
  );
}
