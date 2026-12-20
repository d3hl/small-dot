import { useEffect, useMemo, useState } from 'react';
import { createTauriBridge } from './bridge/tauriBridge';
import { SettingsView } from './components/SettingsView';
import { SmallDotShell } from './components/SmallDotShell';

function isSettingsRoute(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return (
    window.location.hash === '#settings' ||
    window.location.pathname.endsWith('/settings')
  );
}

export function App() {
  const bridge = useMemo(() => createTauriBridge(), []);
  const [settingsMode, setSettingsMode] = useState(isSettingsRoute);

  useEffect(() => {
    const onHashChange = () => setSettingsMode(isSettingsRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (settingsMode) {
    return <SettingsView bridge={bridge} />;
  }

  return <SmallDotShell bridge={bridge} />;
}

export default App;
