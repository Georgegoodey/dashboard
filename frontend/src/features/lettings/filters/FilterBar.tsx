import type { ReactNode } from "react";
import { Button, I, ICON_SIZE } from "@/components";
import "./filters.css";

/** Phones: the filters as a sheet over the list or map, with a button that says how many homes they leave. What is underneath stays
 *  mounted, so the list keeps its place and the map its view. */
export function FilterSheet({ open, onClose, done, filters, children }: {
  open: boolean; onClose: () => void; done: string; filters: ReactNode; children: ReactNode;
}) {
  return (
    <div className="sheet-host">
      {children}
      {open && (
        <div className="sheet" role="region" aria-label="Filters">
          <div className="sheet-body">{filters}</div>
          <div className="sheet-done"><Button variant="primary" onClick={onClose}>{done}</Button></div>
        </div>
      )}
    </div>
  );
}

/** Phones only: opens or closes the filter sheet. Hidden on wider screens, where the filters are a pane. */
export function FilterToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Button variant="soft" size="sm" className="filters-toggle" aria-expanded={open} onClick={onToggle}
      title={open ? "Hide filters" : "Show filters"} aria-label={open ? "Hide filters" : "Show filters"}>
      <I.customize size={ICON_SIZE} /> Filters
    </Button>
  );
}
