import { useMemo } from 'react';
import { createTauriBridge } from './bridge/tauriBridge';
import { SmallDotShell } from './components/SmallDotShell';

export function App() {
  const bridge = useMemo(() => createTauriBridge(), []);
  return <SmallDotShell bridge={bridge} />;
}

export default App;
