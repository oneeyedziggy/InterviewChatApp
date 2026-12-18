import { createRoot } from 'react-dom/client';
import { ServerTabsPanel } from '../../src/components/ServerTabsPanel';
import {
  AppLayoutRow,
  MainPanel,
  MobilePanelHeader,
  SidePanel,
} from '../../src/components/home/LayoutPrimitives';
import { TrustedDisplayFrame } from '../../src/modules/TrustedDisplayFrame';
import 'tailwindcss/preflight.css';
import '../../src/styles/defaults/index.css';
import '../../src/styles/themes/blue-ink/index.css';

createRoot(document.getElementById('root')!).render(
  <div className="app-home-shell">
    <ServerTabsPanel />
    <AppLayoutRow>
      <SidePanel aria-label="Rooms panel">
        <MobilePanelHeader title="Rooms" nextSlide={1} />
      </SidePanel>
      <MainPanel aria-label="Messages and composer panel">
        <MobilePanelHeader title="general" previousSlide={0} nextSlide={2} />
        <TrustedDisplayFrame contextKey="fixture" title="Text display plugin">
          <div className="app-message-thread-card">Messages</div>
        </TrustedDisplayFrame>
      </MainPanel>
      <SidePanel aria-label="People panel">
        <MobilePanelHeader title="People" previousSlide={1} />
      </SidePanel>
    </AppLayoutRow>
  </div>,
);
