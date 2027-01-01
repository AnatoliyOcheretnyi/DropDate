"use client";

import type { ReactNode } from "react";
import { Header } from "./Header";

type Props = {
  savedCount: number;
  children: ReactNode;
};

export function AppPageShell({ savedCount, children }: Props) {
  return (
    <>
      <Header savedCount={savedCount} />
      {children}
    </>
  );
}
