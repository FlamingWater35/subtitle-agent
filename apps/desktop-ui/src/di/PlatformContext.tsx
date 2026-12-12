import { createContext, useContext, type ReactNode } from 'react';
import type { PlatformPorts } from '@subtitle-agent/platform-ports';

const PlatformContext = createContext<PlatformPorts | null>(null);

export function PlatformProvider({
  platform,
  children,
}: {
  platform: PlatformPorts;
  children: ReactNode;
}) {
  return <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformPorts {
  const platform = useContext(PlatformContext);
  if (!platform) throw new Error('usePlatform must be used inside PlatformProvider.');
  return platform;
}

export function useOptionalPlatform(): PlatformPorts | null {
  return useContext(PlatformContext);
}