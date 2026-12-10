import { useId, useState } from "react";
import type { DashboardPage } from "../../../../shared/types/dashboard";
import "./snapshotPageNavigation.css";

type PageLink = Pick<DashboardPage, "id" | "order" | "title">;

const searchable = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").trim().toLocaleLowerCase();

export function findSnapshotPages(pages: readonly PageLink[], query: string): readonly PageLink[] {
  const term = searchable(query);
  const matchNumber = /^(?:page\s+)?0*(\d+)$/.exec(term);
  return !term ? pages : pages.filter(page => (
    searchable(page.title).includes(term) || (matchNumber !== null && page.order === Number(matchNumber[1]))
  ));
}

export function SnapshotPageNavigation({ pages, activePageId, onSelectPage }: {
  pages: readonly PageLink[];
  activePageId: string;
  onSelectPage: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const inputId = useId();
  const term = query.trim();
  const visible = findSnapshotPages(pages, query);
  return (
    <nav className="published-page-nav" aria-label="Published pages">
      {pages.length > 1 && (
        <form className="snapshot-page-search" role="search" aria-label="Find a snapshot page" onSubmit={event => {
          event.preventDefault();
          if (term && visible.length === 1) onSelectPage(visible[0].id);
        }}>
          <label htmlFor={inputId}>Find a page</label>
          <div className="snapshot-page-search__controls">
            <input id={inputId} type="search" value={query} placeholder="Title or page number"
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => { if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); } }} />
            {query && <button type="button" aria-label="Clear page search" onClick={() => setQuery("")}>Clear</button>}
          </div>
          {term && <p role="status">{visible.length ? `${visible.length} matching ${visible.length === 1 ? "page" : "pages"}` : "No matching pages."}</p>}
        </form>
      )}
      {visible.map(page => (
        <button key={page.id} type="button"
          className={page.id === activePageId ? "published-page-tab active" : "published-page-tab"}
          aria-current={page.id === activePageId ? "page" : undefined}
          onClick={() => onSelectPage(page.id)}>
          <span aria-hidden="true">{page.order}</span>{page.title}
        </button>
      ))}
    </nav>
  );
}
