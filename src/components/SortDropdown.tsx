import { defaultSort } from "../helpers/functions";
import useStore from "../helpers/store";

const OPTIONS: { label: string; by: SortValues }[] = [
  { label: "Title", by: "title" },
  { label: "Channel", by: "channel" },
  { label: "View Count", by: "viewCount" },
  { label: "Release Date", by: "releaseDate" },
  { label: "Date Added", by: "dateAdded" },
  { label: "Duration", by: "duration" },
  { label: "% Watched", by: "progress" },
];

const DIRECTIONS: { direction: SortDirection; name: string; path: string }[] = [
  { direction: "asc", name: "ascending", path: "M12 19V5M6 11l6-6 6 6" },
  { direction: "desc", name: "descending", path: "M12 5v14M6 13l6 6 6-6" },
];

// Each option has its own ascending / descending buttons; clicking the label
// uses that option's default direction.
export default function SortDropdown() {
  const sort = useStore((state) => state.sort);
  const setSort = useStore((state) => state.setSort);

  const choose = (next: Sort) => {
    setSort(next);
    // The dropdown is open while it has focus, so this closes it.
    (document.activeElement as HTMLElement | null)?.blur();
  };

  return (
    <div className="dropdown dropdown-end">
      <div tabIndex={0} role="button" className="btn btn-sm btn-neutral">
        Sort
      </div>
      <ul
        tabIndex={0}
        className="dropdown-content bg-base-200 rounded-box z-[1] w-56 p-2 shadow"
      >
        {OPTIONS.map(({ label, by }) => (
          <li key={by} className="flex items-center gap-1">
            <button
              className={`btn btn-ghost btn-sm flex-1 justify-start ${
                sort.by === by ? "font-bold text-primary" : "font-normal"
              }`}
              onClick={() => choose(defaultSort(by))}
            >
              {label}
            </button>
            {DIRECTIONS.map(({ direction, name, path }) => {
              const active = sort.by === by && sort.direction === direction;
              return (
                <button
                  key={direction}
                  className={`btn btn-sm btn-square ${
                    active ? "btn-primary" : "btn-ghost"
                  }`}
                  title={`${label}, ${name}`}
                  aria-label={`Sort by ${label}, ${name}`}
                  aria-pressed={active}
                  onClick={() => choose({ by, direction })}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={path} />
                  </svg>
                </button>
              );
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
