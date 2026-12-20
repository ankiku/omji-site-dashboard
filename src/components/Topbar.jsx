import { Link } from 'react-router-dom';
import { getModuleById } from '../config/projectModules';
import { getBrandLinks } from '../config/brandLinks';

function SocialIconLinks({ links }) {
  return (
    <div className="topbar-social-links" aria-label="Omji Construction links">
      <a
        href={links.instagram}
        target="_blank"
        rel="noopener noreferrer"
        className="topbar-social-btn topbar-social-instagram"
        title="Follow us on Instagram"
        aria-label="Instagram"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
          <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
          <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
        </svg>
      </a>

      <a
        href={links.website}
        target="_blank"
        rel="noopener noreferrer"
        className="topbar-social-btn topbar-social-website"
        title="Visit our Website"
        aria-label="Website"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="2" y1="12" x2="22" y2="12" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
      </a>

      <a
        href={links.googleBusiness}
        target="_blank"
        rel="noopener noreferrer"
        className="topbar-social-btn topbar-social-gmb"
        title="Find & Review us on Google Business"
        aria-label="Google My Business"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9l1.5-5h15L21 9" />
          <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
          <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
          <path d="M9 21v-6h6v6" />
        </svg>
      </a>
    </div>
  );
}

export default function Topbar({ publicMode = false, projectName, project, backTo, backLabel = 'Dashboard', activeTab, onMenuToggle, onSearchOpen }) {
  const currentModule = activeTab ? getModuleById(activeTab) : null;
  const links = publicMode ? getBrandLinks(project) : null;

  return (
    <nav className={`topbar ${publicMode ? 'topbar-public' : ''}`}>
      <div className="topbar-left">
        {!publicMode && onMenuToggle && (
          <button className="topbar-hamburger" onClick={onMenuToggle} aria-label="Toggle sidebar">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
        )}
        {publicMode && (
          <div className="topbar-public-brand-group">
            {backTo && (
              <Link to={backTo} className="topbar-back-btn" title={`Back to ${backLabel}`}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
                <span>{backLabel}</span>
              </Link>
            )}
            <a
              href={links.website}
              target="_blank"
              rel="noopener noreferrer"
              className="topbar-brand"
            >
              <img src="/logo.jpg" alt="Omji Construction" className="logo-img" />
              <span className="topbar-brand-name">Omji Construction</span>
            </a>
          </div>
        )}
        {!publicMode && projectName && (
          <div className="topbar-breadcrumb">
            <Link to="/" className="topbar-breadcrumb-link">Projects</Link>
            <span className="topbar-breadcrumb-sep">/</span>
            <span className="topbar-breadcrumb-current">{projectName}</span>
            {currentModule && currentModule.id !== 'dashboard' && (
              <>
                <span className="topbar-breadcrumb-sep">/</span>
                <span className="topbar-breadcrumb-module">
                  {currentModule.icon} {currentModule.label}
                </span>
              </>
            )}
          </div>
        )}
        {!publicMode && !projectName && (
          <div className="topbar-breadcrumb">
            <span className="topbar-breadcrumb-current">All Projects</span>
          </div>
        )}
      </div>

      <div className="topbar-right">
        {!publicMode && onSearchOpen && (
          <button className="topbar-search-btn" onClick={onSearchOpen} title="Search (Ctrl+K)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <span className="topbar-search-label">Search</span>
            <kbd className="topbar-kbd">⌘K</kbd>
          </button>
        )}
        {publicMode && (
          <>
            <SocialIconLinks links={links} />
            <span className="topbar-public-badge">CLIENT VIEW</span>
          </>
        )}
      </div>
    </nav>
  );
}
