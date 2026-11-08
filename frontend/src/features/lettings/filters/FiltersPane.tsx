import type { ReactNode } from "react";
import { Scroll } from "@/components";
import { ListingFilters } from "./ListingFilters";

/** The filters as a pane of the Properties or Map panel: it scrolls on its own, and the panel's layout lets it be resized or moved. */
export function FiltersPane({ extra }: { extra?: ReactNode }) {
  return (
    <div className="sub-col">
      <Scroll>
        <div className="fl-stack">
          {extra}
          <ListingFilters />
        </div>
      </Scroll>
    </div>
  );
}
