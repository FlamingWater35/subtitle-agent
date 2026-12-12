import { useEffect } from 'react';
import { useProjectStore } from '../../stores/projectStore.js';
import { TopBar } from './TopBar.js';
import { QuickBar } from './QuickBar.js';
import { PlayerStage } from '../player/PlayerStage.js';
import { SubtitleGrid } from '../editor/SubtitleGrid.js';
import { Inspector } from '../editor/Inspector.js';
import { Dock } from './Dock.js';

export function Workspace() {
  const refreshSources = useProjectStore((state) => state.refreshSources);

  useEffect(() => {
    void refreshSources();
  }, [refreshSources]);

  return (
    <>
      <TopBar />
      <div className="workspace">
        <section className="stage-column">
          <QuickBar />
          <main className="main-scroll">
            <PlayerStage />
            <SubtitleGrid />
            <Inspector />
          </main>
        </section>
        <Dock />
      </div>
    </>
  );
}