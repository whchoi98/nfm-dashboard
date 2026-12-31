'use client';
import { createContext, useContext } from 'react';

const Ctx = createContext<string[]>([]);

/** The EKS clusters that are collected (`MONITORS`). The root layout reads them, because the browser cannot. */
export function ClusterProvider({ clusters, children }: { clusters: string[]; children: React.ReactNode }) {
  return <Ctx.Provider value={clusters}>{children}</Ctx.Provider>;
}

export const useClusters = (): string[] => useContext(Ctx);
