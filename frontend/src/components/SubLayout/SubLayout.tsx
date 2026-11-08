import { Layout, Model } from "flexlayout-react";
import type { IJsonModel, ITabRenderValues, TabNode } from "flexlayout-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { sessionStore } from "@/lib";
import type { Icon } from "../icons";
import "./sub-layout.css";

/** Panes with the same `group` start as tabs of one tabset (the first pane's weight sizes it); the others each get their own. */
export type SubPane = { key: string; title: string; icon?: Icon; weight: number; content: ReactNode; group?: string };

const storageKey = (id: string) => `dashboard.sublayout.${id}`;

function layoutFor(panes: SubPane[]): IJsonModel {
  const sets: SubPane[][] = [];
  for (const p of panes) {
    const set = p.group ? sets.find((s) => s[0].group === p.group) : undefined;
    if (set) set.push(p);
    else sets.push([p]);
  }
  return {
    global: { tabEnableClose: false, tabSetEnableMaximize: false, splitterSize: 6, tabSetMinWidth: 140, tabSetMinHeight: 80 },
    layout: {
      type: "row",
      children: sets.map((s) => ({
        type: "tabset", weight: s[0].weight, children: s.map((p) => ({ type: "tab", name: p.title, component: p.key })),
      })),
    },
  };
}

/** The saved arrangement, if it still holds exactly these panes; otherwise the default one. */
function load(id: string, panes: SubPane[]): Model {
  try {
    const saved = sessionStore.get(storageKey(id));
    if (saved) {
      const model = Model.fromJson(JSON.parse(saved));
      const found: string[] = [];
      model.visitNodes((n) => { if (n.getType() === "tab") found.push((n as TabNode).getComponent() ?? ""); });
      if (found.length === panes.length && panes.every((p) => found.includes(p.key))) return model;
    }
  } catch {
    /* unreadable saved layout: use the default */
  }
  return Model.fromJson(layoutFor(panes));
}

/**
 * Panes laid out inside a panel with FlexLayout, the same as the workspace itself: drag a splitter to resize, drag a tab to the
 * side, top or bottom of another to move it. The arrangement is kept for this browser tab (sessionStorage). Panes cannot be closed,
 * so none can be lost.
 */
export function SubLayout({ id, panes }: { id: string; panes: SubPane[] }) {
  const [model] = useState(() => load(id, panes));
  const latest = useRef(panes);
  latest.current = panes;

  const factory = (node: TabNode) => latest.current.find((p) => p.key === node.getComponent())?.content ?? null;
  const renderTab = (node: TabNode, values: ITabRenderValues) => {
    const Icon = latest.current.find((p) => p.key === node.getComponent())?.icon;
    if (Icon) values.leading = <Icon size={14} />;
  };

  return (
    <div className="sublayout">
      <Layout model={model} factory={factory} onRenderTab={renderTab} onModelChange={(m) => sessionStore.set(storageKey(id), JSON.stringify(m.toJson()))} />
    </div>
  );
}
