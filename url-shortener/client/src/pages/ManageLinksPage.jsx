import LinksTable from '../components/LinksTable';

export default function ManageLinksPage() {
  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">Manage Your Links</h1>
        <p className="sub-heading">
          Search, filter by status, edit destination URLs, toggle link access, and inspect click performance.
        </p>
      </header>

      <LinksTable showToolbar={true} />
    </div>
  );
}
