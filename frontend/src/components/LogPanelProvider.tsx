import { useCallback, useState, type ReactNode } from "react";
import LogPanel from "./LogPanel";
import { LogPanelContext, type PanelChoice } from "../lib/log-panel-context";
import type { Title } from "../mock/titles";

interface OpenPanel {
  key: number;
  title: Title;
  initialChoice?: PanelChoice;
}

export default function LogPanelProvider({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<OpenPanel | null>(null);
  const [logVersion, setLogVersion] = useState(0);

  const openLogPanel = useCallback((title: Title, options?: { initialChoice?: PanelChoice }) => {
    setPanel({ key: Date.now(), title, initialChoice: options?.initialChoice });
  }, []);

  const bumpLogVersion = useCallback(() => setLogVersion((v) => v + 1), []);

  return (
    <LogPanelContext.Provider value={{ openLogPanel, logVersion, bumpLogVersion }}>
      {children}
      {panel && (
        <LogPanel
          key={panel.key}
          title={panel.title}
          initialChoice={panel.initialChoice}
          onClose={() => setPanel(null)}
        />
      )}
    </LogPanelContext.Provider>
  );
}
