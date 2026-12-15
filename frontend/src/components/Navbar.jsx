import LabBrand from "./LabBrand";
import Wordmark from "./Wordmark";

export default function Navbar({ activeView, onNavigate, views, user, onLogout, }) {
  return (
    <header className="navbar">
      <div className="nav-identity">
        <Wordmark />
        <LabBrand />
      </div>
      <nav className="nav-actions" aria-label="Main navigation">
        <button
          className={activeView === views.FIELD_ENTRY ? "active" : ""}
          aria-current={activeView === views.FIELD_ENTRY ? "page" : undefined}
          onClick={() => onNavigate(views.FIELD_ENTRY)}
          type="button"
        >
          Field Entry
        </button>
        <button
          className={activeView === views.QUERY ? "active" : ""}
          aria-current={activeView === views.QUERY ? "page" : undefined}
          onClick={() => onNavigate(views.QUERY)}
          type="button"
        >
          Query Records
        </button>
        <button
          className={activeView === views.SEED_INVENTORY ? "active" : ""}
          aria-current={activeView === views.SEED_INVENTORY ? "page" : undefined}
          onClick={() => onNavigate(views.SEED_INVENTORY)}
          type="button"
        >
          Seed Inventory
        </button>
      </nav>
      <div className="nav-account">
        <span className="nav-user-email">
          {user?.email}
        </span>

        <button
          className="logout-button"
          onClick={onLogout}
          type="button"
        >
          Log Out
        </button>
      </div>
    </header>
  );
}
